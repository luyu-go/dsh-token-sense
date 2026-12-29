/** Configuration defaults and dependency-free validation for Token Sense. */

export const DEFAULT_CONFIG = Object.freeze({
  estimator: 'heuristic',
  mode: 'normal',
  reminderIntervalSeconds: 15,
  language: 'auto',
  apiProvider: '',
  apiModel: '',
  apiTimeoutMs: 8000,
  apiMaxOutputTokens: 512,
  apiContextMessages: 12,
  apiMaxHeuristicMultiple: 0,
  minSeconds: 5,
  maxSeconds: 900,
  includeSubagents: false,
})

const KNOWN_KEYS = new Set(Object.keys(DEFAULT_CONFIG))

/**
 * Unwrap one Loader config value. Fields marked `.volatile()` arrive as
 * wrapper objects whose `.get()` reads the live value written by the Settings
 * service; ordinary fields arrive as plain JSON values.
 * @param {unknown} value raw config entry.
 */
export function unwrapVolatile(value) {
  if (value === null || typeof value !== 'object' || typeof value.get !== 'function') return value
  const volatile = Object.getOwnPropertySymbols(value).some(symbol => String(symbol).includes('cosmokit.volatile'))
  return volatile ? value.get() : value
}

function integer(raw, key, minimum, maximum) {
  const value = raw[key]
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new TypeError(`token-sense: ${key} must be an integer from ${minimum} to ${maximum}, got ${JSON.stringify(value)}`)
  }
  return value
}

function string(raw, key, maximumLength = 256) {
  const value = raw[key]
  if (typeof value !== 'string' || value.length > maximumLength) {
    throw new TypeError(`token-sense: ${key} must be a string of at most ${maximumLength} characters`)
  }
  return value.trim()
}

/**
 * Merge raw Loader config with defaults and reject invalid or misspelled fields.
 * @param {unknown} input row config supplied by the Cordis Loader.
 * @returns {Readonly<typeof DEFAULT_CONFIG>} normalized settings.
 */
export function normalizeConfig(input) {
  if (input !== undefined && input !== null && (typeof input !== 'object' || Array.isArray(input))) {
    throw new TypeError('token-sense: config must be a mapping')
  }
  const plain = input === undefined || input === null
    ? {}
    : Object.fromEntries(Object.entries(input).map(([key, value]) => [key, unwrapVolatile(value)]))
  const raw = { ...DEFAULT_CONFIG, ...plain }
  for (const key of Object.keys(plain)) {
    if (!KNOWN_KEYS.has(key)) throw new TypeError(`token-sense: unknown config key ${JSON.stringify(key)}`)
  }
  if (!['api', 'heuristic'].includes(raw.estimator)) {
    throw new TypeError('token-sense: estimator must be "api" or "heuristic"')
  }
  if (!['auto', 'zh', 'en'].includes(raw.language)) {
    throw new TypeError('token-sense: language must be "auto", "zh", or "en"')
  }
  if (!['gentle', 'normal', 'aggressive'].includes(raw.mode)) {
    throw new TypeError('token-sense: mode must be "gentle", "normal", or "aggressive"')
  }
  if (typeof raw.includeSubagents !== 'boolean') {
    throw new TypeError('token-sense: includeSubagents must be a boolean')
  }
  const minSeconds = integer(raw, 'minSeconds', 5, 3600)
  const maxSeconds = integer(raw, 'maxSeconds', minSeconds, 86400)
  const apiMaxHeuristicMultiple = raw.apiMaxHeuristicMultiple
  if (
    typeof apiMaxHeuristicMultiple !== 'number'
    || !Number.isFinite(apiMaxHeuristicMultiple)
    || apiMaxHeuristicMultiple < 0
    || apiMaxHeuristicMultiple > 10
    || (apiMaxHeuristicMultiple > 0 && apiMaxHeuristicMultiple < 1)
  ) {
    throw new TypeError(`token-sense: apiMaxHeuristicMultiple must be 0 (no cap) or a number from 1 to 10, got ${JSON.stringify(apiMaxHeuristicMultiple)}`)
  }
  const apiProvider = string(raw, 'apiProvider')
  const apiModel = string(raw, 'apiModel')
  if ((apiProvider === '') !== (apiModel === '')) {
    throw new TypeError('token-sense: apiProvider and apiModel must be set together or both left empty')
  }
  return Object.freeze({
    estimator: raw.estimator,
    mode: raw.mode,
    reminderIntervalSeconds: integer(raw, 'reminderIntervalSeconds', 1, 3600),
    language: raw.language,
    apiProvider,
    apiModel,
    apiTimeoutMs: integer(raw, 'apiTimeoutMs', 500, 60000),
    apiMaxOutputTokens: integer(raw, 'apiMaxOutputTokens', 64, 2048),
    apiContextMessages: integer(raw, 'apiContextMessages', 0, 20),
    apiMaxHeuristicMultiple,
    minSeconds,
    maxSeconds,
    includeSubagents: raw.includeSubagents,
  })
}
