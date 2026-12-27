/** Short, cache-friendly user-role notices for the main Agent. */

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
 * @param {string} body reminder text without the outer system-reminder frame.
 * @param {string} summary one-line source summary.
 */
export function createUserNotice(body, summary) {
  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: `<system-reminder>\n${body}\n</system-reminder>` }],
    source: { kind: 'token-sense', form: 'notice', summary: boundSummary(summary) },
  })
}

/**
 * Detect the reminder language from the task text unless config pins one.
 * @param {'auto' | 'zh' | 'en'} preference configured language.
 * @param {string} text current task text.
 * @returns {'zh' | 'en'} selected language.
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
 * Build the first budget notice for a newly detected human task.
 * Keep this to one short imperative: long advisory prose gets ignored.
 * @param {object} input task timing facts.
 */
export function buildInitialMessage(input) {
  const { language, budgetSeconds, deadlineAt, now } = input
  const budget = formatDuration(budgetSeconds)
  if (now >= deadlineAt) {
    return language === 'zh'
      ? createUserNotice(`[token-sense] ${budget} 时间到，立即交付当前结果。`, '时间已到，立即交付')
      : createUserNotice(`[token-sense] Time is up after ${budget}. Deliver the current result now.`, 'Time is up; deliver now')
  }
  return language === 'zh'
    ? createUserNotice(`[token-sense] ${budget} 内做完。`, `时间预算 ${budget}`)
    : createUserNotice(`[token-sense] Finish this task in ${budget}.`, `Finish in ${budget}`)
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
  if (remainingSeconds === 0) {
    return language === 'zh'
      ? createUserNotice('[token-sense] 时间到，立即交付当前结果。', '时间到，立即交付')
      : createUserNotice('[token-sense] Time is up. Deliver the current result now.', 'Time is up; deliver now')
  }
  if (language === 'zh') {
    return createUserNotice(
      urgent ? `[token-sense] 只剩 ${remaining}，马上收尾。` : `[token-sense] 还剩 ${remaining}。`,
      urgent ? `只剩 ${remaining}，马上收尾` : `还剩 ${remaining}`,
    )
  }
  return createUserNotice(
    urgent ? `[token-sense] ${remaining} left. Wrap up now.` : `[token-sense] ${remaining} left.`,
    urgent ? `${remaining} left; wrap up` : `${remaining} left`,
  )
}

/**
 * Confirm a user-requested budget change (set, extend, shorten, or clear).
 * @param {object} input changed timing facts and whether a budget exists.
 */
export function buildAdjustmentMessage(input) {
  const { language, action, active, budgetSeconds = 0, deadlineAt = 0, now = 0 } = input
  if (action === 'clear') {
    if (!active) {
      return language === 'zh'
        ? createUserNotice('[token-sense] 当前没有时间预算，无需取消。', '没有可取消的预算')
        : createUserNotice('[token-sense] There is no active time budget to clear.', 'No active time budget')
    }
    return language === 'zh'
      ? createUserNotice('[token-sense] 时间预算已取消。', '时间预算已取消')
      : createUserNotice('[token-sense] Time budget cleared.', 'Time budget cleared')
  }
  if (!active) {
    return language === 'zh'
      ? createUserNotice('[token-sense] 当前没有时间预算。', '没有可调整的预算')
      : createUserNotice('[token-sense] No active time budget.', 'No active time budget')
  }

  const budget = formatDuration(budgetSeconds)
  const verbZh = action === 'extend' ? '延长' : action === 'shorten' ? '缩短' : '调整'
  const verbEn = action === 'extend' ? 'extended' : action === 'shorten' ? 'shortened' : 'set'
  if (now >= deadlineAt) {
    return language === 'zh'
      ? createUserNotice(`[token-sense] 时间预算${verbZh}为 ${budget}，时间已到，立即交付当前结果。`, `时间预算${verbZh}为 ${budget}，时间已到`)
      : createUserNotice(`[token-sense] Time budget ${verbEn} to ${budget}; time is up. Deliver the current result now.`, `Time budget ${verbEn} to ${budget}; time is up`)
  }
  return language === 'zh'
    ? createUserNotice(`[token-sense] 时间预算${verbZh}为 ${budget}。`, `时间预算${verbZh}为 ${budget}`)
    : createUserNotice(`[token-sense] Time budget ${verbEn} to ${budget}.`, `Time budget ${verbEn} to ${budget}`)
}
