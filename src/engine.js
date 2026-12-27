/** Per-session budget state machine. All reminders are returned to the Host for injection. */

import { estimateHeuristic } from './heuristic.js'
import { buildAdjustmentMessage, buildCountdownMessage, buildInitialMessage, formatDuration, pickLanguage } from './messages.js'
import { parseTimeCommand } from './time-command.js'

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
    this.disposed = false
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
      if (this.disposed || payload.signal?.aborted) return undefined
      if (!estimate || !Number.isFinite(estimate.seconds) || estimate.seconds <= 0) {
        estimate = { ...heuristic, method: 'heuristic', fallback: true }
      }
      const seconds = Math.round(estimate.seconds)
      const budgetMs = seconds * 1000
      const injectedAt = this.now()
      const intervalMs = this.config.reminderIntervalSeconds * 1000
      const state = {
        startedAt: now,
        deadlineAt: now + budgetMs,
        budgetMs,
        method: estimate.method === 'api' ? 'api' : 'heuristic',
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
    // The budget is a one-shot scope constraint: once it is exhausted, stop
    // adding notices instead of nagging the main model with overdue reports.
    if (now >= state.deadlineAt) return undefined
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
        fallback: false,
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
    if (state === undefined) {
      return language === 'zh' ? '当前没有进行中的时间预算。' : 'No active time budget.'
    }
    const budgetSeconds = Math.max(1, Math.round(state.budgetMs / 1000))
    const remainingMs = state.deadlineAt - now
    if (remainingMs > 0) {
      const usedSeconds = Math.max(0, Math.floor((now - state.startedAt) / 1000))
      const remainingSeconds = Math.ceil(remainingMs / 1000)
      return language === 'zh'
        ? `剩余 ${formatDuration(remainingSeconds)} / 时间预算 ${formatDuration(budgetSeconds)}（已用 ${formatDuration(usedSeconds)}）。`
        : `${formatDuration(remainingSeconds)} left of the ${formatDuration(budgetSeconds)} time budget (${formatDuration(usedSeconds)} used).`
    }
    return language === 'zh'
      ? `时间预算 ${formatDuration(budgetSeconds)} 已用完。`
      : `The ${formatDuration(budgetSeconds)} time budget is used up.`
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
      return { kind: 'success', text: this.describeBudget(key, language, now) }
    }
    const existing = this.states.get(key)
    if (existing === undefined && command.action !== 'set') {
      return {
        kind: command.action === 'clear' ? 'success' : 'error',
        text: this.describeBudget(key, language, now),
      }
    }
    // A manual language hint keeps auto mode aligned with the UI without
    // overriding an explicitly configured reminder language.
    const notice = this.adjustBudget(key, command, now, language === 'zh' ? '中文' : 'English')
    this.queueNotice(key, notice)
    return { kind: 'success', text: this.describeBudget(key, language, now) }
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

  /** Remove one session's timing state when its Agent is disposed. */
  forget(agent) {
    const key = sessionOf(agent)?.id
    if (key !== undefined) {
      this.states.delete(key)
      this.pending.delete(key)
    }
  }

  /** Drop all timing state when the plugin unloads or reloads. */
  clear() {
    this.disposed = true
    this.states.clear()
    this.pending.clear()
  }
}

export { attachmentCounts, isHumanMessage, isSubagent, sessionOf, textOf }
