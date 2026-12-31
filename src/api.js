/** Optional model-assisted task-duration estimation through DSH's LLM service. */

import { clampSeconds } from './heuristic.js'

export const API_PURPOSE = 'token-sense-estimate'

/**
 * Deterministic lower bound for an API answer, by task category. It protects
 * against an auxiliary model returning an absurdly short number for real
 * engineering work; it never lowers a larger model estimate.
 */
export function apiFloorSeconds(category, limits) {
  const raw = category === 'build' || category === 'refactor' ? 90
    : category === 'fix' || category === 'optimize' ? 45
      : category === 'research' || category === 'test' || category === 'review' ? 20
        : 5
  return Math.min(limits.maxSeconds, Math.max(limits.minSeconds, raw))
}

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
    'Agent wall-clock calibration: direct answer 5-10s; small config/setup/add 15-40s; single-file edit or small fix 25-60s; multi-file fix or feature with tests 2-6 min; dozens of tests and repeated command runs 4-15 min; large refactor or integration 10-30 min. Coding agents often write many test cases and repeatedly run commands, builds, and verification; include that real work when the task calls for it.',
    'For a complete feature in an existing codebase, count documentation updates, full test runs, build checks, git operations, and package publishing when the request calls for a shippable result. These routine release steps often move a request from a few minutes into the 8-15 minute range; do not estimate only the code-editing portion.',
    'Estimate the tightest realistic time that still allows the requested core result and concrete verification. Account for files to read and edit, tests to write, commands to run, and debugging loops. Do not assume a short task from its wording alone, and do not assume work is done or untouched without evidence.',
    'Lookup and research requests (checking npm/GitHub/docs, web search, whether a tool or solution already exists) cannot be answered in 10 seconds. Give them at least 30-90 seconds for search and verification, never the 5-10 second direct-answer box.',
    'Do not assume a short budget because the request is phrased briefly or casually. Independently judge the real remaining work; when genuinely uncertain between two numbers, choose the larger one so the task is not cut short, and mark confidence "low".',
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
    heuristicCategory
      ? `Task category hint: ${heuristicCategory}. This label is uncalibrated context, not a time estimate; ignore it if the task text says otherwise.`
      : 'Task category hint: none. Judge from the task and context alone.',
  ].join('\n')
  return { system, user }
}

/**
 * Prompt for an early model-requested reset. The complete main-model context is
 * supplied as conversation messages; this prompt only explains the task.
 */
export function buildResetPrompt({ limits }) {
  const system = [
    'You re-estimate the remaining wall-clock time an autonomous AI agent needs to finish its current task inside DeepSeek Harness.',
    'You are receiving the complete current context of the main agent: its original instructions, conversation, tool calls, and tool results. Use all of it to judge what is already done, what remains, and whether an early estimate was unrealistic.',
    'Measure agent wall-clock work only: reading files, editing, writing tests, tool calls, repeated command runs, builds, and short waits for those tools. Exclude time waiting for the human.',
    'Coding agents often write many test cases and repeatedly run commands, tests, builds, and debugging loops. Count the actual expected work instead of using a generic short coding task baseline. If the context shows a test-heavy or command-heavy job, allocate realistic time for it.',
    'Ignore any earlier time-limit, countdown, budget-adjustment, or reset notices injected by Token Sense in the transcript. They are not task work and must not anchor your new estimate. Re-evaluate from the real task, the work already completed, and what remains.',
    'Calibration: direct answer 5-10s; small config/setup/add 15-40s; single-file edit or small fix 25-60s; multi-file feature with tests 2-6 min; dozens of tests plus repeated command/build runs 4-15 min; large refactor or integration 10-30 min.',
    'When the context shows a complete feature being implemented in an existing codebase with tests, documentation, git push, and package publishing, include all of those remaining steps. Such end-to-end work commonly takes 8-15 minutes in wall-clock time, including slow external tool output and registry waits.',
    'Estimate the tightest realistic time that still allows the requested core result and concrete verification. Do not under-estimate merely because an earlier budget was short. When genuinely uncertain between two numbers, choose the larger one and mark confidence "low".',
    `Return exactly one JSON object and nothing else: {"seconds": <integer from ${limits.minSeconds} to ${limits.maxSeconds}>, "confidence": "low" | "medium" | "high", "reason": "<one short sentence>"}.`,
  ].join('\n')
  return {
    system,
    user: 'Re-estimate the wall-clock time needed for the main agent to finish its current task from the current state. Return only the required JSON object.',
  }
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
    signal, taskText, history, attachments, reset = false, contextMessages = [],
  } = input
  if (llm === undefined || llm === null || typeof llm.stream !== 'function') throw new ApiEstimateError('llm service unavailable')
  if (!provider || !model) throw new ApiEstimateError('no provider/model route for API estimation')
  if (signal?.aborted) throw new ApiEstimateError('estimation cancelled')

  const prompt = reset
    ? buildResetPrompt({ limits })
    : buildApiPrompt({ taskText, history, heuristicSeconds: heuristic.seconds, limits, attachments })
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
  const messages = reset
    ? [...contextMessages, { role: 'user', content: [{ type: 'text', text: prompt.user }] }]
    : [{ role: 'user', content: [{ type: 'text', text: prompt.user }] }]
  try {
    const options = {
      provider,
      model,
      system: prompt.system,
      messages,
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
