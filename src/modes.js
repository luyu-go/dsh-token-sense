/** Time-saving modes shared by the Host engine and command parsing. */

export const MODE_NAMES = Object.freeze(['gentle', 'normal', 'aggressive'])

export const MODE_FACTORS = Object.freeze({
  gentle: 1.4,
  normal: 1,
  aggressive: 0.6,
})

/**
 * Normalize a mode name, falling back to normal for unknown values.
 * @param {unknown} value candidate mode name.
 * @returns {'gentle' | 'normal' | 'aggressive'}
 */
export function normalizeMode(value) {
  const mode = String(value ?? '').toLowerCase()
  return MODE_NAMES.includes(mode) ? mode : 'normal'
}

/**
 * Apply a mode to an automatic estimate, preserving the 5-second grid and limits.
 * Manual adjustments and next-task presets bypass this function.
 * @param {number} seconds automatic estimate in seconds.
 * @param {'gentle' | 'normal' | 'aggressive'} mode selected time-saving mode.
 * @param {{minSeconds: number, maxSeconds: number}} limits inclusive bounds.
 * @returns {number}
 */
export function scaleForMode(seconds, mode, limits) {
  const factor = MODE_FACTORS[normalizeMode(mode)]
  const rounded = Math.round((seconds * factor) / 5) * 5
  const clamped = Math.min(limits.maxSeconds, Math.max(limits.minSeconds, rounded))
  return Math.min(limits.maxSeconds, Math.max(limits.minSeconds, Math.round(clamped / 5) * 5))
}
