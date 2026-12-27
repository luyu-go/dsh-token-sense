/** Deterministic, zero-token user commands for adjusting the active task budget. */

/** Uppercase/lowercase English units, common Chinese units, and the half-hour forms. */
const DURATION = /^(\d+(?:\.\d+)?)\s*(?:more\s+)?(秒钟?|分钟?|小时|钟头|seconds?|secs?|minutes?|mins?|hours?|hrs?|[smh])$/i
const HALF_DURATION = /^半(?:个)?(小时|钟头|分钟)$/

function normalize(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .trim()
    .replace(/^(?:请|麻烦|帮我|请帮我|please|pls|can you|could you)\s*[,，:：]?\s*/i, '')
    .replace(/[。.!！?？~～]+$/u, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Parse a duration such as `5分钟`, `2m`, `90s`, or `half an hour`-style Chinese `半小时`.
 * @param {unknown} value candidate duration.
 * @returns {number | undefined} positive whole seconds, or undefined.
 */
export function parseTimeDuration(value) {
  const text = normalize(value).toLowerCase()
  const half = HALF_DURATION.exec(text)
  if (half !== null) return half[1].startsWith('分') ? 30 : 1800
  const match = DURATION.exec(text)
  if (match === null) return undefined
  const amount = Number(match[1])
  const unit = match[2]
  const factor = unit.startsWith('秒') || unit.startsWith('s')
    ? 1
    : unit.startsWith('分') || unit.startsWith('m')
      ? 60
      : 3600
  const seconds = Math.round(amount * factor)
  return Number.isFinite(seconds) && seconds >= 1 ? seconds : undefined
}

const CLEAR_PATTERNS = [
  /^(?:取消|清除|关闭|停止)\s*(?:本次|当前|这个)?(?:任务)?(?:的)?(?:时间限制|时间预算|时间提醒|倒计时|计时|时间)$/,
  /^(?:不用|不要|无需|不需要)\s*(?:再)?(?:计时|倒计时|时间限制|时间预算|提醒)$/,
  /^(?:(?:clear|cancel|remove|disable|turn\s+off|stop)\s+(?:(?:the|my)\s+)?(?:(?:current|this)\s+)?(?:(?:time|task)\s+)?(?:(?:budget|limit|countdown|timer|reminders?)|time(?:\s+limit)?)|(?:no|without)\s+(?:(?:time|task)\s+)?(?:budget|limit|timer))$/i,
]

const SET_PATTERNS = [
  /^(?:时间|预算)\s*(?:调整|修改)\s*[:：]?\s*(.+)$/,
  /^(?:(?:设置|设定|调整|修改)\s*)?(?:把|将)?(?:本次|当前|这个)?(?:任务)?(?:的)?(?:时间预算|时间限制|时间|预算|时限)\s*(?:改为|改成|设为|设置为|设定为|调整为|调整到|缩短为|缩短到|减少到|减少为|调到|到|成|为)\s*(.+)$/,
  /^(?:缩短|减少)到\s*(.+)$/,
  /^(?:set|change|adjust|make)\s+(?:(?:the|my)\s+)?(?:(?:task|current)\s+)?(?:(?:time|task)\s+)?(?:time\s*limit|budget|limit|deadline|timer|time)\s+(?:to\s+)?(.+)$/i,
  /^(?:time\s+budget|time\s+limit|budget|deadline|timer)\s*[:=]\s*(.+)$/i,
  /^(?:shorten|reduce|cut)\s+to\s+(.+)$/i,
]

const EXTEND_PATTERNS = [
  /^(?:再)?(?:延长|增加|加)\s*[:：]?\s*(.+)$/,
  /^(?:再|多)?给(?:我)?\s*(.+)$/,
  /^(?:extend|add)\s*[:：]\s*(.+)$/i,
  /^(?:extend|add)\s+(?:(?:the|my)\s+)?(?:(?:time|task)\s+)?(?:(?:budget|limit)\s+)?(?:(?:by|for)\s+)?(.+)$/i,
  /^add\s+(.+?)\s+(?:to|for)\s+(?:(?:the|my)\s+)?(?:(?:time|task)\s+)?(?:budget|limit|time)$/i,
  /^(?:give|grant)\s+me\s+(?:another\s+)?(.+)$/i,
]

const SHORTEN_PATTERNS = [
  /^(?:缩短|减少|减)\s*[:：]?\s*(.+)$/,
  /^(?:shorten|reduce|cut)\s*[:：]\s*(.+)$/i,
  /^(?:shorten|reduce|cut)\s+(?:by\s+)?(?:(?:the|my)\s+)?(?:(?:time|task)\s+)?(?:(?:budget|limit)\s+)?(.+?)(?:\s+(?:from|of|by)\s+(?:(?:the|my)\s+)?(?:(?:time|task)\s+)?(?:budget|limit|time))?$/i,
]

function parseWith(patterns, action, text) {
  for (const pattern of patterns) {
    const match = pattern.exec(text)
    if (match === null) continue
    const seconds = parseTimeDuration(match[1])
    return seconds === undefined ? undefined : { action, seconds }
  }
  return undefined
}

/**
 * Recognize one complete user message as a budget-adjustment command.
 * A message with additional task instructions is intentionally not treated as a command.
 * @param {unknown} value user message text.
 * @returns {{action: 'set' | 'extend' | 'shorten' | 'clear', seconds?: number} | undefined}
 */
export function parseTimeCommand(value) {
  const text = normalize(value)
  if (text === '') return undefined
  if (CLEAR_PATTERNS.some(pattern => pattern.test(text))) return { action: 'clear' }
  return parseWith(SET_PATTERNS, 'set', text)
    ?? parseWith(EXTEND_PATTERNS, 'extend', text)
    ?? parseWith(SHORTEN_PATTERNS, 'shorten', text)
}
