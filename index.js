/** Token Sense: task time budgets and countdown reminders for the main Agent. */

import { ApiEstimateError, estimateWithApi } from './src/api.js'
import { normalizeConfig } from './src/config.js'
import { TaskSenseEngine, isSubagent } from './src/engine.js'
import { estimateHeuristic } from './src/heuristic.js'
import { pickLanguage } from './src/messages.js'
import { registerLiveStatus } from './src/remote.js'
import { invalidDurationText, parseBudgetControl, usageText } from './src/ui-command.js'

export const name = 'token-sense'

function trimText(value, maximum) {
  const text = String(value ?? '').trim()
  return text.length <= maximum ? text : `${text.slice(0, maximum - 1)}…`
}

function contentText(message) {
  if (!Array.isArray(message?.content)) return ''
  return message.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim()
}

/**
 * Collect a bounded tail of recent conversation for the API estimator, including
 * tool call names/arguments and truncated result previews so it can see what work
 * is already in progress. Tool outputs remain bounded and are never persisted.
 */
function collectHistory(session, limit, excludedIds) {
  if (limit <= 0 || typeof session?.deriveMessages !== 'function') return []
  let messages
  try {
    messages = session.deriveMessages()
  } catch {
    return []
  }
  if (!Array.isArray(messages)) return []
  const entries = []
  const toolNames = new Map()
  for (const message of messages) {
    if (message?.id && excludedIds.has(message.id)) continue
    if (message?.role === 'user' && message?.source?.kind === 'user') {
      const text = contentText(message)
      if (text !== '') entries.push({ role: 'user', text: trimText(text, 700) })
    } else if (message?.role === 'assistant' && Array.isArray(message.content)) {
      const text = contentText(message)
      const calls = []
      for (const block of message.content) {
        if (block?.type !== 'tool-call' || typeof block.name !== 'string') continue
        if (typeof block.id === 'string') toolNames.set(block.id, block.name)
        calls.push(`${block.name}(${trimText(block.arguments, 240)})`)
      }
      const combined = [text, calls.length > 0 ? `Tool calls: ${calls.join('; ')}` : '']
        .filter(Boolean)
        .join('\n')
      if (combined !== '') entries.push({ role: 'assistant', text: trimText(combined, 900) })
    } else if (message?.role === 'tool') {
      const result = contentText(message)
      if (result === '') continue
      const name = (typeof message.toolCallId === 'string' && toolNames.get(message.toolCallId)) || 'tool'
      entries.push({
        role: 'tool',
        text: trimText(`${name}${message.isError === true ? ' [error]' : ''}: ${result}`, 400),
      })
    }
  }
  return entries.slice(-limit)
}

/**
 * Choose the optional API-estimate route: an explicit provider/model pair, the user's
 * Token Sense auxiliary-model selection, or the current conversation model.
 */
async function resolveRoute(config, route, slot, signal) {
  if (config.apiProvider !== '' && config.apiModel !== '') {
    return { provider: config.apiProvider, model: config.apiModel }
  }
  const primary = route?.provider && route?.model ? { provider: route.provider, model: route.model } : undefined
  if (slot !== undefined && typeof slot.resolve === 'function') {
    const selection = await slot.resolve(primary, signal)
    if (selection?.route?.provider && selection?.route?.model) {
      return { provider: selection.route.provider, model: selection.route.model, configure: selection.configure }
    }
  }
  return primary ?? { provider: undefined, model: undefined }
}

/**
 * Bind the optional Token Sense model preference. When the Host's auxiliary-model
 * service is present, its model picker controls the route used by API mode.
 */
function bindEstimateSlot(ctx) {
  let bound
  let warned = false
  const bindNow = () => {
    if (bound !== undefined) return bound
    try {
      const service = typeof ctx.get === 'function' ? ctx.get('auxiliaryModel') : undefined
      const AuxiliaryModel = service?.constructor
      if (AuxiliaryModel === undefined || typeof AuxiliaryModel.bindSlot !== 'function') return undefined
      bound = AuxiliaryModel.bindSlot(ctx, {
        id: 'token-sense-estimate',
        defaultModel: 'primary',
        defaultEffort: 'lowest',
        notice: 'history',
        label: { en: 'Token Sense estimation', zh: 'Token Sense 时间估算' },
      })
      return bound
    } catch (error) {
      if (!warned) {
        warned = true
        try {
          ctx.logger?.warn?.('token-sense: could not bind the optional model selector; using the configured or primary route.', error)
        } catch {
          // The plugin still works without the optional model picker.
        }
      }
      return undefined
    }
  }
  const immediate = bindNow()
  if (immediate !== undefined) return immediate
  // Base services may activate after profile-bundle rows. Bind when the optional
  // auxiliary-model service appears so its picker still owns this task.
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['auxiliaryModel'], () => { bindNow() })
    } catch {
      // Resolve later with the primary route if this Host has no auxiliary service.
    }
  }
  return {
    resolve(primary, signal) {
      const live = bound ?? bindNow()
      if (live === undefined) return Promise.resolve({ route: primary, configure: undefined })
      return live.resolve(primary, signal)
    },
  }
}

/** Expose budget controls to the Web client without creating a chat message. */
function installBudgetCommand(ctx, engine, config) {
  const register = (commands) => {
    if (commands === undefined || commands === null || typeof commands.register !== 'function') return false
    const definition = {
      name: 'time-budget',
      description: 'Adjust the Token Sense budget, next-task preset, or saving mode.',
      input: { hint: '[5m | extend 2m | shorten 1m | next 3m | next-clear | mode gentle|normal|aggressive | clear | status]' },
      recordInput: false,
      handler: ({ agent, rawInput }) => {
        const parsed = parseBudgetControl(rawInput)
        const language = parsed.language ?? pickLanguage(config.language, String(rawInput ?? ''))
        if (parsed.action === 'invalid') {
          return {
            kind: 'error',
            text: parsed.reason === 'duration' ? invalidDurationText(language) : usageText(language),
          }
        }
        if (isSubagent(agent) && !config.includeSubagents) {
          return {
            kind: 'error',
            text: language === 'zh' ? '子 Agent 会话不单独使用时间预算。' : 'Subagent sessions do not use a separate time budget.',
          }
        }
        const key = agent?.session?.id ?? agent?.id
        if (key === undefined) {
          return {
            kind: 'error',
            text: language === 'zh' ? '无法确定当前会话。' : 'The current session could not be determined.',
          }
        }
        return engine.applyUiCommand(key, parsed, Date.now(), language)
      },
    }
    try {
      ctx.effect(() => commands.register(definition), 'token-sense: register time-budget command')
      return true
    } catch (error) {
      try {
        ctx.logger?.warn?.('token-sense: could not register the time-budget command.', error)
      } catch {
        // UI controls are optional; budget reminders continue without them.
      }
      return false
    }
  }
  if (register(typeof ctx.get === 'function' ? ctx.get('commands') : undefined)) return
  // Some compositions mount commands after profile bundles. Register when the
  // optional service appears instead of taking a hard dependency on it.
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['commands'], () => {
        register(typeof ctx.get === 'function' ? ctx.get('commands') : undefined)
      })
    } catch {
      // No command surface in this composition; the Host plugin still works.
    }
  }
}

/**
 * Install the Token Sense step wrapper, disposal hooks, and state cleanup.
 * @param {object} ctx Cordis plugin context.
 * @param {unknown} rawConfig Loader row config.
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  let lastApiWarningAt = 0
  const modelSlot = bindEstimateSlot(ctx)

  const warnApi = (error) => {
    const now = Date.now()
    if (now - lastApiWarningAt < 60_000) return
    lastApiWarningAt = now
    try {
      ctx.logger?.warn?.('token-sense: API estimation failed; using heuristics.', error)
    } catch {
      // Logging must never block a model step.
    }
  }

  const engine = new TaskSenseEngine({
    config,
    now: Date.now,
    warn(message, error) {
      try {
        ctx.logger?.warn?.(`token-sense: ${message}.`, error)
      } catch {
        // Logging must never block a model step.
      }
    },
    async estimateTask(input) {
      const heuristic = { ...input.heuristic, method: 'heuristic', fallback: false }
      if (config.estimator !== 'api') return heuristic
      const llm = typeof ctx.get === 'function' ? ctx.get('llm') : undefined
      if (llm === undefined || llm === null || typeof llm.stream !== 'function') {
        const reason = 'LLM service unavailable'
        warnApi(new Error(reason))
        return { ...heuristic, fallback: true, fallbackReason: reason }
      }
      let route
      try {
        route = await resolveRoute(config, input.payload?.modelSelection, modelSlot, input.signal)
      } catch (error) {
        if (input.signal?.aborted) throw error
        const reason = error instanceof Error ? error.message : String(error)
        warnApi(error)
        return { ...heuristic, fallback: true, fallbackReason: reason }
      }
      if (!route.provider || !route.model) {
        const reason = 'no provider/model route'
        warnApi(new Error(reason))
        return { ...heuristic, fallback: true, fallbackReason: reason }
      }
      const history = collectHistory(
        input.session,
        config.apiContextMessages,
        new Set(input.claimedIds),
      )
      try {
        const result = await estimateWithApi({
          llm,
          provider: route.provider,
          model: route.model,
          configure: route.configure,
          heuristic: input.heuristic,
          heuristicCategory: input.heuristic.category,
          heuristicConfidence: input.heuristic.confidence,
          limits: input.limits,
          timeoutMs: config.apiTimeoutMs,
          maxTokens: config.apiMaxOutputTokens,
          signal: input.signal,
          taskText: input.text,
          history,
          attachments: input.attachments,
        })
        // 0 means the API estimate is authoritative. A positive value is an
        // optional safety cap relative to the local heuristic.
        if (config.apiMaxHeuristicMultiple > 0) {
          const cap = Math.max(
            input.limits.minSeconds,
            Math.min(input.limits.maxSeconds, Math.round((input.heuristic.seconds * config.apiMaxHeuristicMultiple) / 5) * 5),
          )
          return { ...result, seconds: Math.min(result.seconds, cap), method: 'api', fallback: false }
        }
        return { ...result, method: 'api', fallback: false }
      } catch (error) {
        if (input.signal?.aborted) throw error
        if (!(error instanceof ApiEstimateError) || !error.message.includes('cancelled')) warnApi(error)
        return { ...heuristic, fallback: true, fallbackReason: error instanceof Error ? error.message : String(error) }
      }
    },
  })
  installBudgetCommand(ctx, engine, config)
  registerLiveStatus(ctx, engine)

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision?.kind !== 'enter') return decision
    let notice
    let pending = []
    try {
      notice = await engine.processStep(payload, decision)
      pending = engine.takePending(payload)
    } catch (error) {
      if (!payload?.signal?.aborted) {
        try {
          ctx.logger?.warn?.('token-sense: could not add a time-budget reminder.', error)
        } catch {
          // Never fail a model step because of a reminder defect.
        }
      }
      return decision
    }
    if (payload?.signal?.aborted || (notice === undefined && pending.length === 0)) return decision
    return {
      ...decision,
      messages: [...decision.messages, ...pending, ...(notice === undefined ? [] : [notice])],
    }
  }, { prepend: true })

  ctx.on('agent/disposed', ({ agent }) => engine.forget(agent))
  ctx.effect(() => () => engine.clear(), 'token-sense: clear time-budget state')
}
