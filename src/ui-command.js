/** Parsing shared by the UI-facing Host command and its tests. */

import { parseTimeDuration } from './time-command.js'
import { MODE_NAMES } from './modes.js'

const ACTIONS = new Set(['set', 'extend', 'shorten'])

/**
 * Parse `/time-budget` input. The Web control appends `--lang zh|en` so the
 * command response and model-visible confirmation follow the active UI locale.
 * @param {unknown} value raw command input.
 * @returns {{action: 'status' | 'clear' | 'set' | 'extend' | 'shorten' | 'next' | 'next-clear' | 'mode' | 'invalid', seconds?: number, mode?: 'gentle' | 'normal' | 'aggressive', reason?: 'duration' | 'syntax', language?: 'zh' | 'en'}}
 */
export function parseBudgetControl(value) {
  const tokens = String(value ?? '').trim().split(/\s+/).filter(Boolean)
  let language
  for (let index = 0; index < tokens.length; index++) {
    if (tokens[index] !== '--lang') continue
    const candidate = tokens[index + 1]?.toLowerCase()
    if (candidate === 'zh' || candidate === 'en') language = candidate
    tokens.splice(index, 2)
    break
  }
  if (tokens.length === 0 || (tokens.length === 1 && tokens[0].toLowerCase() === 'status')) {
    return { action: 'status', language }
  }
  const action = tokens[0].toLowerCase()
  if (action === 'clear') {
    return tokens.length === 1
      ? { action: 'clear', language }
      : { action: 'invalid', reason: 'syntax', language }
  }
  if (action === 'next') {
    const seconds = parseTimeDuration(tokens.slice(1).join(' '))
    return seconds === undefined
      ? { action: 'invalid', reason: 'duration', language }
      : { action: 'next', seconds, language }
  }
  if (action === 'next-clear') {
    return tokens.length === 1
      ? { action: 'next-clear', language }
      : { action: 'invalid', reason: 'syntax', language }
  }
  if (action === 'mode') {
    const mode = tokens[1]?.toLowerCase()
    return tokens.length === 2 && MODE_NAMES.includes(mode)
      ? { action: 'mode', mode, language }
      : { action: 'invalid', reason: 'syntax', language }
  }
  if (ACTIONS.has(action)) {
    const seconds = parseTimeDuration(tokens.slice(1).join(' '))
    return seconds === undefined
      ? { action: 'invalid', reason: 'duration', language }
      : { action, seconds, language }
  }
  const seconds = parseTimeDuration(tokens.join(' '))
  return seconds === undefined
    ? { action: 'invalid', reason: 'syntax', language }
    : { action: 'set', seconds, language }
}

/**
 * One-line usage error for invalid UI or slash-command input.
 * @param {'zh' | 'en'} language response language.
 */
export function usageText(language) {
  const usage = '/time-budget [5m | extend 2m | shorten 1m | next 3m | next-clear | mode gentle|normal|aggressive | clear | status]'
  return language === 'zh' ? `用法：${usage}` : `Usage: ${usage}`
}

/**
 * Duration-specific error for the Web control's custom input and malformed
 * extend/shorten arguments, instead of showing the entire command grammar.
 * @param {'zh' | 'en'} language response language.
 */
export function invalidDurationText(language) {
  return language === 'zh'
    ? '时长无效。请输入例如 5m、90s 或 1h。'
    : 'Invalid duration. Enter a value such as 5m, 90s, or 1h.'
}
