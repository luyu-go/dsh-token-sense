/** Per-session budget state machine. All reminders are returned to the Host for injection. */

import { estimateHeuristic } from './heuristic.js'
import { buildAdjustmentMessage, buildCountdownMessage, buildInitialMessage, buildNextTaskMessage, buildOverdueMessage, formatDuration, pickLanguage } from './messages.js'
import { MODE_FACTORS, normalizeMode, scaleForMode } from './modes.js'
import { parseTimeCommand } from './time-command.js'

export const RESET_WINDOW_MS = 10_000

function sessionOf(agent) {
  return agent?.session
}

function isSubagent(agent) {
  const header = sessionOf(agent)?.header
  return header?.origin === 'subagent' || (typeof header?.delegationDepth === 'number' && header.delegationDepth > 0)
}

function isHumanMessage(message) {
  return message?.role === 'user' && message?.source?.kind === 'user'
}

function textOf(message) {
  if (!Array.isArray(message?.content)) return ''
  return message.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

function attachmentCounts(messages) {
  let images = 0
  let files = 0
  for (const message of messages) {
    for (const block of message?.content ?? []) {
      if (block?.type === 'image') images++
      else if (block?.type === 'file') files++
    }
  }
  return { images, files }
}

/**
 * State machine for one plugin instance. It is deliberately independent of Cordis so
 * timing, fallback, and cadence can be tested without booting a Host.
 */
export class TaskSenseEngine {
  constructor({ config, estimateTask, now = Date.now, warn = () => {} }) {
    this.config = config
    this.estimateTask = estimateTask
    this.now = now
    this.warn = warn
    this.states = new Map()
    this.pending = new Map()
    this.nextBudgets = new Map()
    // Per-category ratios of actual active task duration to the allocated budget.
    // They let the next automatic estimate learn from tasks that ended early or overran.
    this.calibrations = new Map()
    this.disposed = false
  }

  /** Smoothed multiplier for automatic estimates in a task category. */
  calibrationFactor(category) {
    const samples = this.calibrations.get(category)
    if (!samples || samples.length === 0) return 1
    // Tighten-only, compounding: every recorded task shrinks the category's
    // next allowance (floor 0.5x). Overrunning never raises a budget; each
    // miss is the concrete penalty on later tasks of the same kind.
    let factor = 1
    for (const shrink of samples.slice(-8)) factor *= shrink
    return Math.max(0.5, Math.min(1, factor))
  }

  /** Record the real duration of a finished automatic task for future calibration. */
  recordDuration(state, now) {
    if (!state || state.method === 'manual' || state.method === 'preset') return
    // A user-adjusted budget no longer reflects estimate quality.
    if (state.userAdjusted === true) return
    const category = state.category
    const budgetSeconds = state.budgetMs / 1000
    const actualSeconds = (now - state.startedAt) / 1000
    if (!category || !Number.isFinite(actualSeconds) || actualSeconds < 5 || budgetSeconds <= 0) return
    const rawRatio = actualSeconds / budgetSeconds
    // Overrunning is the concrete penalty on later tasks of the same category:
    // each miss shrinks their allowances by 20% (compounding, floor 0.5x).
    // Early completion tightens by at most 10% so one unusually quick run
    // cannot collapse the box. The current task is never affected.
    const shrink = rawRatio >= 1 ? 0.8 : Math.min(1, Math.max(0.9, rawRatio))
    const samples = this.calibrations.get(category) ?? []
    samples.push(shrink)
    if (samples.length > 8) samples.shift()
    this.calibrations.set(category, samples)
  }

  /**
   * Process one entering model step and return an optional reminder message.
   * @param {object} payload DSH agent/pre-step payload.
   * @param {{kind: string, messages?: unknown[]}} decision downstream decision.
   */
  async processStep(payload, decision) {
    if (this.disposed || decision?.kind !== 'enter' || payload?.signal?.aborted) return undefined
    const agent = payload.agent
    const session = sessionOf(agent)
    const key = session?.id
    if (!session || !key) return undefined
    if (isSubagent(agent) && !this.config.includeSubagents) return undefined

    const claimed = Array.isArray(payload.messages) ? payload.messages : []
    const human = claimed.filter(isHumanMessage)
    const now = this.now()

    if (human.length > 0) {
      const text = human.map(textOf).filter(Boolean).join('\n\n')
      const command = parseTimeCommand(text)
      if (command !== undefined) return this.adjustBudget(key, command, now, text)
      // Any real user message claimed while a budget is still active is a
      // mid-task interjection: it refines the running task and must not
      // restart or extend the clock. A finished task clears its state when the
      // Agent goes idle, so the next new task begins without a state here.
      const current = this.states.get(key)
      if (current !== undefined) return undefined
      // A queued UI confirmation belongs to the task being replaced, not the new one.
      this.pending.delete(key)
      const attachments = attachmentCounts(human)
      const limits = { minSeconds: this.config.minSeconds, maxSeconds: this.config.maxSeconds }
      const heuristic = estimateHeuristic({ text, attachments, turn: payload.turn }, limits)
      if (heuristic.category === 'greeting' || heuristic.category === 'empty') {
        // Social acknowledgements and unusable empty input are not tasks. Drop any
        // prior budget so a closing "thanks" cannot emit an overrun reminder.
        this.states.delete(key)
        return undefined
      }
      let estimate
      const presetSeconds = this.nextBudgets.get(key)
      if (presetSeconds !== undefined) {
        this.nextBudgets.delete(key)
        estimate = { seconds: presetSeconds, method: 'preset', fallback: false }
      } else {
        try {
          estimate = await this.estimateTask({
            agent,
            session,
            payload,
            text,
            attachments,
            turn: payload.turn,
            heuristic,
            limits,
            signal: payload.signal,
            claimedIds: human.map(message => message.id).filter(Boolean),
          })
        } catch (error) {
          if (payload.signal?.aborted) return undefined
          this.warn('task estimation failed; using heuristics', error)
          estimate = { ...heuristic, method: 'heuristic', fallback: true }
        }
      }
      if (this.disposed || payload.signal?.aborted) return undefined
      if (!estimate || !Number.isFinite(estimate.seconds) || estimate.seconds <= 0) {
        estimate = { ...heuristic, method: 'heuristic', fallback: true }
      }
      const mode = this.currentMode()
      const category = heuristic.category
      const calibration = estimate.method === 'preset' ? 1 : this.calibrationFactor(category)
      const seconds = Math.round(
        estimate.method === 'preset' ? estimate.seconds : scaleForMode(estimate.seconds * calibration, mode, limits),
      )
      const budgetMs = seconds * 1000
      const injectedAt = this.now()
      const intervalMs = this.config.reminderIntervalSeconds * 1000
      const state = {
        startedAt: now,
        deadlineAt: now + budgetMs,
        budgetMs,
        method: estimate.method === 'api' ? 'api' : estimate.method === 'preset' ? 'preset' : 'heuristic',
        mode,
        category,
        calibration,
        resetArmedAt: injectedAt,
        userAdjusted: false,
        fallback: estimate.fallback === true,
        language: pickLanguage(this.config.language, text),
        lastBucket: Math.floor(Math.max(0, injectedAt - now) / intervalMs),
        reminderCount: 0,
        turn: payload.turn,
      }
      this.states.set(key, state)
      return buildInitialMessage({
        language: state.language,
        budgetSeconds: seconds,
        startedAt: state.startedAt,
        deadlineAt: state.deadlineAt,
        now: injectedAt,
        method: state.method,
        fallback: state.fallback,
        intervalSeconds: this.config.reminderIntervalSeconds,
      })
    }

    const state = this.states.get(key)
    if (state === undefined) return undefined
    // At the deadline inject one overdue notice telling the model to continue
    // and finish the task; later steps stay silent.
    if (now >= state.deadlineAt) {
      if (state.overdueNotified === true) return undefined
      state.overdueNotified = true
      return buildOverdueMessage({ language: state.language })
    }
    const intervalMs = this.config.reminderIntervalSeconds * 1000
    const bucket = Math.floor(Math.max(0, now - state.startedAt) / intervalMs)
    if (bucket <= state.lastBucket) return undefined
    // Only one reminder per model step, even when a long tool call skipped several buckets.
    state.lastBucket = bucket
    state.reminderCount++
    const remainingMs = state.deadlineAt - now
    const urgentThresholdMs = Math.min(30000, Math.max(10000, state.budgetMs * 0.2))
    return buildCountdownMessage({
      language: state.language,
      budgetSeconds: Math.round(state.budgetMs / 1000),
      startedAt: state.startedAt,
      deadlineAt: state.deadlineAt,
      now,
      urgent: remainingMs > 0 && remainingMs <= urgentThresholdMs,
    })
  }

  /**
   * Apply an explicit user budget command without starting a new estimate.
   * Durations are clamped to 5 seconds–24 hours; shortening never extends a budget.
   * @param {string} key session id.
   * @param {{action: string, seconds?: number}} command parsed command.
   * @param {number} now current wall clock in milliseconds.
   * @param {string} text command text used for language selection.
   */
  adjustBudget(key, command, now, text) {
    const language = pickLanguage(this.config.language, text)
    const existing = this.states.get(key)
    if (command.action === 'next' || command.action === 'next-clear') {
      if (command.action === 'next-clear') {
        this.nextBudgets.delete(key)
        return buildNextTaskMessage({ language, action: 'next-clear' })
      }
      const nextSeconds = Math.min(86400, Math.max(5, Math.round(command.seconds)))
      this.nextBudgets.set(key, nextSeconds)
      return buildNextTaskMessage({ language, action: 'next', seconds: nextSeconds })
    }
    if (command.action === 'clear') {
      this.states.delete(key)
      return buildAdjustmentMessage({ language, action: 'clear', active: existing !== undefined })
    }
    if (existing === undefined && command.action !== 'set') {
      return buildAdjustmentMessage({ language, action: command.action, active: false })
    }

    const intervalMs = this.config.reminderIntervalSeconds * 1000
    const seconds = Math.min(86400, Math.max(5, Math.round(command.seconds)))
    let state = existing
    if (state === undefined) {
      const budgetMs = seconds * 1000
      state = {
        startedAt: now,
        deadlineAt: now + budgetMs,
        budgetMs,
        method: 'manual',
        mode: this.currentMode(),
        fallback: false,
        resetLocked: true,
        language,
        lastBucket: 0,
        reminderCount: 0,
      }
      this.states.set(key, state)
    } else {
      let budgetMs
      if (command.action === 'set') budgetMs = seconds * 1000
      else if (command.action === 'extend') budgetMs = Math.min(86400 * 1000, state.budgetMs + seconds * 1000)
      else budgetMs = Math.max(Math.min(state.budgetMs, 5000), state.budgetMs - seconds * 1000)
      state.budgetMs = budgetMs
      state.deadlineAt = state.startedAt + budgetMs
      state.language = language
      state.lastBucket = Math.floor(Math.max(0, now - state.startedAt) / intervalMs)
      delete state.overdueNotified
      // A manual adjustment invalidates any auxiliary re-estimate in flight.
      delete state.resetToken
      state.resetLocked = true
      state.userAdjusted = true
    }

    return buildAdjustmentMessage({
      language,
      action: command.action,
      active: true,
      budgetSeconds: Math.round(state.budgetMs / 1000),
      startedAt: state.startedAt,
      deadlineAt: state.deadlineAt,
      now,
      intervalSeconds: this.config.reminderIntervalSeconds,
    })
  }

  /**
   * Human-readable status for the Web control and the slash command.
   * @param {string} key session id.
   * @param {'zh' | 'en'} language response language.
   * @param {number} now current wall clock in milliseconds.
   */
  describeBudget(key, language, now = this.now()) {
    const state = this.states.get(key)
    const nextSeconds = this.nextBudgets.get(key)
    const nextZh = nextSeconds === undefined ? '' : ` 下一任务预设：${formatDuration(nextSeconds)}。`
    const nextEn = nextSeconds === undefined ? '' : ` Next task preset: ${formatDuration(nextSeconds)}.`
    if (state === undefined) {
      return (language === 'zh' ? '当前没有进行中的时间预算。' : 'No active time budget.') + (language === 'zh' ? nextZh : nextEn) + ` ${this.describeMode(language)}`
    }
    const budgetSeconds = Math.max(1, Math.round(state.budgetMs / 1000))
    const remainingMs = state.deadlineAt - now
    if (remainingMs > 0) {
      const remainingSeconds = Math.ceil(remainingMs / 1000)
      return language === 'zh'
        ? `剩余 ${formatDuration(remainingSeconds)} / 总预算 ${formatDuration(budgetSeconds)}。${nextZh} ${this.describeMode(language)}`
        : `${formatDuration(remainingSeconds)} left / ${formatDuration(budgetSeconds)} total budget.${nextEn} ${this.describeMode(language)}`
    }
    const overrunSeconds = Math.max(1, Math.ceil(-remainingMs / 1000))
    return language === 'zh'
      ? `已超时 ${formatDuration(overrunSeconds)} / 总预算 ${formatDuration(budgetSeconds)}。${nextZh} ${this.describeMode(language)}`
      : `Overdue by ${formatDuration(overrunSeconds)} / ${formatDuration(budgetSeconds)} total budget.${nextEn} ${this.describeMode(language)}`
  }

  /**
   * Human-readable mode and the aggressive-mode token-saving caveat.
   * @param {'zh' | 'en'} language response language.
   */
  describeMode(language) {
    const names = language === 'zh'
      ? { gentle: '温和', normal: '普通', aggressive: '激进' }
      : { gentle: 'Gentle', normal: 'Normal', aggressive: 'Aggressive' }
    const mode = this.currentMode()
    const name = names[mode]
    const factor = MODE_FACTORS[mode].toFixed(2)
    let text = language === 'zh'
      ? `当前模式：${name}（时间倍率 ×${factor}）。模式只影响之后的新任务。`
      : `Current mode: ${name} (time multiplier ×${factor}). The mode applies to new tasks.`
    if (mode === 'aggressive') {
      text += language === 'zh'
        ? '激进模式更省 token，但时间过短时有概率被 AI 当成不合理要求而忽视，可能没有 token 优化效果。'
        : ' Aggressive saves more tokens, but a limit that is too short may be ignored as unreasonable, so token savings are not guaranteed.'
    }
    return text
  }

  /**
   * JSON-safe live timing facts for the Web control's status channel.
   * The client computes elapsed/remaining time from these timestamps every tick.
   * @param {string} key session id.
   * @param {number} now current wall clock in milliseconds.
   */
  snapshotState(key, now = this.now()) {
    const state = this.states.get(key)
    const nextSeconds = this.nextBudgets.get(key)
    return {
      active: state !== undefined,
      budgetMs: state === undefined ? 0 : state.budgetMs,
      startedAt: state === undefined ? null : state.startedAt,
      deadlineAt: state === undefined ? null : state.deadlineAt,
      method: state === undefined ? null : state.method,
      nextBudgetMs: nextSeconds === undefined ? null : nextSeconds * 1000,
      mode: this.currentMode(),
      modeFactor: MODE_FACTORS[this.currentMode()],
      serverNow: now,
    }
  }

  /**
   * Fallback for the Web control when the optional Remote status channel is unavailable.
   * `snapshot` travels in the command result JSON; `text` remains the human-readable reply.
   * @param {string} key session id.
   * @param {'zh' | 'en'} language response language.
   * @param {number} now current wall clock in milliseconds.
   */
  statusResponse(key, language, now = this.now()) {
    return {
      kind: 'success',
      text: this.describeBudget(key, language, now),
      snapshot: this.snapshotState(key, now),
    }
  }

  /**
   * Apply a budget change requested from the Web control without a chat message.
   * The confirmation is queued for the next model step of the same task.
   * @param {string} key session id.
   * @param {{action: string, seconds?: number}} command parsed control command.
   * @param {number} now current wall clock in milliseconds.
   * @param {'zh' | 'en'} language response language; also selects notice language in auto mode.
   */
  applyUiCommand(key, command, now, language) {
    if (command.action === 'status') {
      return this.statusResponse(key, language, now)
    }
    if (command.action === 'next' || command.action === 'next-clear') {
      if (command.action === 'next') {
        const seconds = Math.min(86400, Math.max(5, Math.round(command.seconds)))
        this.nextBudgets.set(key, seconds)
      } else {
        this.nextBudgets.delete(key)
      }
      return { kind: 'success', text: this.describeBudget(key, language, now) }
    }
    const existing = this.states.get(key)
    if (existing === undefined && command.action !== 'set') {
      return {
        kind: command.action === 'clear' ? 'success' : 'error',
        text: this.describeBudget(key, language, now),
        snapshot: this.snapshotState(key, now),
      }
    }
    // A manual language hint keeps auto mode aligned with the UI without
    // overriding an explicitly configured reminder language.
    const notice = this.adjustBudget(key, command, now, language === 'zh' ? '中文' : 'English')
    this.queueNotice(key, notice)
    return this.statusResponse(key, language, now)
  }

  /** Queue one sourced notice for the next model step in this session. */
  queueNotice(key, notice) {
    const pending = this.pending.get(key)
    if (pending === undefined) this.pending.set(key, [notice])
    else pending.push(notice)
  }

  /** Drain queued UI confirmations for eligible main-Agent steps. */
  takePending(payload) {
    if (this.disposed || payload?.signal?.aborted) return []
    const agent = payload?.agent
    if (isSubagent(agent) && !this.config.includeSubagents) return []
    const key = sessionOf(agent)?.id
    if (!key) return []
    const pending = this.pending.get(key)
    if (pending === undefined) return []
    this.pending.delete(key)
    return pending
  }

  /**
   * Allow one auxiliary-model re-estimate within the first 10 seconds of an
   * automatically estimated task. The returned token guards against a newer
   * human task, manual adjustment, or completion racing the async model call.
   */
  beginReset(key, now = this.now()) {
    const state = this.states.get(key)
    if (state === undefined) {
      return { ok: false, reason: 'no_active_budget', message: 'There is no active time budget to reset.' }
    }
    if (state.method === 'manual' || state.method === 'preset' || state.resetLocked === true) {
      return { ok: false, reason: 'fixed_by_user', message: 'This budget was set manually or by a preset; it cannot be reset by the model.' }
    }
    if (state.resetUsed === true) {
      return { ok: false, reason: 'reset_used', message: 'This task already used its one early time-budget reset. Keep working within it.' }
    }
    // The window opens when the initial budget reaches the model, so slow
    // estimation latency does not consume the model's chance to re-estimate.
    const armedAt = state.resetArmedAt ?? state.startedAt
    const elapsedMs = now - armedAt
    if (elapsedMs < 0 || elapsedMs > RESET_WINDOW_MS) {
      return { ok: false, reason: 'reset_window_closed', message: 'The 10-second reset window has closed. Keep the current budget and continue the task.' }
    }
    if (state.resetToken !== undefined) {
      return { ok: false, reason: 'reset_in_flight', message: 'A time-budget reset is already in progress.' }
    }
    const token = Symbol('token-sense-reset')
    state.resetToken = token
    return { ok: true, token }
  }

  /** Release an in-flight reset token after failure without changing the budget. */
  cancelReset(key, token) {
    const state = this.states.get(key)
    if (state !== undefined && state.resetToken === token) delete state.resetToken
  }

  /**
   * Commit an auxiliary re-estimate if the task is still the same auto-estimated
   * budget. A new budget starts now and counts as the task's single reset.
   */
  finishReset(key, token, estimate, now = this.now()) {
    const state = this.states.get(key)
    if (state === undefined || state.resetToken !== token) {
      return { ok: false, reason: 'state_changed', message: 'The time budget changed while it was being re-estimated; the newer setting was kept.' }
    }
    delete state.resetToken
    if (!estimate || !Number.isFinite(estimate.seconds) || estimate.seconds <= 0) {
      return { ok: false, reason: 'invalid_estimate', message: 'The auxiliary model returned no usable estimate; the original budget was kept.' }
    }
    const limits = { minSeconds: this.config.minSeconds, maxSeconds: this.config.maxSeconds }
    const mode = this.currentMode()
    const seconds = Math.round(scaleForMode(estimate.seconds, mode, limits))
    const budgetMs = seconds * 1000
    state.startedAt = now
    state.deadlineAt = now + budgetMs
    state.budgetMs = budgetMs
    state.method = 'api'
    state.mode = mode
    state.fallback = estimate.fallback === true
    state.lastBucket = 0
    delete state.overdueNotified
    state.reminderCount = 0
    state.resetUsed = true
    return { ok: true, seconds, message: `Time budget re-estimated to ${formatDuration(seconds)} starting now.` }
  }

  /** Remove one session's timing state when its Agent is disposed. */
  forget(agent) {
    const key = sessionOf(agent)?.id
    if (key !== undefined) {
      this.states.delete(key)
      this.pending.delete(key)
      this.nextBudgets.delete(key)
    }
  }

  /**
   * End the current task when its Agent goes idle. Keep the next-task preset
   * but drop stale confirmations that were never delivered to a model step.
   */
  finishTask(agent, now = this.now()) {
    const key = sessionOf(agent)?.id
    if (key !== undefined) {
      this.recordDuration(this.states.get(key), now)
      this.states.delete(key)
      this.pending.delete(key)
    }
  }

  /** Drop all timing state when the plugin unloads or reloads. */
  clear() {
    this.disposed = true
    this.states.clear()
    this.pending.clear()
    this.nextBudgets.clear()
    this.calibrations.clear()
  }

  /**
   * The selected saving mode. It is read from live configuration so changing
   * it in DSH Settings affects the next task without reloading the plugin.
   * @returns {'gentle' | 'normal' | 'aggressive'}
   */
  currentMode() {
    return normalizeMode(this.config.mode)
  }

}

export { attachmentCounts, isHumanMessage, isSubagent, sessionOf, textOf }
