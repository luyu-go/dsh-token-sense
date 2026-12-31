/** Token Sense: task time budgets and countdown reminders for the main Agent. */

import { ApiEstimateError, apiFloorSeconds, estimateWithApi } from './src/api.js'
import Schema from '@deepseek-ai/schemastery'

import { normalizeConfig } from './src/config.js'
import { TaskSenseEngine, isSubagent } from './src/engine.js'
import { estimateHeuristic } from './src/heuristic.js'
import { mergeUserNotices, pickLanguage } from './src/messages.js'
import { registerLiveStatus, registerStatusRoute } from './src/remote.js'
import { invalidDurationText, parseBudgetControl, usageText } from './src/ui-command.js'

export const name = 'token-sense'

/**
 * Settings schema. Mode and the API-estimate cost controls are `.volatile()`:
 * DSH's Settings page edits them live and writes them into the profile patch;
 * the remaining fields are ordinary Loader configuration. Every field mirrors
 * `DEFAULT_CONFIG` so the settings form and the runtime validation agree.
 */
export const Config = Schema.object({
  estimator: Schema.union([Schema.const('heuristic'), Schema.const('api')]).default('heuristic').volatile()
    .description({ zh: '估值方式。heuristic 使用本地启发式，不调用模型、不消耗 API token；api 为每个新任务调用一次辅助模型，会消耗 token，失败时自动回退到启发式。', en: 'Estimator. heuristic makes no model call and costs no API tokens; api calls the auxiliary model once per new task and falls back to heuristics on failure.' }),
  mode: Schema.union([Schema.const('gentle'), Schema.const('normal'), Schema.const('aggressive')]).default('normal').volatile()
    .description({ zh: '时间模式。温和=时间×1.4；普通=×1.0；激进=×0.6，更省 token，但时间过短时有概率被 AI 当作不合理要求而忽视，可能反而没有 token 优化效果。只影响之后的新任务。', en: 'Time mode. gentle ×1.4, normal ×1.0, aggressive ×0.6. Aggressive spends fewer tokens but a limit that is too short may be ignored as unreasonable, so token savings are not guaranteed. Applies to new tasks only.' }),
  reminderIntervalSeconds: Schema.number().default(15).min(1).max(3600)
    .description({ zh: '倒计时提醒间隔（秒）；默认 15 秒。', en: 'Countdown reminder interval in seconds; default 15.' }),
  language: Schema.union([Schema.const('auto'), Schema.const('zh'), Schema.const('en')]).default('auto')
    .description({ zh: '提醒语言。', en: 'Reminder language.' }),
  apiProvider: Schema.string().default('').volatile()
    .description({ zh: 'API 估算的 provider；留空时使用下方辅助模型选择或当前对话模型。', en: 'Provider for API estimates; empty uses the auxiliary-model selection or the current conversation model.' }),
  apiModel: Schema.string().default('').volatile()
    .description({ zh: 'API 估算的 model；需与 provider 同时填写或同时留空。', en: 'Model for API estimates; set together with the provider or leave both empty.' }),
  apiTimeoutMs: Schema.number().default(8000).min(500).max(60000).volatile()
    .description({ zh: 'API 估算超时（毫秒）；失败会回退到启发式。', en: 'API estimate timeout in milliseconds; failures fall back to heuristics.' }),
  apiMaxOutputTokens: Schema.number().default(512).min(64).max(2048).volatile()
    .description({ zh: 'API 估算最多输出的 token 数；调低可减少辅助模型费用。', en: 'Maximum output tokens for API estimates; lower values reduce auxiliary-model cost.' }),
  apiContextMessages: Schema.number().default(12).min(0).max(20).volatile()
    .description({ zh: 'API 估算可看到的最近对话条数（含工具调用/结果摘要）；调低可减少辅助模型费用。', en: 'Recent messages shown to the API estimator, including tool-call/result previews; lower values reduce auxiliary-model cost.' }),
  apiMaxHeuristicMultiple: Schema.union([Schema.const(0), Schema.number().min(1).max(10)]).default(0).volatile()
    .description({ zh: 'API 结果安全上限倍数。0=不封顶，直接采用 API 估值；1–10 时按本地启发式乘该倍数封顶。', en: 'Optional safety cap for API estimates. 0 = trust the API result; 1–10 caps it at the local heuristic times this multiple.' }),
  minSeconds: Schema.number().default(5).min(5).max(3600)
    .description({ zh: '自动估算的最短时间（秒）。', en: 'Minimum automatic estimate in seconds.' }),
  maxSeconds: Schema.number().default(900).min(5).max(86400)
    .description({ zh: '自动估算的最长时间（秒）。', en: 'Maximum automatic estimate in seconds.' }),
  includeSubagents: Schema.boolean().default(false)
    .description({ zh: '是否为子 Agent 会话单独注入时间要求。', en: 'Whether subagent sessions receive their own time requirement.' }),
})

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
      description: 'Adjust the Token Sense budget or next-task preset.',
      input: { hint: '[5m | extend 2m | shorten 1m | next 3m | next-clear | clear | status]' },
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

/** Register the model-callable no-argument early re-estimate tool. */
function installResetTool(ctx, buildDefinition) {
  const register = (tools) => {
    if (tools === undefined || tools === null || typeof tools.register !== 'function') return false
    try {
      ctx.effect(() => tools.register(buildDefinition()), 'token-sense: register reset_time_budget tool')
      return true
    } catch (error) {
      try {
        ctx.logger?.warn?.('token-sense: could not register the early reset tool.', error)
      } catch {
        // The rest of the plugin remains usable without the optional tool.
      }
      return false
    }
  }
  if (register(typeof ctx.get === 'function' ? ctx.get('tools') : undefined)) return
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject(['tools'], () => {
        register(typeof ctx.get === 'function' ? ctx.get('tools') : undefined)
      })
    } catch {
      // Tool registry unavailable in this composition; reminders still work.
    }
  }
}

/**
 * Install the Token Sense step wrapper, disposal hooks, and state cleanup.
 * @param {object} ctx Cordis plugin context.
 * @param {unknown} rawConfig Loader row config.
 */
export function apply(ctx, rawConfig) {
  let lastGoodConfig = normalizeConfig(rawConfig)
  let lastConfigWarning = ''
  const readConfig = () => {
    try {
      lastGoodConfig = normalizeConfig(rawConfig)
      lastConfigWarning = ''
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message !== lastConfigWarning) {
        lastConfigWarning = message
        try {
          ctx.logger?.warn?.('token-sense: invalid live configuration; keeping the last valid values.', error)
        } catch {
          // Configuration must never break a model step.
        }
      }
    }
    return lastGoodConfig
  }
  // A property-reading view instead of one frozen snapshot: volatile Settings
  // fields (mode and API cost controls) take effect on the next step without a
  // plugin reload. Other fields keep the validated values.
  const config = new Proxy({}, {
    get(_target, key) {
      return readConfig()[key]
    },
  })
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
        const floor = apiFloorSeconds(input.heuristic.category, input.limits)
        const floored = result.seconds < floor
          ? { ...result, seconds: floor, confidence: 'low', reason: `${result.reason ?? ''} (raised to category floor)`.trim() }
          : result
        if (config.apiMaxHeuristicMultiple > 0) {
          const cap = Math.max(
            input.limits.minSeconds,
            Math.min(input.limits.maxSeconds, Math.round((input.heuristic.seconds * config.apiMaxHeuristicMultiple) / 5) * 5),
          )
          return { ...floored, seconds: Math.min(floored.seconds, cap), method: 'api', fallback: false }
        }
        return { ...floored, method: 'api', fallback: false }
      } catch (error) {
        if (input.signal?.aborted) throw error
        if (!(error instanceof ApiEstimateError) || !error.message.includes('cancelled')) warnApi(error)
        return { ...heuristic, fallback: true, fallbackReason: error instanceof Error ? error.message : String(error) }
      }
    },
  })
  installBudgetCommand(ctx, engine, config)
  registerLiveStatus(ctx, engine)
  registerStatusRoute(ctx, engine)
  installResetTool(ctx, () => ({
    name: 'reset_time_budget',
    description: 'Re-estimate this task\'s time budget once, only within 10 seconds of task start. Takes no arguments. The auxiliary model receives the complete context currently visible to you and returns a fresh budget, replacing the original timer from now. Call it proactively near the start when the request is a multi-file feature, implementation plus tests, or a long tool/release workflow, even if the initial budget seems plausible; use it earlier when the real scope is clearly larger than the initial budget. After 10 seconds, or if the budget was set manually or by a preset, this tool keeps the current timer and returns why. It does not change the task.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          seconds: { type: 'number' },
          reason: { type: 'string' },
          message: { type: 'string' },
        },
        required: ['ok', 'message'],
        additionalProperties: false,
      },
      render: (_args, value) => [{ type: 'text', text: String(value?.message ?? 'Time-budget reset finished.') }],
    },
    host: 'independent',
    isConcurrencySafe: () => false,
    async execute(_args, exec) {
      const agent = exec?.agent
      const session = agent?.session
      const key = session?.id ?? agent?.id
      if (key === undefined) {
        return { ok: false, reason: 'no_agent', message: 'The current session could not be determined; the budget was not reset.' }
      }
      const started = engine.beginReset(key, Date.now())
      if (!started.ok) return { ...started }
      try {
        const llm = typeof ctx.get === 'function' ? ctx.get('llm') : undefined
        if (llm === undefined || llm === null || typeof llm.stream !== 'function') {
          throw new Error('LLM service unavailable')
        }
        const primary = typeof agent?.model?.current === 'function' ? agent.model.current() : undefined
        const route = await resolveRoute(config, primary, modelSlot, exec?.signal)
        if (!route?.provider || !route?.model) throw new Error('no provider/model route for auxiliary estimation')
        let contextMessages = []
        if (typeof session?.deriveMessages === 'function') {
          try {
            const derived = session.deriveMessages()
            if (Array.isArray(derived)) contextMessages = derived
          } catch {
            throw new Error('could not read the current main-model context')
          }
        }
        const result = await estimateWithApi({
          llm,
          provider: route.provider,
          model: route.model,
          configure: route.configure,
          limits: { minSeconds: config.minSeconds, maxSeconds: config.maxSeconds },
          timeoutMs: config.apiTimeoutMs,
          maxTokens: config.apiMaxOutputTokens,
          signal: exec?.signal,
          reset: true,
          contextMessages,
        })
        return engine.finishReset(key, started.token, result, Date.now())
      } catch (error) {
        engine.cancelReset(key, started.token)
        const detail = error instanceof Error ? error.message : String(error)
        return {
          ok: false,
          reason: 'estimate_failed',
          message: `Time budget was not reset; the original budget remains. Auxiliary re-estimation failed: ${detail}`,
        }
      }
    },
  }))

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision?.kind !== 'enter') return decision
    let notice
    let pending = []
    try {
      notice = await engine.processStep(payload, decision)
      pending = engine.takePending(payload)
      if (notice !== undefined && pending.length > 0) {
        notice = mergeUserNotices([...pending, notice])
        pending = []
      }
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

  // Keep the task alive across automatic Goal rounds: the Agent briefly becomes
  // idle between rounds before the Goal driver queues the next one. Only clear
  // when the Agent is idle and no active Goal is armed to continue.
  const idleAgents = new WeakSet()
  const hasArmedGoal = (agent) => {
    try {
      const goals = typeof ctx.get === 'function' ? ctx.get('goals') : undefined
      const view = goals && typeof goals.get === 'function' ? goals.get(agent) : undefined
      return view?.phase === 'active' && view?.activation === 'armed'
    } catch {
      // Goal support is optional; without it an idle Agent finishes the task.
      return false
    }
  }
  const finishWhenStopped = (agent) => {
    if (idleAgents.has(agent) && !hasArmedGoal(agent)) engine.finishTask(agent)
  }
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle') {
      idleAgents.add(agent)
      finishWhenStopped(agent)
    } else {
      idleAgents.delete(agent)
    }
  })
  // Pause, completion, blocking, or clearing an already-idle Goal must remove
  // the finished task's budget without waiting for another Agent transition.
  ctx.on('goal/changed', ({ agent }) => finishWhenStopped(agent))
  ctx.on('agent/disposed', ({ agent }) => engine.forget(agent))
  ctx.effect(() => () => engine.clear(), 'token-sense: clear time-budget state')
}
