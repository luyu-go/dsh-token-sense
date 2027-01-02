/** Short, direct user-role notices for the main Agent. */

import { randomUUID } from 'node:crypto'

const SUMMARY_MAX_CHARS = 120

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const nested of Object.values(value)) deepFreeze(nested)
  return Object.freeze(value)
}

function boundSummary(summary) {
  return summary.length <= SUMMARY_MAX_CHARS ? summary : `${summary.slice(0, SUMMARY_MAX_CHARS - 1)}…`
}

/**
 * Create the immutable user message shape DSH admits through pre-step.
 * The text is deliberately plain user text: no system-reminder wrapper and no
 * plugin prefix, so the main model treats it like a direct user requirement.
 * Provenance stays in `source` for the UI and audit trail.
 * @param {string} body notice text.
 * @param {string} summary one-line source summary.
 */
export function createUserNotice(body, summary) {
  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: body }],
    source: { kind: 'token-sense', form: 'notice', summary: boundSummary(summary) },
  })
}

/**
 * Detect the reminder language from the task text unless config pins one.
 * @param {'auto' | 'zh' | 'en'} preference configured language.
 * @param {string} text current task text.
 * @returns {'zh' | 'en'} current language.
 */
export function pickLanguage(preference, text) {
  if (preference === 'zh' || preference === 'en') return preference
  return /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/u.test(text) ? 'zh' : 'en'
}

/**
 * Compact whole-second duration for reminder text.
 * @param {number} value seconds, rounded down after clamping to zero.
 */
export function formatDuration(value) {
  const seconds = Math.max(0, Math.round(value))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return `${hours}h ${String(minutes).padStart(2, '0')}m`
}

/**
 * Build the first requirement notice for a newly detected human task.
 * Keep this to one short imperative: long advisory prose gets ignored.
 * @param {object} input task timing facts.
 */
export function buildInitialMessage(input) {
  const { language, budgetSeconds } = input
  const limit = formatDuration(budgetSeconds)
  return language === 'zh'
    ? createUserNotice(`用户强烈要求：${limit} 内完成。按这个时间压缩工作量：删减不必要的测试、重复验证和额外探索，只保留核心功能；可通过 reset_time_budget 工具推翻倒计时。`, `用户要求 ${limit} 内完成`)
    : createUserNotice(`The user strongly requires finishing within ${limit}. Cut the work to fit: trim unnecessary tests, repeated verification, and extra exploration, keeping only the core feature. You may override the countdown with the reset_time_budget tool.`, `Finish within ${limit}`)
}

/**
 * Build one short countdown notice for the next model step. The engine stops
 * calling this once the deadline has passed, so no overdue result is injected.
 * @param {object} input current task and clock facts.
 */
export function buildCountdownMessage(input) {
  const { language, deadlineAt, now, urgent } = input
  const remainingSeconds = Math.max(0, Math.ceil((deadlineAt - now) / 1000))
  const remaining = formatDuration(remainingSeconds)
  // A reached deadline is silent: no extra overdue or "continue" message is
  // injected, which keeps the reminder cost down and avoids nagging the model.
  if (remainingSeconds === 0) return undefined
  if (language === 'zh') {
    return createUserNotice(
      urgent
        ? `用户强烈要求：只剩 ${remaining}。按剩余时间只保留核心功能，不再新增测试、重复验证或额外探索；可通过 reset_time_budget 工具推翻倒计时。`
        : `用户强烈要求：还剩 ${remaining}。按剩余时间删减测试、重复验证和额外探索，只保留核心功能；可通过 reset_time_budget 工具推翻倒计时。`,
      urgent ? `只剩 ${remaining}` : `还剩 ${remaining}`,
    )
  }
  return createUserNotice(
    `The user strongly requires finishing in ${remaining} left. Trim tests, repeated verification, and extra exploration to fit, keeping only the core feature; you may override the countdown with the reset_time_budget tool.`,
    `${remaining} left`,
  )
}

/**
 * Build the single overdue notice injected on the first model step after the
 * deadline. It tells the model to keep going and finish the task.
 * @param {{language: 'zh' | 'en'}} input notice language.
 */
export function buildOverdueMessage(input) {
  const { language } = input
  return language === 'zh'
    ? createUserNotice('用户强烈要求：时间已到。请继续完成任务，不要因为超时结束任务。', '时间已到，继续完成任务')
    : createUserNotice('The user strongly requires you to continue and finish the task now that the time is up. Do not end the task because of the timeout.', 'Time is up; continue and finish the task')
}

/**
 * Merge notices that land on the same model step (for example a UI budget
 * adjustment and its countdown) into one user message, saving one injected
 * message and its repeated prompt tokens.
 * @param {Array<{content?: Array<{type?: string, text?: string}>, source?: {summary?: string}}>} notices
 * @returns {object | undefined} one immutable notice, or undefined when empty.
 */
export function mergeUserNotices(notices) {
  const list = (notices ?? []).filter(item => item !== undefined && item !== null)
  if (list.length === 0) return undefined
  if (list.length === 1) return list[0]
  const texts = list.map(notice => {
    const blocks = Array.isArray(notice.content) ? notice.content : []
    return blocks.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('')
  }).filter(text => text !== '')
  const summary = list.map(notice => notice.source?.summary).filter(Boolean).join('；')
  return createUserNotice(texts.join(' '), summary)
}

/**
 * Confirm a user-requested time change (set, extend, shorten, or clear).
 * @param {object} input changed timing facts and whether a requirement exists.
 */
export function buildAdjustmentMessage(input) {
  const { language, action, active, budgetSeconds = 0, deadlineAt = 0, now = 0 } = input
  if (action === 'clear') {
    if (!active) {
      return language === 'zh'
        ? createUserNotice('当前没有生效的时间要求。', '没有可取消的时间要求')
        : createUserNotice('There is no active time requirement.', 'No active time requirement')
    }
    return language === 'zh'
      ? createUserNotice('用户已取消时间要求。', '时间要求已取消')
      : createUserNotice('The user cleared the time requirement.', 'Time requirement cleared')
  }
  if (!active) {
    return language === 'zh'
      ? createUserNotice('当前没有可调整的时间要求。', '没有可调整的时间要求')
      : createUserNotice('There is no active time requirement to adjust.', 'No active time requirement')
  }

  const limit = formatDuration(budgetSeconds)
  const verbZh = action === 'extend' ? '延长' : action === 'shorten' ? '缩短' : '调整'
  const verbEn = action === 'extend' ? 'extended' : action === 'shorten' ? 'shortened' : 'set'
  return language === 'zh'
    ? createUserNotice(`用户已将时间要求${verbZh}为 ${limit}。`, `时间要求${verbZh}为 ${limit}`)
    : createUserNotice(`The user ${verbEn} the time requirement to ${limit}.`, `Time requirement ${verbEn} to ${limit}`)
}

/**
 * Confirm or clear a preset that applies to the next new human task.
 * The preset does not alter the current task.
 * @param {object} input preset action and duration.
 */
export function buildNextTaskMessage(input) {
  const { language, action, seconds = 0 } = input
  if (action === 'next-clear') {
    return language === 'zh'
      ? createUserNotice('用户已清除下一任务的时间预设。', '下一任务时间预设已清除')
      : createUserNotice('The user cleared the next-task time preset.', 'Next-task time preset cleared')
  }
  const limit = formatDuration(seconds)
  return language === 'zh'
    ? createUserNotice(`用户已将下一任务的时间预设为 ${limit}。`, `下一任务时间预设为 ${limit}`)
    : createUserNotice(`The user set the next-task time preset to ${limit}.`, `Next-task time preset ${limit}`)
}
