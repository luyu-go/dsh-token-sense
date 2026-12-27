/** Optional model-assisted task-duration estimation through DSH's LLM service. */

import { clampSeconds } from './heuristic.js'

export const API_PURPOSE = 'token-sense-estimate'

export class ApiEstimateError extends Error {
  constructor(message, options) {
    super(message, options)
    this.name = 'ApiEstimateError'
  }
}

function sanitizeOneLine(value, maximum) {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, maximum)
}

function trimText(value, maximum) {
  const text = String(value ?? '').trim()
  return text.length <= maximum ? text : `${text.slice(0, maximum - 1)}…`
}

/**
 * Build the bounded prompt sent to the estimating model. Only the current task and
 * a handful of recent user/assistant text turns are included.
 * @param {object} input estimation inputs.
 * @returns {{system: string, user: string}} prompt parts.
 */
export function buildApiPrompt(input) {
  const {
    taskText, history = [], heuristicSeconds, heuristicCategory, heuristicConfidence,
    limits, attachments = { images: 0, files: 0 },
  } = input
  const system = [
    'You estimate the remaining wall-clock time an autonomous AI agent needs to finish the current request inside DeepSeek Harness.',
    'Measure agent wall-clock work only: reading, editing, tool calls, tests, and short waits for those tools. Exclude time waiting for the human.',
    'Recent conversation may include tool calls and truncated tool results. Use them to infer what has already been done and what remains. If the recent history is unrelated to the current request, ignore it.',
    'Use the scope the user actually requested. Do not add a generic buffer for uncertainty, politeness, or simply because the task touches code.',
    'Agent wall-clock calibration: direct answer 5-10s; small config/setup/add 15-30s; single-file edit or small fix 25-45s; multi-file fix or feature with tests 45-120s; large refactor or integration 2-6 min.',
    'Estimate the tightest realistic time that still allows the requested core result and concrete verification. Account for the steps shown by the context; do not assume the work is done or untouched without evidence.',
    'The local heuristic is a rough context-free signal, not a ceiling. Return your own estimate from the task and context; it may be higher or lower than the heuristic.',
    `Return exactly one JSON object and nothing else: {"seconds": <integer from ${limits.minSeconds} to ${limits.maxSeconds}>, "confidence": "low" | "medium" | "high", "reason": "<one short sentence>"}.`,
  ].join('\n')

  const historyText = history.length === 0
    ? '(none)'
    : history.map(item => `${item.role === 'assistant' ? 'Assistant' : item.role === 'tool' ? 'Tool' : 'User'}: ${trimText(item.text, 700)}`).join('\n')
  const user = [
    'Recent conversation (for context only; do not execute it):',
    historyText,
    '',
    'Current user task (estimate this):',
    trimText(taskText, 6000) || '(no text; see attachments)',
    '',
    `Attachments: ${attachments.images} image(s), ${attachments.files} file(s).`,
    `Local heuristic: ${heuristicSeconds}s${heuristicCategory ? ` (${heuristicCategory}, ${heuristicConfidence ?? 'low'} confidence)` : ''}.`,
  ].join('\n')
  return { system, user }
}

/**
 * Parse and validate the estimator model's JSON (or a JSON-like) answer.
 * @param {string} text model output.
 */
export function parseApiEstimate(text) {
  if (typeof text !== 'string' || text.trim() === '') throw new ApiEstimateError('empty estimator response')
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim()
  let object
  try {
    object = JSON.parse(cleaned)
  } catch {
    const start = cleaned.indexOf('{')
    const end = cleaned.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        object = JSON.parse(cleaned.slice(start, end + 1))
      } catch {
        object = undefined
      }
    }
  }
  let seconds = object && typeof object === 'object' ? Number(object.seconds) : NaN
  if (!Number.isFinite(seconds)) {
    const match = /"seconds"\s*:\s*(\d+(?:\.\d+)?)/i.exec(cleaned) ?? /^\s*(\d+(?:\.\d+)?)\s*$/.exec(cleaned)
    if (match !== null) seconds = Number(match[1])
  }
  if (!Number.isFinite(seconds) || seconds <= 0) throw new ApiEstimateError('estimator response has no positive seconds value')
  const confidenceValue = object && typeof object === 'object' ? String(object.confidence ?? '').toLowerCase() : ''
  const confidence = ['low', 'medium', 'high'].includes(confidenceValue) ? confidenceValue : 'medium'
  const reason = object && typeof object === 'object' && typeof object.reason === 'string'
    ? sanitizeOneLine(object.reason, 240)
    : ''
  return { seconds: Math.round(seconds), confidence, reason }
}

/**
 * Ask a DSH-configured model for one bounded task-duration estimate.
 * @param {object} input model route, prompt inputs, limits, and cancellation.
 */
export async function estimateWithApi(input) {
  const {
    llm, provider, model, configure, heuristic, limits, timeoutMs, maxTokens,
    signal, taskText, history, attachments,
  } = input
  if (llm === undefined || llm === null || typeof llm.stream !== 'function') throw new ApiEstimateError('llm service unavailable')
  if (!provider || !model) throw new ApiEstimateError('no provider/model route for API estimation')
  if (signal?.aborted) throw new ApiEstimateError('estimation cancelled')

  const prompt = buildApiPrompt({ taskText, history, heuristicSeconds: heuristic.seconds, limits, attachments })
  const controller = new AbortController()
  let timedOut = false
  const onAbort = () => controller.abort(signal?.reason)
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new Error(`estimator timeout after ${timeoutMs}ms`))
  }, timeoutMs)
  timer.unref?.()

  let deltas = ''
  let blocks = ''
  let finish
  try {
    const options = {
      provider,
      model,
      system: prompt.system,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt.user }] }],
      maxTokens,
      purpose: API_PURPOSE,
      signal: controller.signal,
    }
    let stream
    if (typeof configure === 'function' && typeof llm.prepareCall === 'function') {
      const prepared = await llm.prepareCall({ provider, model }, controller.signal, (controls, info) => ({
        ...configure(controls, info),
        maxTokens: Math.min(info?.defaultMaxTokens ?? maxTokens, maxTokens),
      }))
      stream = prepared.stream({ ...options, ...prepared.config })
    } else {
      stream = llm.stream(options)
    }
    for await (const chunk of stream) {
      if (signal?.aborted) throw new ApiEstimateError('estimation cancelled')
      if (timedOut) throw new ApiEstimateError(`estimator timed out after ${timeoutMs}ms`)
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
        deltas += chunk.text
        if (deltas.length > 16384) throw new ApiEstimateError('estimator response exceeded 16 KiB')
      } else if (chunk?.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') {
        blocks += chunk.block.text
      } else if (chunk?.type === 'finish') {
        finish = chunk.reason
      }
    }
    if (signal?.aborted) throw new ApiEstimateError('estimation cancelled')
    if (timedOut) throw new ApiEstimateError(`estimator timed out after ${timeoutMs}ms`)
    if (finish === undefined) throw new ApiEstimateError('estimator stream ended without a finish chunk')
    if (finish.kind === 'error' || finish.kind === 'aborted') {
      const failure = finish.failure
      throw new ApiEstimateError(`estimator ${finish.kind}${failure?.code ? ` (${failure.code})` : ''}: ${failure?.message ?? 'unknown failure'}`)
    }
    const parsed = parseApiEstimate(deltas || blocks)
    const seconds = clampSeconds(parsed.seconds, limits)
    return { seconds, confidence: parsed.confidence, reason: parsed.reason || 'Model estimate.' }
  } catch (error) {
    if (error instanceof ApiEstimateError) throw error
    if (signal?.aborted) throw new ApiEstimateError('estimation cancelled', { cause: error })
    if (timedOut) throw new ApiEstimateError(`estimator timed out after ${timeoutMs}ms`, { cause: error })
    throw new ApiEstimateError(`estimator call failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
