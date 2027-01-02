import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { Config, apply } from '../index.js'
import { ApiEstimateError, apiFloorSeconds, buildApiPrompt, buildResetPrompt, estimateWithApi, parseApiEstimate } from '../src/api.js'
import { DEFAULT_CONFIG, normalizeConfig } from '../src/config.js'
import { TaskSenseEngine, attachmentCounts, isHumanMessage, isSubagent } from '../src/engine.js'
import { estimateHeuristic } from '../src/heuristic.js'
import { buildAdjustmentMessage, buildCountdownMessage, buildInitialMessage, buildNextTaskMessage, buildOverdueMessage, createUserNotice, formatDuration, mergeUserNotices, pickLanguage } from '../src/messages.js'
import { parseTimeCommand, parseTimeDuration } from '../src/time-command.js'
import { invalidDurationText, parseBudgetControl, usageText } from '../src/ui-command.js'
import { registerLiveStatus, registerStatusRoute, STATUS_ROUTE } from '../src/remote.js'

const LIMITS = { minSeconds: 10, maxSeconds: 900 }

function human(text, extras = []) {
  return {
    id: `m-${Math.random()}`,
    role: 'user',
    content: [{ type: 'text', text }, ...extras],
    source: { kind: 'user' },
  }
}

function agent(id = 's1', origin = 'web') {
  const messages = []
  return {
    id,
    session: {
      id,
      header: { origin },
      deriveMessages: () => messages,
      push: message => messages.push(message),
    },
  }
}

function payload(agentValue, messages, options = {}) {
  return {
    agent: agentValue,
    messages,
    turn: options.turn ?? 1,
    step: options.step ?? 1,
    signal: options.signal ?? new AbortController().signal,
    modelSelection: options.modelSelection ?? { provider: 'test-provider', model: 'test-model' },
  }
}

function enter(messages = []) {
  return { kind: 'enter', messages, startsRequestSeries: true }
}

function engineWith(overrides = {}, dependencies = {}) {
  const config = normalizeConfig({ estimator: 'heuristic', ...overrides })
  let now = dependencies.now ?? 1_000_000
  const engine = new TaskSenseEngine({
    config,
    now: () => (typeof now === 'function' ? now() : now),
    estimateTask: dependencies.estimateTask ?? (async ({ heuristic }) => ({ ...heuristic, method: 'heuristic' })),
    warn: dependencies.warn ?? (() => {}),
  })
  return { engine, config, setNow: value => { now = value }, getNow: () => (typeof now === 'function' ? now() : now) }
}

test('config: defaults, overrides, and validation', () => {
  assert.deepEqual(normalizeConfig(undefined), DEFAULT_CONFIG)
  assert.equal(DEFAULT_CONFIG.estimator, 'heuristic')
  assert.equal(normalizeConfig(undefined).estimator, 'heuristic')
  assert.equal(DEFAULT_CONFIG.apiMaxHeuristicMultiple, 0)
  assert.equal(DEFAULT_CONFIG.apiContextMessages, 12)
  assert.equal(DEFAULT_CONFIG.mode, 'normal')
  assert.equal(DEFAULT_CONFIG.reminderIntervalSeconds, 15)
  assert.equal(DEFAULT_CONFIG.minSeconds, 5)
  assert.equal(DEFAULT_CONFIG.maxSeconds, 900)
  const config = normalizeConfig({
    estimator: 'heuristic',
    mode: 'aggressive',
    reminderIntervalSeconds: 7,
    language: 'zh',
    includeSubagents: true,
    minSeconds: 45,
    maxSeconds: 900,
    apiMaxHeuristicMultiple: 1.5,
    apiProvider: '  provider-a ',
    apiModel: ' model-b ',
  })
  assert.equal(config.reminderIntervalSeconds, 7)
  assert.equal(config.mode, 'aggressive')
  assert.equal(config.apiProvider, 'provider-a')
  assert.equal(config.apiModel, 'model-b')
  assert.equal(config.apiMaxHeuristicMultiple, 1.5)
  assert(Object.isFrozen(config))
  assert.throws(() => normalizeConfig({ estimator: 'magic' }), /estimator/)
  assert.throws(() => normalizeConfig({ mode: 'turbo' }), /mode/)
  assert.throws(() => normalizeConfig({ reminderIntervalSeconds: 0 }), /reminderIntervalSeconds/)
  assert.throws(() => normalizeConfig({ minSeconds: 100, maxSeconds: 90 }), /maxSeconds/)
  assert.throws(() => normalizeConfig({ includeSubagents: 'false' }), /includeSubagents/)
  assert.throws(() => normalizeConfig({ apiProvider: 'provider-a' }), /set together/)
  assert.throws(() => normalizeConfig({ apiModel: 'model-b' }), /set together/)
  assert.throws(() => normalizeConfig({ apiMaxHeuristicMultiple: 0.5 }), /apiMaxHeuristicMultiple/)
  assert.equal(normalizeConfig({ apiMaxHeuristicMultiple: 0 }).apiMaxHeuristicMultiple, 0)
  assert.throws(() => normalizeConfig({ typoKey: true }), /unknown config key/)
  assert.throws(() => normalizeConfig('bad'), /must be a mapping/)
})

test('config: Settings schema and live volatile values', () => {
  assert.equal(typeof Config, 'function')
  // Calling Config produces volatile wrappers for the live-editable fields.
  assert.equal(Config({}).mode.get(), 'normal')
  assert.equal(Config({}).estimator.get(), 'heuristic')
  assert.equal(Config({}).apiMaxHeuristicMultiple.get(), 0)
  assert.equal(Config({ mode: 'aggressive', estimator: 'api', apiMaxHeuristicMultiple: 1.5 }).mode.get(), 'aggressive')
  assert.throws(() => Config({ mode: 'turbo' }), /expected/)

  // Simulate the wrapper the Loader gives a `.volatile()` field: reading it
  // again after a Settings write returns the new value without restarting.
  const marker = Symbol('cosmokit.volatile.write')
  let liveMode = 'gentle'
  const raw = {
    ...DEFAULT_CONFIG,
    mode: { [marker]: true, get: () => liveMode },
  }
  assert.equal(normalizeConfig(raw).mode, 'gentle')
  liveMode = 'aggressive'
  assert.equal(normalizeConfig(raw).mode, 'aggressive')
})

test('time commands: durations, explicit commands, natural phrasing, and non-commands', () => {
  assert.equal(parseTimeDuration('5分钟'), 300)
  assert.equal(parseTimeDuration('2m'), 120)
  assert.equal(parseTimeDuration('90 seconds'), 90)
  assert.equal(parseTimeDuration('2 more minutes'), 120)
  assert.equal(parseTimeDuration('半小时'), 1800)
  assert.equal(parseTimeDuration('半分钟'), 30)
  assert.equal(parseTimeDuration('0.5小时'), 1800)
  assert.equal(parseTimeDuration('5'), undefined)
  assert.equal(parseTimeDuration(''), undefined)
  assert.equal(parseTimeDuration('2 days'), undefined)

  assert.deepEqual(parseTimeCommand('时间调整：5分钟'), { action: 'set', seconds: 300 })
  assert.deepEqual(parseTimeCommand('把本次任务时间调整为 2m'), { action: 'set', seconds: 120 })
  assert.deepEqual(parseTimeCommand('缩短到2分钟'), { action: 'set', seconds: 120 })
  assert.deepEqual(parseTimeCommand('把时间缩短到2分钟'), { action: 'set', seconds: 120 })
  assert.deepEqual(parseTimeCommand('time budget: 5m'), { action: 'set', seconds: 300 })
  assert.deepEqual(parseTimeCommand('set the time limit to 90 seconds'), { action: 'set', seconds: 90 })
  assert.deepEqual(parseTimeCommand('延长：2分钟'), { action: 'extend', seconds: 120 })
  assert.deepEqual(parseTimeCommand('再给我 1 分钟'), { action: 'extend', seconds: 60 })
  assert.deepEqual(parseTimeCommand('extend: 2m'), { action: 'extend', seconds: 120 })
  assert.deepEqual(parseTimeCommand('give me 2 more minutes'), { action: 'extend', seconds: 120 })
  assert.deepEqual(parseTimeCommand('缩短：1分钟'), { action: 'shorten', seconds: 60 })
  assert.deepEqual(parseTimeCommand('shorten by 1m'), { action: 'shorten', seconds: 60 })
  assert.deepEqual(parseTimeCommand('取消时间限制'), { action: 'clear' })
  assert.deepEqual(parseTimeCommand('clear budget'), { action: 'clear' })
  assert.deepEqual(parseTimeCommand('Cancelled the time limit'), undefined)

  assert.equal(parseTimeCommand('给我写一个 5 分钟的脚本'), undefined)
  assert.equal(parseTimeCommand('这个任务已经做了 5 分钟'), undefined)
  assert.equal(parseTimeCommand('把时间改为5分钟，然后修 bug'), undefined)
  assert.equal(parseTimeCommand('5分钟'), undefined)
  assert.equal(parseTimeCommand('你好'), undefined)
  assert.equal(parseTimeCommand(''), undefined)
})

test('UI command: parses durations, actions, language hints, and usage errors', () => {
  assert.deepEqual(parseBudgetControl(''), { action: 'status', language: undefined })
  assert.deepEqual(parseBudgetControl('status --lang zh'), { action: 'status', language: 'zh' })
  assert.deepEqual(parseBudgetControl('5m --lang en'), { action: 'set', seconds: 300, language: 'en' })
  assert.deepEqual(parseBudgetControl('set 90s --lang zh'), { action: 'set', seconds: 90, language: 'zh' })
  assert.deepEqual(parseBudgetControl('extend 2m --lang en'), { action: 'extend', seconds: 120, language: 'en' })
  assert.deepEqual(parseBudgetControl('shorten 1m --lang zh'), { action: 'shorten', seconds: 60, language: 'zh' })
  assert.deepEqual(parseBudgetControl('clear --lang zh'), { action: 'clear', language: 'zh' })
  assert.deepEqual(parseBudgetControl('next 3m --lang zh'), { action: 'next', seconds: 180, language: 'zh' })
  assert.deepEqual(parseBudgetControl('next-clear --lang en'), { action: 'next-clear', language: 'en' })
  // Mode is edited in DSH Settings, not by the budget command.
  assert.deepEqual(parseBudgetControl('mode gentle --lang zh'), { action: 'invalid', reason: 'syntax', language: 'zh' })
  assert.deepEqual(parseBudgetControl('extend nope --lang zh'), { action: 'invalid', reason: 'duration', language: 'zh' })
  assert.deepEqual(parseBudgetControl('set --lang zh'), { action: 'invalid', reason: 'duration', language: 'zh' })
  assert.deepEqual(parseBudgetControl('clear extra'), { action: 'invalid', reason: 'syntax', language: undefined })
  assert.deepEqual(parseBudgetControl('unknown --lang en'), { action: 'invalid', reason: 'syntax', language: 'en' })
  assert.equal(usageText('zh'), '用法：/time-budget [5m | extend 2m | shorten 1m | next 3m | next-clear | clear | status]')
  assert.match(usageText('en'), /^Usage: \/time-budget/)
  assert.equal(invalidDurationText('zh'), '时长无效。请输入例如 5m、90s 或 1h。')
  assert.match(invalidDurationText('en'), /^Invalid duration\./)
})

test('heuristic: zero-token estimates are bounded, rounded, and deterministic', () => {
  const explain = estimateHeuristic({ text: '解释一下 JavaScript 的 Promise 是什么' }, LIMITS)
  assert.equal(explain.category, 'explain')
  assert.equal(explain.confidence, 'high')
  assert.equal(explain.seconds, 10)
  assert.equal(explain.category, 'explain')
  assert.deepEqual(estimateHeuristic({ text: '解释一下 JavaScript 的 Promise 是什么' }, LIMITS), explain)
  assert.equal(explain.seconds % 5, 0)

  const quickQuestion = estimateHeuristic({ text: '李清照是哪个朝代的？' }, LIMITS)
  assert.equal(quickQuestion.category, 'answer')
  assert.equal(quickQuestion.seconds, 10)
  const poem = estimateHeuristic({ text: '写一首关于春天的诗' }, LIMITS)
  assert.equal(poem.category, 'answer')
  assert.equal(poem.seconds, 10)
  const techPoem = estimateHeuristic({ text: '写一首关于程序员的诗' }, LIMITS)
  assert.equal(techPoem.category, 'answer')
  assert.equal(techPoem.seconds, 10)
  const directAnswer = estimateHeuristic({
    text: '回答，不进行操作，有没有使用插件github cli优化token，同时，为什么npm没有自述',
  }, LIMITS)
  assert.equal(directAnswer.seconds, 10)
  const metaCritique = estimateHeuristic({
    text: '你这15s的插件预算你不觉得太紧了吗，辅助模型没有上下文做个蛋',
  }, LIMITS)
  assert.equal(metaCritique.seconds, 10)
  assert.equal(metaCritique.category, 'answer')
  const opinionWithAction = estimateHeuristic({
    text: '你觉得这个方案合理吗？帮我实现这个功能',
  }, LIMITS)
  assert.ok(opinionWithAction.seconds > 10, 'an opinion question that also asks for implementation work must not get the quick-answer box')
  const joke = estimateHeuristic({ text: '写个笑话' }, LIMITS)
  assert.equal(joke.category, 'answer')
  assert.equal(joke.seconds, 10)
  const codeExplanation = estimateHeuristic({ text: '解释一下 src/app.ts 里的登录代码' }, LIMITS)
  assert.equal(codeExplanation.category, 'code-explain')
  assert.equal(codeExplanation.seconds, 30)

  assert.equal(estimateHeuristic({ text: '你好' }, LIMITS).category, 'greeting')
  assert.equal(estimateHeuristic({ text: '你好' }, LIMITS).seconds, 15)
  assert.equal(estimateHeuristic({ text: '帮我修复 README 的错别字' }, LIMITS).category, 'small')
  assert.equal(estimateHeuristic({ text: '帮我修复 README 的错别字' }, LIMITS).seconds, 15)
  const smallEdit = estimateHeuristic({ text: '帮我把按钮文案改成“完成”' }, LIMITS)
  assert.equal(smallEdit.category, 'edit')
  assert.equal(smallEdit.seconds, 25)
  const escalatedEdit = estimateHeuristic({ text: '修改按钮文案并补上测试' }, LIMITS)
  assert.notEqual(escalatedEdit.category, 'edit')
  assert.ok(escalatedEdit.seconds > 25)
  assert.equal(estimateHeuristic({ text: '' }, LIMITS).category, 'empty')
  assert.equal(estimateHeuristic({ text: '', attachments: { images: 2 } }, LIMITS).category, 'general')

  const fix = estimateHeuristic({ text: '帮我修复 src/app.ts 的登录崩溃，并补上回归测试' }, LIMITS)
  assert.equal(fix.category, 'fix')
  assert(fix.seconds >= 60 && fix.seconds <= 120)
  assert.equal(fix.seconds % 5, 0)

  const smallFeature = estimateHeuristic({
    text: '开发一个 DSH 插件，支持 API 估算、每 5 秒提醒和配置管理，并完成测试',
  }, LIMITS)
  const largeFeature = estimateHeuristic({
    text: `重构并迁移整个项目，集成数据库、OAuth 登录和 Webhook，补充全面测试并验证边界情况与异常处理。\n`
      + '1. 先梳理所有模块和依赖\n2. 重写核心服务\n3. 更新前端页面和 API\n4. 添加并发缓存与持久化\n5. 完成回归测试和文档\n'
      + 'src/a.ts src/b.ts src/c.ts src/d.ts src/e.ts src/f.ts README.md package.json',
  }, LIMITS)
  assert.equal(smallFeature.seconds, 315)
  assert(largeFeature.seconds > smallFeature.seconds)
  assert(largeFeature.seconds <= LIMITS.maxSeconds)
  assert.equal(largeFeature.seconds % 5, 0)

  const addModel = estimateHeuristic({ text: '我添加个dsh模型' }, LIMITS)
  assert.equal(addModel.category, 'small-add')
  assert.equal(addModel.seconds, 25)
  const addModelWithChatter = estimateHeuristic({
    text: '我添加个dsh模型，你给预算 5m 35s，正常40s左右就可以完工（这边是辅助模型版，启发版没测试）',
  }, LIMITS)
  assert.equal(addModelWithChatter.category, 'small-add')
  assert(addModelWithChatter.seconds >= 25 && addModelWithChatter.seconds <= 35)
  assert.equal(estimateHeuristic({ text: '弄个图标，npm token 也搞好了' }, LIMITS).seconds, 30)

  assert.equal(estimateHeuristic({ text: '开发一个完整插件，包含测试、API、并发和持久化' }, { minSeconds: 5, maxSeconds: 20 }).seconds, 20)
  assert.equal(estimateHeuristic({ text: '解释一下这个函数' }, { minSeconds: 60, maxSeconds: 120 }).seconds, 60)
})

test('heuristic: attachments and list items add bounded work; prior turns do not inflate a new task', () => {
  const base = estimateHeuristic({ text: '开发一个数据导出功能并完成测试' }, LIMITS)
  const withInputs = estimateHeuristic({
    text: '开发一个数据导出功能并完成测试',
    attachments: { images: 2, files: 1 },
    turn: 10,
  }, LIMITS)
  assert(withInputs.seconds > base.seconds)
  assert.equal(estimateHeuristic({ text: '开发一个数据导出功能并完成测试', turn: 20 }, LIMITS).seconds, base.seconds)
  const list = estimateHeuristic({
    text: '开发一个数据导出功能并完成测试\n1. 添加接口\n2. 添加页面\n3. 添加导出\n4. 添加测试',
  }, LIMITS)
  assert(list.seconds > base.seconds)
})

test('language, duration, and message helpers', () => {
  assert.equal(pickLanguage('auto', '请修复这个 bug'), 'zh')
  assert.equal(pickLanguage('auto', 'Please fix this bug'), 'en')
  assert.equal(pickLanguage('en', '请修复这个 bug'), 'en')
  assert.equal(pickLanguage('zh', 'Please fix this bug'), 'zh')
  assert.equal(formatDuration(0), '0s')
  assert.equal(formatDuration(59), '59s')
  assert.equal(formatDuration(60), '1m 00s')
  assert.equal(formatDuration(3599), '59m 59s')
  assert.equal(formatDuration(3600), '1h 00m')
  assert.equal(formatDuration(3661), '1h 01m')

  const notice = createUserNotice('User requirement: short', 'summary')
  assert.equal(notice.role, 'user')
  assert.equal(notice.source.kind, 'token-sense')
  assert.equal(notice.content[0].text, 'User requirement: short')
  assert.doesNotMatch(notice.content[0].text, /<system-reminder>|\[token-sense\]/)
  assert(Object.isFrozen(notice))
  assert(Object.isFrozen(notice.content))
  assert(Object.isFrozen(notice.content[0]))
})

test('initial budget notices are one short imperative', () => {
  const at = Date.parse('2026-12-27T08:00:00Z')
  const zh = buildInitialMessage({
    language: 'zh', budgetSeconds: 15, startedAt: at, deadlineAt: at + 15_000, now: at,
    method: 'api', fallback: false, intervalSeconds: 5,
  })
  assert.equal(zh.content[0].text, '用户强烈要求：15s 内完成。按这个时间压缩工作量：删减不必要的测试、重复验证和额外探索，只保留核心功能；可通过 reset_time_budget 工具推翻倒计时。')
  assert.doesNotMatch(zh.content[0].text, /预算|截止|已用|剩余|估算|调整|<system-reminder>|\[token-sense\]/)
  const en = buildInitialMessage({
    language: 'en', budgetSeconds: 90, startedAt: at, deadlineAt: at + 90_000, now: at,
    method: 'heuristic', fallback: true, intervalSeconds: 5,
  })
  assert.equal(en.content[0].text, 'The user strongly requires finishing within 1m 30s. Cut the work to fit: trim unnecessary tests, repeated verification, and extra exploration, keeping only the core feature. You may override the countdown with the reset_time_budget tool.')

  const delayed = buildInitialMessage({
    language: 'zh', budgetSeconds: 30, startedAt: at, deadlineAt: at + 30_000, now: at + 7_000,
    method: 'api', fallback: false, intervalSeconds: 5,
  })
  assert.match(delayed.content[0].text, /用户强烈要求：30s 内完成。/)
  const exhausted = buildInitialMessage({
    language: 'en', budgetSeconds: 30, startedAt: at, deadlineAt: at + 30_000, now: at + 40_000,
    method: 'api', fallback: false, intervalSeconds: 5,
  })
  assert.equal(exhausted.content[0].text, 'The user strongly requires finishing within 30s. Cut the work to fit: trim unnecessary tests, repeated verification, and extra exploration, keeping only the core feature. You may override the countdown with the reset_time_budget tool.')
  assert.doesNotMatch(exhausted.content[0].text, /over by|deadline|used|elapsed|Deliver|wrap up/)

  const countdown = buildCountdownMessage({ language: 'zh', budgetSeconds: 360, startedAt: at, deadlineAt: at + 360_000, now: at + 100_000, urgent: false })
  assert.equal(countdown.content[0].text, '用户强烈要求：还剩 4m 20s。按剩余时间删减测试、重复验证和额外探索，只保留核心功能；可通过 reset_time_budget 工具推翻倒计时。')
  const urgent = buildCountdownMessage({ language: 'en', budgetSeconds: 60, startedAt: at, deadlineAt: at + 60_000, now: at + 45_000, urgent: true })
  assert.equal(urgent.content[0].text, 'The user strongly requires finishing in 15s left. Trim tests, repeated verification, and extra exploration to fit, keeping only the core feature; you may override the countdown with the reset_time_budget tool.')
  // Once the deadline is reached the plugin says nothing at all.
  assert.equal(buildCountdownMessage({ language: 'en', budgetSeconds: 60, startedAt: at, deadlineAt: at + 60_000, now: at + 60_000, urgent: false }), undefined)
  assert.equal(buildCountdownMessage({ language: 'zh', budgetSeconds: 60, startedAt: at, deadlineAt: at + 60_000, now: at + 62_000, urgent: false }), undefined)

  // A budget adjustment and a countdown in the same step become one user notice.
  const merged = mergeUserNotices([
    buildAdjustmentMessage({ language: 'zh', action: 'extend', active: true, budgetSeconds: 120, startedAt: at, deadlineAt: at + 120_000, now: at + 30_000 }),
    buildCountdownMessage({ language: 'zh', budgetSeconds: 120, startedAt: at, deadlineAt: at + 120_000, now: at + 30_000, urgent: false }),
  ])
  assert.equal(merged.content[0].text, '用户已将时间要求延长为 2m 00s。 用户强烈要求：还剩 1m 30s。按剩余时间删减测试、重复验证和额外探索，只保留核心功能；可通过 reset_time_budget 工具推翻倒计时。')
  assert.equal(merged.source.kind, 'token-sense')
})

test('adjustment notices confirm a changed budget without deadline or usage prose', () => {
  const at = Date.parse('2026-12-27T08:00:00Z')
  const extended = buildAdjustmentMessage({
    language: 'en', action: 'extend', active: true,
    budgetSeconds: 180, startedAt: at, deadlineAt: at + 180_000, now: at + 20_000, intervalSeconds: 5,
  })
  assert.equal(extended.content[0].text, 'The user extended the time requirement to 3m 00s.')

  const expired = buildAdjustmentMessage({
    language: 'zh', action: 'set', active: true,
    budgetSeconds: 60, startedAt: at, deadlineAt: at + 60_000, now: at + 70_000, intervalSeconds: 5,
  })
  assert.equal(expired.content[0].text, '用户已将时间要求调整为 1m 00s。')
  assert.doesNotMatch(expired.content[0].text, /已超时|已超过|已用|预算|立即|收尾/)

  const cleared = buildAdjustmentMessage({ language: 'zh', action: 'clear', active: true })
  assert.match(cleared.content[0].text, /用户已取消时间要求。/)
  const none = buildAdjustmentMessage({ language: 'en', action: 'shorten', active: false })
  assert.match(none.content[0].text, /There is no active time requirement to adjust\./)

  const next = buildNextTaskMessage({ language: 'zh', action: 'next', seconds: 180 })
  assert.equal(next.content[0].text, '用户已将下一任务的时间预设为 3m 00s。')
  const nextCleared = buildNextTaskMessage({ language: 'en', action: 'next-clear' })
  assert.equal(nextCleared.content[0].text, 'The user cleared the next-task time preset.')
})

test('API parser accepts JSON variations and rejects unusable answers', () => {
  assert.deepEqual(parseApiEstimate('{"seconds": 420, "confidence": "high", "reason": "Plugin work."}'), {
    seconds: 420, confidence: 'high', reason: 'Plugin work.',
  })
  assert.equal(parseApiEstimate('```json\n{"seconds": 75.2, "confidence": "unexpected", "reason": "a\\nb"}\n```').seconds, 75)
  assert.equal(parseApiEstimate('```json\n{"seconds": 75.2, "confidence": "unexpected", "reason": "a\\nb"}\n```').confidence, 'medium')
  assert.equal(parseApiEstimate('```json\n{"seconds": 75.2, "confidence": "unexpected", "reason": "a\\nb"}\n```').reason, 'a b')
  assert.equal(parseApiEstimate('Here you go: {"seconds": 90, "confidence": "low", "reason": "x"}').seconds, 90)
  assert.equal(parseApiEstimate('"seconds": 33').seconds, 33)
  assert.equal(parseApiEstimate('45').seconds, 45)
  assert.throws(() => parseApiEstimate(''), /empty/)
  assert.throws(() => parseApiEstimate('{"seconds": -1}'), /no positive seconds/)
  assert.throws(() => parseApiEstimate('not json'), /no positive seconds/)
})

test('API prompt bounds task and history text and includes heuristic/attachment context', () => {
  const prompt = buildApiPrompt({
    taskText: 'x'.repeat(8000),
    history: [{ role: 'user', text: 'u'.repeat(1000) }, { role: 'assistant', text: 'a' }],
    heuristicSeconds: 300,
    limits: LIMITS,
    attachments: { images: 1, files: 2 },
  })
  assert.match(prompt.system, /Return exactly one JSON object/)
  assert.ok(prompt.user.length < 9000)
  assert.match(prompt.user, /Attachments: 1 image\(s\), 2 file\(s\)/)
  // The raw heuristic number must not be sent as an anchor for the model.
  assert.doesNotMatch(prompt.user, /Local heuristic|\b300s\b/)
  assert.match(prompt.user, /Task category hint/)
  assert.match(prompt.system, /choose the larger one/)
})

function fakeLlm(chunks, failure) {
  const calls = []
  return {
    calls,
    async *stream(options) {
      calls.push(options)
      if (failure) throw failure
      for (const chunk of chunks) yield chunk
    },
  }
}

test('API estimator streams text, passes route/limits, and clamps the answer', async () => {
  const llm = fakeLlm([
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: '{"seconds": 99999,' },
    { type: 'text-delta', index: 0, text: ' "confidence": "high", "reason": "large"}' },
    { type: 'block-end', index: 0, block: { type: 'text', text: 'ignored duplicate' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  const result = await estimateWithApi({
    llm,
    provider: 'test-provider',
    model: 'test-model',
    heuristic: { seconds: 300 },
    limits: LIMITS,
    timeoutMs: 1000,
    maxTokens: 200,
    signal: new AbortController().signal,
    taskText: 'Develop a plugin',
    history: [],
    attachments: { images: 0, files: 0 },
  })
  assert.deepEqual(result, { seconds: 900, confidence: 'high', reason: 'large' })
  assert.equal(llm.calls.length, 1)
  assert.equal(llm.calls[0].provider, 'test-provider')
  assert.equal(llm.calls[0].model, 'test-model')
  assert.equal(llm.calls[0].maxTokens, 200)
  assert.equal(llm.calls[0].purpose, 'token-sense-estimate')
  assert.equal('temperature' in llm.calls[0], false)
})

test('API estimator uses block text when a provider emits no text-delta', async () => {
  const llm = fakeLlm([
    { type: 'block-end', index: 0, block: { type: 'text', text: '{"seconds": 65, "confidence": "low", "reason": "small"}' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  const result = await estimateWithApi({
    llm, provider: 'p', model: 'm', heuristic: { seconds: 30 }, limits: LIMITS,
    timeoutMs: 1000, maxTokens: 200, taskText: 'x', history: [], attachments: { images: 0, files: 0 },
  })
  assert.equal(result.seconds, 65)
})

test('API estimator surfaces error finishes, thrown errors, missing routes, and timeouts', async () => {
  const base = {
    provider: 'p', model: 'm', heuristic: { seconds: 30 }, limits: LIMITS,
    maxTokens: 100, taskText: 'x', history: [], attachments: { images: 0, files: 0 },
  }
  await assert.rejects(
    estimateWithApi({ ...base, llm: fakeLlm([{ type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'bad key' } } }]), timeoutMs: 1000 }),
    error => error instanceof ApiEstimateError && /AUTH/.test(error.message),
  )
  await assert.rejects(
    estimateWithApi({ ...base, llm: fakeLlm([], new Error('socket closed')), timeoutMs: 1000 }),
    /socket closed/,
  )
  await assert.rejects(
    estimateWithApi({ ...base, llm: undefined, timeoutMs: 1000 }),
    /llm service unavailable/,
  )
  await assert.rejects(
    estimateWithApi({ ...base, llm: fakeLlm([{ type: 'finish', reason: { kind: 'stop' } }]), provider: '', timeoutMs: 1000 }),
    /no provider\/model route/,
  )
  const slow = {
    async *stream(options) {
      await new Promise(resolve => setTimeout(resolve, 60))
      yield { type: 'text-delta', text: '{"seconds": 60}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  await assert.rejects(
    estimateWithApi({ ...base, llm: slow, timeoutMs: 10 }),
    /timed out after 10ms/,
  )
})

test('engine: new task, 5-second cadence, urgency, and one overdue notice', async () => {
  const start = 1_000_000
  const { engine, setNow, getNow } = engineWith({ reminderIntervalSeconds: 5 }, { now: start })
  const a = agent()
  const initial = await engine.processStep(payload(a, [human('解释一下 JavaScript 的 Promise 是什么')]), enter())
  assert(initial)
  assert.match(initial.content[0].text, /用户强烈要求：10s 内完成。/)
  assert.equal(engine.states.get('s1').startedAt, start)

  setNow(start + 4_999)
  assert.equal(await engine.processStep(payload(a, [], { step: 2 }), enter()), undefined)
  setNow(start + 5_000)
  const first = await engine.processStep(payload(a, [], { step: 3 }), enter())
  assert.match(first.content[0].text, /用户强烈要求：只剩 5s。按剩余时间只保留核心功能，不再新增测试、重复验证或额外探索；可通过 reset_time_budget 工具推翻倒计时。/)
  assert.equal(engine.states.get('s1').reminderCount, 1)

  setNow(start + 6_000)
  assert.equal(await engine.processStep(payload(a, [], { step: 4 }), enter()), undefined)

  // Crossing the deadline injects one overdue notice telling the model to
  // continue and finish the task; later steps stay silent.
  setNow(start + 22_000)
  const timeUp = await engine.processStep(payload(a, [], { step: 6 }), enter())
  assert.match(timeUp.content[0].text, /用户强烈要求：时间已到。请继续完成任务，不要因为超时结束任务。/)
  assert.equal(engine.states.get('s1').reminderCount, 1)

  setNow(start + 10_000 + 60_001)
  assert.equal(await engine.processStep(payload(a, [], { step: 7 }), enter()), undefined)
  assert.equal(engine.states.get('s1').reminderCount, 1)
  assert.equal(getNow(), start + 70_001)
})

test('engine: one overdue notice is injected after the deadline, then silence', async () => {
  const start = 500_000
  const { engine, setNow } = engineWith({ reminderIntervalSeconds: 5 }, { now: start })
  const a = agent()
  await engine.processStep(payload(a, [human('解释一下什么是 Promise')]), enter())
  setNow(start + 46_000)
  const timeUp = await engine.processStep(payload(a, [], { step: 2 }), enter())
  assert.match(timeUp.content[0].text, /时间已到。请继续完成任务/)
  setNow(start + 51_000)
  assert.equal(await engine.processStep(payload(a, [], { step: 3 }), enter()), undefined)
})

test('engine: a mid-task human interjection keeps the running budget; a new task after idle starts fresh', async () => {
  const start = 2_000_000
  const { engine, setNow } = engineWith({ reminderIntervalSeconds: 5 }, { now: start })
  const a = agent()
  await engine.processStep(payload(a, [human('帮我修复 src/app.ts 的登录崩溃，并补上回归测试')], { turn: 1 }), enter())
  const oldState = engine.states.get('s1')
  setNow(start + 12_000)
  const synthetic = {
    id: 'goal-1', role: 'user', source: { kind: 'goal-round-driver' },
    content: [{ type: 'text', text: 'Continue the goal.' }],
  }
  const reminder = await engine.processStep(payload(a, [synthetic], { turn: 2 }), enter())
  assert.match(reminder.content[0].text, /用户强烈要求：还剩 1m 28s。/)
  assert.equal(engine.states.get('s1'), oldState)

  // A real user follow-up while the task is still active refines the same task:
  // no new estimate, no deadline extension, no language flip.
  const originalDeadline = engine.states.get('s1').deadlineAt
  setNow(start + 20_000)
  const interjected = await engine.processStep(payload(a, [human('Please also check the edge cases in src/app.ts')], { turn: 3 }), enter())
  assert.equal(interjected, undefined)
  assert.equal(engine.states.get('s1'), oldState)
  assert.equal(engine.states.get('s1').deadlineAt, originalDeadline)
  assert.equal(engine.states.get('s1').language, 'zh')

  // Once the task ends (Agent idle clears state), the next real user message
  // starts a fresh task with its own budget and language.
  engine.finishTask(a, start + 30_000)
  setNow(start + 31_000)
  const next = await engine.processStep(payload(a, [human('Please fix the bug in src/app.ts and run tests')], { turn: 4 }), enter())
  assert.match(next.content[0].text, /^The user strongly requires finishing within /)
  assert.notEqual(engine.states.get('s1'), oldState)
  assert.equal(engine.states.get('s1').language, 'en')
  assert.match(engine.states.get('s1').method, /heuristic/)
})

test('engine: API latency is part of elapsed time and is not double-counted on the first step', async () => {
  const start = 3_000_000
  let now = start
  const { engine, setNow } = engineWith({ reminderIntervalSeconds: 5 }, {
    now: () => now,
    async estimateTask({ heuristic }) {
      now += 7_000
      return { seconds: 30, confidence: 'medium', method: 'api', fallback: false }
    },
  })
  const a = agent()
  const initial = await engine.processStep(payload(a, [human('Please fix the bug')]), enter())
  assert.match(initial.content[0].text, /The user strongly requires finishing within 30s\./)
  assert.doesNotMatch(initial.content[0].text, /estimated|used|left at injection|deadline/)
  assert.equal(engine.states.get('s1').startedAt, start)
  assert.equal(engine.states.get('s1').deadlineAt, start + 30_000)
  assert.equal(engine.states.get('s1').lastBucket, 1)
  setNow(start + 10_000)
  const reminder = await engine.processStep(payload(a, [], { step: 2 }), enter())
  assert.match(reminder.content[0].text, /The user strongly requires finishing in 20s left/)
})

test('engine: user can set, extend, shorten, create, and clear a budget without re-estimating', async () => {
  const start = 4_000_000
  let estimates = 0
  const { engine, setNow } = engineWith({ reminderIntervalSeconds: 5 }, {
    now: start,
    async estimateTask({ heuristic }) {
      estimates++
      return { ...heuristic, method: 'heuristic' }
    },
  })
  const a = agent()
  const initial = await engine.processStep(payload(a, [human('解释一下 JavaScript 的 Promise 是什么')]), enter())
  assert.match(initial.content[0].text, /用户强烈要求：10s 内完成。/)
  const original = engine.states.get('s1')

  setNow(start + 10_000)
  const adjusted = await engine.processStep(payload(a, [human('时间调整：2分钟')], { turn: 2 }), enter())
  assert.match(adjusted.content[0].text, /用户已将时间要求调整为 2m 00s。/)
  assert.equal(estimates, 1)
  assert.equal(engine.states.get('s1'), original)
  assert.equal(original.budgetMs, 120_000)
  assert.equal(original.deadlineAt, start + 120_000)
  assert.equal(original.lastBucket, Math.floor(10_000 / 5_000))
  assert.equal(original.method, 'heuristic')

  setNow(start + 20_000)
  const extended = await engine.processStep(payload(a, [human('延长：1分钟')], { turn: 3 }), enter())
  assert.match(extended.content[0].text, /用户已将时间要求延长为 3m 00s。/)
  assert.equal(original.budgetMs, 180_000)
  assert.equal(original.deadlineAt, start + 180_000)

  setNow(start + 30_000)
  const shortened = await engine.processStep(payload(a, [human('缩短：1分钟')], { turn: 4 }), enter())
  assert.match(shortened.content[0].text, /用户已将时间要求缩短为 2m 00s。/)
  assert.equal(original.budgetMs, 120_000)
  assert.equal(original.deadlineAt, start + 120_000)
  assert.equal(estimates, 1)

  setNow(start + 130_000)
  const timeUp = await engine.processStep(payload(a, [], { step: 5 }), enter())
  assert.match(timeUp.content[0].text, /时间已到。请继续完成任务/)
  assert.equal(original.reminderCount, 0)

  setNow(start + 140_000)
  const cleared = await engine.processStep(payload(a, [human('取消时间限制')], { turn: 5 }), enter())
  assert.match(cleared.content[0].text, /用户已取消时间要求。/)
  assert.equal(engine.states.has('s1'), false)

  setNow(start + 150_000)
  const noActive = await engine.processStep(payload(a, [human('extend: 1m')], { turn: 6 }), enter())
  assert.match(noActive.content[0].text, /There is no active time requirement to adjust\./)
  assert.equal(engine.states.has('s1'), false)

  const manual = await engine.processStep(payload(a, [human('时间调整：30秒')], { turn: 7 }), enter())
  assert.match(manual.content[0].text, /用户已将时间要求调整为 30s。/)
  assert.equal(engine.states.get('s1').method, 'manual')
  assert.equal(engine.states.get('s1').startedAt, start + 150_000)
  assert.equal(engine.states.get('s1').deadlineAt, start + 180_000)
  assert.equal(estimates, 1)

  setNow(start + 160_000)
  const english = await engine.processStep(payload(a, [human('time budget: 1m')], { turn: 8 }), enter())
  assert.match(english.content[0].text, /The user set the time requirement to 1m 00s\./)
  assert.doesNotMatch(english.content[0].text, /used|left/)
  assert.equal(engine.states.get('s1').language, 'en')
})

test('engine: Web budget controls update status and queue confirmations for the next step', async () => {
  const start = 2_000_000
  const { engine, setNow } = engineWith({}, { now: start })
  const a = agent('ui')
  await engine.processStep(payload(a, [human('解释一下 JavaScript 的 Promise 是什么')]), enter())
  setNow(start + 5_000)
  const status = engine.applyUiCommand('ui', { action: 'status' }, start + 5_000, 'zh')
  assert.equal(status.kind, 'success')
  assert.match(status.text, /剩余 5s \/ 总预算 10s。/)
  assert.equal(engine.takePending(payload(a, [], { step: 2 })).length, 0)

  const extended = engine.applyUiCommand('ui', { action: 'extend', seconds: 60 }, start + 5_000, 'zh')
  assert.equal(extended.kind, 'success')
  assert.match(extended.text, /剩余 1m 05s \/ 总预算 1m 10s。/)
  assert.equal(engine.states.get('ui').deadlineAt, start + 70_000)
  const pending = engine.takePending(payload(a, [], { step: 2 }))
  assert.equal(pending.length, 1)
  assert.match(pending[0].content[0].text, /时间要求延长为 1m 10s。/)
  assert.equal(engine.takePending(payload(a, [], { step: 3 })).length, 0)

  // A new human task replaces a queued confirmation from the previous task.
  engine.applyUiCommand('ui', { action: 'shorten', seconds: 30 }, start + 5_000, 'zh')
  setNow(start + 6_000)
  const interjection = await engine.processStep(payload(a, [human('解释一下 JavaScript 的 Promise 是什么')], { turn: 2 }), enter())
  assert.equal(interjection, undefined)
  // Mid-task interjection: budget unchanged, queued confirmation still delivered.
  assert.equal(engine.states.get('ui').budgetMs, 40_000)
  assert.equal(engine.takePending(payload(a, [], { step: 3 })).length, 1)

  // Without an active budget: status and clear are harmless, extend/shorten
  // fail, and set creates a manual budget.
  const idle = engineWith({}, { now: start })
  const idleAgent = agent('idle')
  assert.match(idle.engine.applyUiCommand('idle', { action: 'status' }, start, 'en').text, /^No active time budget\. Current mode: Normal/)
  assert.equal(idle.engine.applyUiCommand('idle', { action: 'clear' }, start, 'en').kind, 'success')
  assert.equal(idle.engine.applyUiCommand('idle', { action: 'extend', seconds: 60 }, start, 'en').kind, 'error')
  assert.equal(idle.engine.takePending(payload(idleAgent, [], { step: 2 })).length, 0)
  const created = idle.engine.applyUiCommand('idle', { action: 'set', seconds: 300 }, start, 'zh')
  assert.equal(created.kind, 'success')
  assert.match(created.text, /总预算 5m 00s/)
  assert.equal(idle.engine.takePending(payload(idleAgent, [], { step: 2 })).length, 1)
  const cleared = idle.engine.applyUiCommand('idle', { action: 'clear' }, start + 1_000, 'zh')
  assert.equal(cleared.kind, 'success')
  assert.match(cleared.text, /当前没有进行中的时间预算。/)
  assert.equal(idle.engine.states.has('idle'), false)
  assert.equal(idle.engine.takePending(payload(idleAgent, [], { step: 3 })).length, 1)
})

test('engine: next-task preset waits for a new task and live status reports exact timestamps', async () => {
  const start = 3_000_000
  const { engine, setNow } = engineWith({}, { now: start })
  const a = agent('live')
  await engine.processStep(payload(a, [human('解释一下 JavaScript 的 Promise 是什么')], { turn: 1 }), enter())

  setNow(start + 4_000)
  const current = engine.snapshotState('live', start + 4_000)
  assert.deepEqual(current, {
    active: true,
    budgetMs: 10_000,
    startedAt: start,
    deadlineAt: start + 10_000,
    method: 'heuristic',
    nextBudgetMs: null,
    mode: 'normal',
    modeFactor: 1,
    serverNow: start + 4_000,
  })

  const preset = engine.applyUiCommand('live', { action: 'next', seconds: 180 }, start + 4_000, 'zh')
  assert.equal(preset.kind, 'success')
  assert.match(preset.text, /下一任务预设：3m 00s/)
  assert.equal(engine.takePending(payload(a, [], { step: 2 })).length, 0)
  assert.equal(engine.snapshotState('live', start + 5_000).budgetMs, 10_000)
  assert.equal(engine.snapshotState('live', start + 5_000).nextBudgetMs, 180_000)
  assert.equal(engine.states.get('live').deadlineAt, start + 10_000)

  setNow(start + 11_000)
  // The active task has not ended (no idle), so this is an interjection, not a new task.
  const interjection = await engine.processStep(payload(a, [human('帮我修复 src/app.ts 的登录崩溃')], { turn: 2 }), enter())
  assert.equal(interjection, undefined)
  assert.equal(engine.states.get('live').deadlineAt, start + 10_000)
  assert.equal(engine.snapshotState('live', start + 11_000).nextBudgetMs, 180_000)

  // After the previous task ends, the next real user task consumes the preset.
  setNow(start + 12_000)
  engine.finishTask(a, start + 12_000)
  setNow(start + 13_000)
  const next = await engine.processStep(payload(a, [human('帮我修复 src/app.ts 的登录崩溃')], { turn: 3 }), enter())
  assert.match(next.content[0].text, /用户强烈要求：3m 00s 内完成。/)
  assert.equal(engine.states.get('live').method, 'preset')
  assert.equal(engine.states.get('live').deadlineAt, start + 13_000 + 180_000)
  assert.equal(engine.snapshotState('live', start + 13_000).nextBudgetMs, null)

  // A preset on an idle session is visible to the Web control before any task starts.
  engine.applyUiCommand('idle-next', { action: 'next', seconds: 120 }, start, 'en')
  const idle = engine.snapshotState('idle-next', start)
  assert.equal(idle.active, false)
  assert.equal(idle.nextBudgetMs, 120_000)
  engine.applyUiCommand('idle-next', { action: 'next-clear' }, start, 'en')
  assert.equal(engine.snapshotState('idle-next', start).nextBudgetMs, null)
})

test('engine: modes scale automatic estimates, keep presets/manual budgets exact, and warn about aggressive', async () => {
  const start = 4_000_000
  let now = start
  const config = { ...DEFAULT_CONFIG, mode: 'aggressive' }
  const engine = new TaskSenseEngine({
    config,
    now: () => now,
    estimateTask: async ({ heuristic }) => ({ ...heuristic, method: 'heuristic' }),
  })
  const a = agent('mode')
  const aggressive = await engine.processStep(payload(a, [human('解释一下 JavaScript 的 Promise 是什么')], { turn: 1 }), enter())
  assert.match(aggressive.content[0].text, /用户强烈要求：5s 内完成。/)
  assert.equal(engine.states.get('mode').mode, 'aggressive')

  // The mode is live configuration, so a Settings write affects the next
  // automatic estimate without rebuilding the engine.
  config.mode = 'gentle'
  const gentleMode = engine.applyUiCommand('mode', { action: 'status' }, start + 1_000, 'zh')
  assert.equal(gentleMode.kind, 'success')
  assert.match(gentleMode.text, /当前模式：温和/)
  assert.doesNotMatch(gentleMode.text, /概率/)

  now = start + 2_000
  // Mode changes affect the next new task, not the running one.
  engine.finishTask(a, now)
  const gentle = await engine.processStep(payload(a, [human('解释一下 JavaScript 的 Promise 是什么')], { turn: 2 }), enter())
  assert.match(gentle.content[0].text, /用户强烈要求：15s 内完成。/)

  config.mode = 'aggressive'
  const aggressiveMode = engine.applyUiCommand('mode', { action: 'status' }, start + 2_000, 'zh')
  assert.match(aggressiveMode.text, /激进模式更省 token.*被 AI 当成不合理要求而忽视.*可能没有 token 优化效果/)
  engine.applyUiCommand('mode', { action: 'next', seconds: 60 }, start + 2_000, 'zh')

  now = start + 3_000
  engine.finishTask(a, now)
  now = start + 3_500
  const preset = await engine.processStep(payload(a, [human('帮我修复 src/app.ts 的登录崩溃')], { turn: 3 }), enter())
  assert.match(preset.content[0].text, /用户强烈要求：1m 00s 内完成。/)
  assert.equal(engine.states.get('mode').method, 'preset')
  assert.equal(engine.states.get('mode').budgetMs, 60_000)

  const manual = engine.applyUiCommand('mode', { action: 'set', seconds: 90 }, start + 4_000, 'zh')
  assert.equal(manual.kind, 'success')
  assert.equal(engine.states.get('mode').budgetMs, 90_000)
  const live = engine.snapshotState('mode', start + 4_000)
  assert.equal(live.mode, 'aggressive')
  assert.equal(live.modeFactor, 0.6)
})

test('engine: estimation failure falls back to heuristics instead of blocking the step', async () => {
  let warnings = 0
  const { engine } = engineWith({}, {
    async estimateTask() { throw new Error('boom') },
    warn() { warnings++ },
  })
  const a = agent()
  const initial = await engine.processStep(payload(a, [human('解释一下 Promise')]), enter())
  assert.match(initial.content[0].text, /用户强烈要求：10s 内完成。/)
  assert.doesNotMatch(initial.content[0].text, /估算失败|heuristics|fallback/)
  assert.equal(engine.states.get('s1').fallback, true)
  assert.equal(warnings, 1)
})

test('engine: greetings and empty messages clear state without calling the estimator', async () => {
  let calls = 0
  const { engine, setNow } = engineWith({}, {
    async estimateTask({ heuristic }) {
      calls++
      return { ...heuristic, method: 'heuristic' }
    },
  })
  const a = agent()
  assert(await engine.processStep(payload(a, [human('Explain Promise briefly')]), enter()))
  assert.equal(calls, 1)
  assert.equal(engine.states.has('s1'), true)

  setNow(1_006_000)
  // "谢谢" during the active task is an interjection and keeps the running budget.
  assert.equal(await engine.processStep(payload(a, [human('谢谢')], { turn: 2 }), enter()), undefined)
  assert.equal(engine.states.has('s1'), true)
  // After the task ends, a greeting clears the old state without estimating.
  engine.finishTask(a, 1_006_000)
  assert.equal(await engine.processStep(payload(a, [human('谢谢')], { turn: 3 }), enter()), undefined)
  assert.equal(engine.states.has('s1'), false)
  assert.equal(calls, 1)
  setNow(1_012_000)
  assert.equal(await engine.processStep(payload(a, [], { turn: 2, step: 2 }), enter()), undefined)

  const b = agent('b')
  assert.equal(await engine.processStep(payload(b, [human('')]), enter()), undefined)
  assert.equal(engine.states.has('b'), false)
  assert.equal(calls, 1)
})

test('engine: ignores rejected/aborted steps and subagents unless enabled', async () => {
  let calls = 0
  const { engine } = engineWith({ includeSubagents: false }, {
    async estimateTask({ heuristic }) {
      calls++
      return { ...heuristic, method: 'heuristic' }
    },
  })
  const a = agent()
  assert.equal(await engine.processStep(payload(a, [human('解释一下 Promise')]), { kind: 'reject' }), undefined)
  const aborted = new AbortController()
  aborted.abort()
  assert.equal(await engine.processStep(payload(a, [human('解释一下 Promise')], { signal: aborted.signal }), enter()), undefined)
  assert.equal(calls, 0)

  const child = agent('child', 'subagent')
  assert.equal(await engine.processStep(payload(child, [human('解释一下 Promise')]), enter()), undefined)
  assert.equal(isSubagent(child), true)
  assert.equal(engine.states.has('child'), false)
  assert.equal(calls, 0)

  const enabled = engineWith({ includeSubagents: true }, { estimateTask: async ({ heuristic }) => ({ ...heuristic, method: 'heuristic' }) })
  assert(await enabled.engine.processStep(payload(child, [human('解释一下 Promise')]), enter()))
  assert.equal(enabled.engine.states.has('child'), true)
  enabled.engine.forget(child)
  assert.equal(enabled.engine.states.has('child'), false)
})

test('engine: deep tool results are not counted as human input; attachments are counted', () => {
  assert.equal(isHumanMessage({ role: 'tool', source: { kind: 'tool' } }), false)
  assert.equal(isHumanMessage({ role: 'user', source: { kind: 'goal-round-driver' } }), false)
  assert.equal(isHumanMessage(human('x')), true)
  assert.deepEqual(attachmentCounts([
    { content: [{ type: 'text', text: 'x' }, { type: 'image', attachment: {} }] },
    { content: [{ type: 'file', attachment: {} }, { type: 'image', attachment: {} }] },
  ]), { images: 2, files: 1 })
})

test('engine: finish, forget, and clear release timing state without touching other sessions', async () => {
  const { engine } = engineWith({ includeSubagents: true })
  const a = agent('a')
  const b = agent('b')
  await engine.processStep(payload(a, [human('解释一下 Promise')]), enter())
  await engine.processStep(payload(b, [human('解释一下 Promise')]), enter())
  assert.equal(engine.states.size, 2)
  engine.nextBudgets.set('a', 30)
  engine.pending.set('a', [{ role: 'user', content: [{ type: 'text', text: 'stale' }] }])
  engine.finishTask(a)
  assert.equal(engine.states.has('a'), false)
  assert.equal(engine.pending.has('a'), false)
  assert.equal(engine.nextBudgets.get('a'), 30)
  assert.equal(engine.states.has('b'), true)
  await engine.processStep(payload(a, [human('解释一下 Promise')]), enter())
  engine.forget(a)
  assert.equal(engine.states.has('a'), false)
  assert.equal(engine.states.has('b'), true)
  engine.clear()
  assert.equal(engine.states.size, 0)
})

test('engine: completed task durations calibrate the next automatic estimate', async () => {
  const start = 3_000_000
  const { engine, setNow } = engineWith({}, {
    now: start,
    estimateTask: async ({ heuristic }) => ({ ...heuristic, method: 'heuristic', fallback: false }),
  })
  const a = agent('calibrated')
  const task = '开发一个数据导出功能并完成测试'
  await engine.processStep(payload(a, [human(task)]), enter())
  const first = engine.states.get(a.id)
  const firstSeconds = first.budgetMs / 1000

  // Tighten-only calibration: the task took twice its allocated time, so the
  // category's next automatic estimate is 20% smaller, never larger.
  setNow(start + firstSeconds * 2000)
  engine.finishTask(a, start + firstSeconds * 2000)
  assert.equal(engine.states.has(a.id), false)
  await engine.processStep(payload(a, [human(task)]), enter())
  const second = engine.states.get(a.id)
  const factor = engine.calibrationFactor('build')
  assert.equal(factor, 0.8)
  assert(second.budgetMs < first.budgetMs)
  assert.equal(second.budgetMs % 5000, 0)

  // Manual budgets are never learned from and never scaled by calibration.
  engine.adjustBudget(a.id, { action: 'set', seconds: 60 }, start + 10_000)
  engine.finishTask(a, start + 70_000)
  assert.equal(engine.calibrations.get('build').length, 1)
})

test('engine: overrun tightens future budgets (penalty), early finish tightens gently, user-edited budgets are ignored', async () => {
  const start = 3_500_000
  const { engine, setNow } = engineWith({}, { now: start })
  // One overrun shrinks later allowances in this category by 20% (0.8x).
  const a = agent('asym')
  const task = '开发一个数据导出功能并完成测试'
  await engine.processStep(payload(a, [human(task)]), enter())
  const base = engine.states.get(a.id).budgetMs / 1000
  setNow(start + base * 2000)
  engine.finishTask(a, start + base * 2000)
  const penalized = engine.calibrationFactor('build')
  assert.equal(penalized, 0.8)
  // Overrunning never raises the next automatic budget.
  await engine.processStep(payload(a, [human(task)]), enter())
  const penalizedBudget = engine.states.get(a.id).budgetMs
  assert(penalizedBudget < base * 1000)

  // Early finish tightens at most 10% per task, and the floor is 0.5x.
  const earlyStart = start + base * 2000 + 20_000
  setNow(earlyStart + penalizedBudget / 10)
  engine.finishTask(a, earlyStart + penalizedBudget / 10)
  const lowered = engine.calibrationFactor('build')
  assert(Math.abs(lowered - 0.72) < 1e-9)
  assert(lowered < penalized && lowered > 0.5)

  // Repeated overruns keep shrinking until the 0.5x floor.
  for (let i = 0; i < 6; i++) {
    const s = start + base * 2000 + 2_000_000 + i * 2_000_000
    setNow(s)
    await engine.processStep(payload(a, [human(task)]), enter())
    setNow(s + 1_000_000)
    engine.finishTask(a, s + 1_000_000)
  }
  assert.equal(engine.calibrationFactor('build'), 0.5)

  // A manual change on an otherwise automatic budget marks that task user-adjusted,
  // so its actual duration is not used as estimate-quality evidence.
  setNow(start + 20_000_000)
  await engine.processStep(payload(a, [human(task)]), enter())
  engine.adjustBudget(a.id, { action: 'extend', seconds: 60 }, start + 20_010_000)
  const before = engine.calibrations.get('build').length
  engine.finishTask(a, start + 20_010_000 + 5_000)
  assert.equal(engine.calibrations.get('build').length, before)
})

test('engine: reset window starts when the budget reaches the model, not at task start', async () => {
  const start = 4_500_000
  let resolveEstimate
  const pending = new Promise(resolve => { resolveEstimate = resolve })
  const { engine, setNow } = engineWith({}, {
    now: start,
    estimateTask: async () => pending,
  })
  const a = agent('slow-estimate')
  const resultPromise = engine.processStep(payload(a, [human('解释一下 JavaScript 的 Promise 是什么')]), enter())
  // Estimation takes 25s, so the model receives the budget at startedAt + 6s (simulated
  // by a delayed clock) — here we verify the armed timestamp is the injection time.
  setNow(start + 25_000)
  resolveEstimate({ seconds: 120, method: 'api', confidence: 'high', fallback: false })
  const notice = await resultPromise
  assert.ok(notice)
  const state = engine.states.get(a.id)
  assert.equal(state.resetArmedAt, start + 25_000)
  // 10.5s after the user message but only 0.5s after delivery is still inside the window.
  setNow(start + 30_500)
  assert.equal(engine.beginReset(a.id, start + 30_500).ok, true)
})

test('engine: status command returns the same live snapshot as the optional Remote channel', async () => {
  const start = 4_000_000
  const { engine, setNow } = engineWith({}, { now: start })
  const a = agent('status')
  await engine.processStep(payload(a, [human('解释一下 JavaScript 的 Promise 是什么')]), enter())
  const remote = engine.snapshotState(a.id, start + 3_000)
  const response = engine.applyUiCommand(a.id, { action: 'status' }, start + 3_000, 'zh')
  assert.equal(response.kind, 'success')
  assert.deepEqual(response.snapshot, remote)
  assert.equal(response.snapshot.active, true)
  assert.equal(response.snapshot.budgetMs, 10_000)
  assert.equal(response.snapshot.deadlineAt, start + 10_000)
  assert.match(response.text, /剩余 7s \/ 总预算 10s/)

  setNow(start + 15_000)
  engine.finishTask(a)
  const cleared = engine.applyUiCommand(a.id, { action: 'status' }, start + 15_000, 'zh')
  assert.equal(cleared.snapshot.active, false)
  assert.equal(cleared.snapshot.deadlineAt, null)
  assert.match(cleared.text, /没有进行中的时间预算/)
})

test('engine: unloading during an in-flight estimate prevents a late reminder', async () => {
  let resolveEstimate
  const pending = new Promise(resolve => { resolveEstimate = resolve })
  const { engine } = engineWith({}, {
    async estimateTask() {
      return pending
    },
  })
  const a = agent()
  const result = engine.processStep(payload(a, [human('解释一下 Promise')]), enter())
  engine.clear()
  resolveEstimate({ seconds: 45, method: 'heuristic', confidence: 'high', fallback: false })
  assert.equal(await result, undefined)
  assert.equal(engine.states.size, 0)
  assert.equal(await engine.processStep(payload(a, [], { step: 2 }), enter()), undefined)
})

test('plugin apply: injects an API-estimated notice, preserves decision fields, and cleans up', async () => {
  const handlers = new Map()
  const cleanups = []
  const llmCalls = []
  let applied = true
  const ctx = {
    on(event, handler) {
      handlers.set(event, handler)
      return () => handlers.delete(event)
    },
    effect(factory) {
      const dispose = factory()
      cleanups.push(dispose)
      return () => {}
    },
    get(name) {
      if (name !== 'llm') return undefined
      return {
        async *stream(options) {
          llmCalls.push(options)
          yield { type: 'text-delta', text: '{"seconds": 75, "confidence": "high", "reason": "API estimate."}' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
    logger: { warn() {} },
  }
  apply(ctx, { estimator: 'api', apiTimeoutMs: 5000, reminderIntervalSeconds: 5 })
  const preStep = handlers.get('agent/pre-step')
  assert.equal(typeof preStep, 'function')
  const a = agent('plugin-test')
  const claimed = human('帮我修复 src/app.ts 的登录崩溃，并补上回归测试')
  const downstream = [claimed]
  const result = await preStep(payload(a, [claimed]), async () => enter(downstream))
  assert.equal(result.kind, 'enter')
  assert.equal(result.startsRequestSeries, true)
  assert.equal(result.messages.length, 2)
  assert.equal(result.messages[0], claimed)
  assert.equal(result.messages[1].source.kind, 'token-sense')
  assert.match(result.messages[1].content[0].text, /用户强烈要求：1m 15s 内完成。/)
  assert.doesNotMatch(result.messages[1].content[0].text, /模型 API|估算|截止|已用/)
  assert.equal(llmCalls.length, 1)
  assert.equal(llmCalls[0].provider, 'test-provider')
  assert.equal(llmCalls[0].model, 'test-model')
  assert.equal(llmCalls[0].purpose, 'token-sense-estimate')
  assert.equal(llmCalls[0].messages[0].role, 'user')
  assert.equal(typeof llmCalls[0].system, 'string')
  assert(applied)

  const disposed = handlers.get('agent/disposed')
  assert.equal(typeof disposed, 'function')
  disposed({ agent: a })
  for (const cleanup of cleanups) cleanup()
  applied = false
  assert.equal(applied, false)
})

test('plugin apply: missing LLM service falls back to heuristics and logs a warning', async () => {
  let registered
  let warnings = 0
  const ctx = {
    on(event, handler) {
      if (event === 'agent/pre-step') registered = handler
      return () => {}
    },
    effect(factory) { factory(); return () => {} },
    get() { return undefined },
    logger: { warn() { warnings++ } },
  }
  apply(ctx, { estimator: 'api', language: 'en' })
  const a = agent('fallback-test')
  const claimed = human('Please fix the login crash in src/app.ts and add regression tests')
  const result = await registered(payload(a, [claimed]), async () => enter())
  assert.equal(result.messages.length, 1)
  assert.match(result.messages[0].content[0].text, /^The user strongly requires finishing within /)
  assert.doesNotMatch(result.messages[0].content[0].text, /estimator|heuristics|fallback/)
  assert.equal(warnings, 1)
})

test('plugin apply: API estimation receives recent tool context and is trusted by default', async () => {
  let preStep
  const llmCalls = []
  const ctx = {
    on(event, handler) {
      if (event === 'agent/pre-step') preStep = handler
      return () => {}
    },
    effect(factory) { factory(); return () => {} },
    get(name) {
      if (name !== 'llm') return undefined
      return {
        async *stream(options) {
          llmCalls.push(options)
          yield { type: 'text-delta', text: '{"seconds": 300, "confidence": "high", "reason": "Tool context shows real work."}' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
    logger: { warn() {} },
  }
  apply(ctx, { estimator: 'api', language: 'zh' })
  const a = agent('api-context')
  a.session.push({
    id: 'h-u', role: 'user', source: { kind: 'user' },
    content: [{ type: 'text', text: '先读一下 src/index.js' }],
  })
  a.session.push({
    id: 'h-a', role: 'assistant', source: { kind: 'assistant' },
    content: [{ type: 'tool-call', id: 'call-1', name: 'read', arguments: '{"path":"src/index.js"}' }],
  })
  a.session.push({
    id: 'h-t', role: 'tool', toolCallId: 'call-1', isError: false,
    content: [{ type: 'text', text: 'export function apply(ctx) { return 42 }' }],
  })
  const claimed = human('请根据刚才读到的代码继续修复这个问题')
  const result = await preStep(payload(a, [claimed]), async () => enter([claimed]))
  assert.match(result.messages[1].content[0].text, /用户强烈要求：5m 00s 内完成。/)
  assert.equal(llmCalls.length, 1)
  const estimatorPrompt = llmCalls[0].messages[0].content[0].text
  assert.match(estimatorPrompt, /User: 先读一下 src\/index\.js/)
  assert.match(estimatorPrompt, /Assistant: Tool calls: read\(\{"path":"src\/index\.js"\}\)/)
  assert.match(estimatorPrompt, /Tool: read: export function apply/)
  assert.match(llmCalls[0].system, /remaining wall-clock time/)
  assert.match(llmCalls[0].system, /tool calls and truncated tool results/)
  assert.match(llmCalls[0].system, /choose the larger one/)
  assert.doesNotMatch(llmCalls[0].messages[0].content[0].text, /Local heuristic:/)
})

test('API floor protects engineering work from an absurdly short model answer', async () => {
  const limits = { minSeconds: 5, maxSeconds: 900 }
  assert.equal(apiFloorSeconds('build', limits), 90)
  assert.equal(apiFloorSeconds('refactor', limits), 90)
  assert.equal(apiFloorSeconds('fix', limits), 45)
  assert.equal(apiFloorSeconds('optimize', limits), 45)
  assert.equal(apiFloorSeconds('answer', limits), 5)
  assert.equal(apiFloorSeconds('greeting', { minSeconds: 10, maxSeconds: 20 }), 10)

  const llm = fakeLlm([
    { type: 'text-delta', index: 0, text: '{"seconds": 15, "confidence": "high", "reason": "looks easy"}' },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  const handlers = new Map()
  const ctx = {
    on(event, handler) { handlers.set(event, handler); return () => handlers.delete(event) },
    effect(factory) { const dispose = factory(); return () => dispose?.() },
    get(name) { return name === 'llm' ? llm : undefined },
    logger: { warn() {} },
  }
  apply(ctx, { estimator: 'api', language: 'zh', apiTimeoutMs: 1000 })
  const a = agent('api-floor')
  const preStep = handlers.get('agent/pre-step')
  const task = human('开发一个数据导出功能并完成测试')
  const decided = await preStep(payload(a, [task]), async () => enter([task]))
  assert.match(decided.messages[1].content[0].text, /用户强烈要求：1m 30s 内完成。/)
})

test('plugin apply: the default heuristic mode makes no model call', async () => {
  let preStep
  const llmCalls = []
  const ctx = {
    on(event, handler) {
      if (event === 'agent/pre-step') preStep = handler
      return () => {}
    },
    effect(factory) { factory(); return () => {} },
    get(name) {
      if (name !== 'llm') return undefined
      return {
        async *stream(options) {
          llmCalls.push(options)
          yield { type: 'text-delta', text: '{"seconds": 999}' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
    logger: { warn() {} },
  }
  apply(ctx, { language: 'zh' })
  const a = agent('default-heuristic')
  const claimed = human('解释一下 JavaScript 的 Promise 是什么')
  const result = await preStep(payload(a, [claimed]), async () => enter([claimed]))
  assert.equal(result.messages.length, 2)
  assert.match(result.messages[1].content[0].text, /用户强烈要求：10s 内完成。/)
  assert.equal(llmCalls.length, 0)
})

test('plugin apply: API mode lets the model estimate quick answers and poems instead of forcing 10s', async () => {
  let preStep
  const handlers = new Map()
  const llmCalls = []
  const ctx = {
    on(event, handler) {
      if (event === 'agent/pre-step') preStep = handler
      handlers.set(event, handler)
      return () => {}
    },
    effect(factory) { factory(); return () => {} },
    get(name) {
      if (name !== 'llm') return undefined
      return {
        async *stream(options) {
          llmCalls.push(options)
          yield { type: 'text-delta', text: '{"seconds": 300}' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
    logger: { warn() {} },
  }
  apply(ctx, { estimator: 'api', language: 'zh' })
  const a = agent('quick-answer')
  const claimed = human('解释一下 JavaScript 的 Promise 是什么')
  const explained = await preStep(
    payload(a, [claimed]),
    async () => enter([claimed]),
  )
  assert.match(explained.messages[1].content[0].text, /用户强烈要求：5m 00s 内完成。/)

  // A new task starts only after the previous one ended (Agent idle).
  handlers.get('agent/status')({ agent: a, status: 'idle' })
  const claimedPoem = human('写一首关于程序员的诗')
  const poem = await preStep(
    payload(a, [claimedPoem], { turn: 2 }),
    async () => enter([claimedPoem]),
  )
  assert.match(poem.messages[1].content[0].text, /用户强烈要求：5m 00s 内完成。/)
  assert.equal(llmCalls.length, 2)
})

test('plugin apply: API mode uses the picker route and an optional configured heuristic cap', async () => {
  let bound
  const llmCalls = []
  class FakeAuxiliaryModel {
    static bindSlot(context, descriptor) {
      bound = descriptor
      return {
        async resolve() {
          return {
            route: { provider: 'slot-provider', model: 'slot-model' },
            configure: controls => ({ ...controls, reasoningEffort: 'low' }),
          }
        },
      }
    }
  }
  const service = Object.create(FakeAuxiliaryModel.prototype)
  const handlers = new Map()
  const ctx = {
    on(event, handler) { handlers.set(event, handler); return () => handlers.delete(event) },
    effect(factory) { factory(); return () => {} },
    get(name) {
      if (name === 'auxiliaryModel') return service
      if (name !== 'llm') return undefined
      return {
        async *stream(options) {
          llmCalls.push(options)
          yield { type: 'text-delta', text: '{"seconds": 900, "confidence": "high", "reason": "Slot estimate."}' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
    logger: { warn() {} },
  }
  apply(ctx, { estimator: 'api', language: 'en', apiTimeoutMs: 1000, apiMaxHeuristicMultiple: 1.5 })
  assert.equal(bound.id, 'token-sense-estimate')
  assert.equal(bound.defaultModel, 'primary')
  assert.equal(bound.defaultEffort, 'lowest')
  assert.equal(bound.notice, 'history')
  assert.equal(bound.label.en, 'Token Sense estimation')
  assert.equal(bound.label.zh, 'Token Sense 时间估算')

  const a = agent('slot-route')
  const claimed = human('Please fix the login crash in src/app.ts and add regression tests')
  const preStep = handlers.get('agent/pre-step')
  const result = await preStep(payload(a, [claimed]), async () => enter([claimed]))
  assert.equal(result.messages.length, 2)
  // The explicit 1.5x safety cap limits the API's 900s to about two minutes.
  assert.match(result.messages[1].content[0].text, /The user strongly requires finishing within 2m 00s\./)
  assert.doesNotMatch(result.messages[1].content[0].text, /estimated|3m 10s|15m 00s/)
  assert.equal(llmCalls.length, 1)
  assert.equal(llmCalls[0].provider, 'slot-provider')
  assert.equal(llmCalls[0].model, 'slot-model')
  assert.equal(llmCalls[0].purpose, 'token-sense-estimate')
})

test('plugin apply: registers the time-budget command and delivers its confirmation on the next step', async () => {
  let registered
  const handlers = new Map()
  const cleanups = []
  const commands = {
    register(definition) {
      registered = definition
      return () => {
        if (registered === definition) registered = undefined
      }
    },
  }
  let goalView
  const goals = {
    get(agent) {
      return agent === a ? goalView : undefined
    },
  }
  const ctx = {
    on(event, handler) {
      handlers.set(event, handler)
      return () => handlers.delete(event)
    },
    effect(factory) {
      const dispose = factory()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return () => {}
    },
    get(name) {
      if (name === 'commands') return commands
      if (name === 'goals') return goals
      return undefined
    },
    logger: { warn() {} },
  }
  apply(ctx, { estimator: 'heuristic', language: 'auto' })
  assert.equal(registered?.name, 'time-budget')
  assert.equal(registered.recordInput, false)
  assert.match(registered.input.hint, /extend 2m/)

  var a = agent('ui-plugin')
  const preStep = handlers.get('agent/pre-step')
  const claimed = human('解释一下 JavaScript 的 Promise 是什么')
  await preStep(payload(a, [claimed]), async () => enter([claimed]))

  const status = registered.handler({ agent: { id: a.id }, rawInput: 'status --lang zh' })
  assert.equal(status.kind, 'success')
  assert.match(status.text, /剩余 10s \/ 总预算 10s/)
  const extended = registered.handler({ agent: { id: a.id }, rawInput: 'extend 1m --lang zh' })
  assert.equal(extended.kind, 'success')
  assert.match(extended.text, /剩余 1m 10s \/ 总预算 1m 10s/)

  const step = await preStep(payload(a, [], { step: 2 }), async () => enter())
  const confirmations = step.messages.filter(message =>
    /时间要求延长为 1m 10s。/.test(message.content?.[0]?.text ?? ''))
  assert.equal(confirmations.length, 1)

  const idle = handlers.get('agent/status')
  assert.equal(typeof idle, 'function')
  goalView = { phase: 'active', activation: 'armed' }
  idle({ agent: a, status: 'idle' })
  const continuing = registered.handler({ agent: { id: a.id }, rawInput: 'status --lang zh' })
  assert.match(continuing.text, /总预算 1m 10s/)
  goalView = { phase: 'complete', activation: 'disarmed' }
  handlers.get('goal/changed')({ agent: a })
  const finished = registered.handler({ agent: { id: a.id }, rawInput: 'status --lang zh' })
  assert.match(finished.text, /当前没有进行中的时间预算/)

  const b = agent('ui-plugin-no-goal')
  const claimedB = human('解释一下 JavaScript 的 Promise 是什么')
  await preStep(payload(b, [claimedB]), async () => enter([claimedB]))
  idle({ agent: b, status: 'idle' })
  const finishedWithoutGoal = registered.handler({ agent: { id: b.id }, rawInput: 'status --lang zh' })
  assert.match(finishedWithoutGoal.text, /当前没有进行中的时间预算/)

  const invalid = registered.handler({ agent: { id: a.id }, rawInput: 'extend nope --lang en' })
  assert.equal(invalid.kind, 'error')
  assert.match(invalid.text, /^Invalid duration\./)
  const malformed = registered.handler({ agent: { id: a.id }, rawInput: 'clear extra --lang en' })
  assert.equal(malformed.kind, 'error')
  assert.match(malformed.text, /^Usage: /)
  for (const dispose of cleanups) dispose()
  assert.equal(registered, undefined)
})

test('bundle: declares the client entry and registers the Web budget control', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.equal(pkg.engines.dsh, '>=0.3.0-rc.4 <0.5.0-0 || >=0.4.0-0 <0.5.0-0')
  assert.equal(pkg.dependencies['@deepseek-ai/schemastery'], '~3.21.0')
  assert(pkg.files.includes('client.js'))
  assert(pkg.files.includes('src'))

  const client = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(client, /__ModuleLoader__\.load/)
  assert.match(client, /id: 'dsh-token-sense'/)
  assert.match(client, /conversation\.composer\.dock/)
  assert.match(client, /plugins\.bundle\.config/)
  assert.match(client, /configForms\.get\('token-sense'\)/)
  assert.match(client, /ctx\.slots\.inject/)
  assert.match(client, /ctx\.remote\.commands\.execute/)
  assert.match(client, /--dsw-alias-/)
  assert.doesNotMatch(client, /dsh-client-ui-primitives/)
})

test('remote: status channel uses strict typert codecs and returns the engine snapshot', () => {
  let provided
  let contribution
  const ctx = {
    get(name) {
      return name === 'typert'
        ? { register(value) { contribution = value } }
        : undefined
    },
    provide(name, value) {
      provided = { name, value }
      return () => {}
    },
  }
  const snapshot = { active: true, budgetMs: 10_000, startedAt: 100, deadlineAt: 10_100, method: 'heuristic', nextBudgetMs: null, serverNow: 4_000 }
  const engine = { snapshotState(key, now) { return key === 's1' ? { ...snapshot, serverNow: now } : null } }
  assert.equal(registerLiveStatus(ctx, engine, () => 4_000), true)
  assert.equal(provided.name, 'dsh-token-sense')
  assert.equal(provided.value.typertRemote.service, provided.value)
  assert.equal(provided.value.typertRemote.serviceKey, 'dsh-token-sense')
  assert.equal(provided.value.typertRemote.namespace, 'dsh-token-sense')
  assert.deepEqual(provided.value.status({ sessionId: 's1' }), snapshot)
  assert.equal(provided.value.status({ sessionId: 'unknown' }), null)
  assert.equal(provided.value.status(null), null)
  assert.equal(contribution.package, 'dsh-token-sense')
  assert.equal(contribution.invocations.length, 1)
  const invocation = contribution.invocations[0]
  assert.equal(invocation.service, 'dsh-token-sense')
  assert.equal(invocation.namespace, 'dsh-token-sense')
  assert.equal(invocation.method, 'status')
  assert.equal(invocation.parameters[0].source, 'json')
  assert.equal(invocation.parameters[0].codec.mode, 'strict')
  assert.equal(invocation.parameters[0].codec.create().parse(123), 123)
  assert.equal(invocation.result.mode, 'strict')
  assert.equal(typeof invocation.result.encode, 'function')
  assert.equal(typeof invocation.result.typeSymbol, 'string')
  assert.equal(registerLiveStatus({ get() { return undefined } }, engine), false)
})

test('remote: read-only HTTP status route returns snapshots without command history records', () => {
  let route
  const ctx = {
    get(name) {
      return name === 'webServer' ? { register(value) { route = value; return () => { route = undefined } } } : undefined
    },
    effect(factory) { factory(); return () => {} },
    logger: { warn() {} },
  }
  const engine = { snapshotState(key, now) { return { active: key === 's1', budgetMs: 10_000, serverNow: now } } }
  assert.equal(registerStatusRoute(ctx, engine, () => 5_000), true)
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, STATUS_ROUTE)

  function call(url, method = 'GET') {
    const out = { status: 0, headers: {}, body: '' }
    const res = {
      setHeader(name, value) { out.headers[name] = value },
      writeHead(status, headers) { out.status = status; Object.assign(out.headers, headers) },
      end(body) { out.body = body },
    }
    route.handler({ method, url }, res)
    return { ...out, json: out.body ? JSON.parse(out.body) : null }
  }
  const ok = call(`/dsh-token-sense/status?sessionId=s1`)
  assert.equal(ok.status, 200)
  assert.equal(ok.json.ok, true)
  assert.equal(ok.json.value.active, true)
  assert.equal(ok.json.value.serverNow, 5_000)
  assert.equal(call('/dsh-token-sense/status?sessionId=other').json.value.active, false)
  assert.deepEqual(call('/dsh-token-sense/status').json, { ok: true, value: null })
  const rejected = call('/dsh-token-sense/status?sessionId=s1', 'POST')
  assert.equal(rejected.status, 405)
  assert.equal(rejected.json.ok, false)
})

test('remote: status route never touches undeclared ctx properties (Cordis inject safety)', () => {
  let route
  const ctx = new Proxy({
    get(name) {
      return name === 'webServer' ? { register(value) { route = value; return () => { route = undefined } } } : undefined
    },
    effect(factory) { factory(); return () => {} },
    logger: { warn() {} },
  }, {
    get(target, prop, receiver) {
      if (prop === 'webServer') throw new Error('cannot get property "webServer" without inject')
      return Reflect.get(target, prop, receiver)
    },
  })
  const engine = { snapshotState() { return { active: false, budgetMs: 0, serverNow: 1 } } }
  assert.equal(registerStatusRoute(ctx, engine, () => 1), true)
  assert.equal(route.path, STATUS_ROUTE)
})

test('remote: status route registers through ctx.inject when Cordis requires declared services', () => {
  let route
  let injected
  const ctx = new Proxy({
    inject(names, callback) {
      injected = names
      callback({ webServer: { register(value) { route = value; return () => { route = undefined } } }, effect(factory) { factory(); return () => {} } })
    },
    effect(factory) { factory(); return () => {} },
    logger: { warn() {} },
  }, {
    get(target, prop, receiver) {
      if (prop === 'webServer') throw new Error('cannot get property "webServer" without inject')
      return Reflect.get(target, prop, receiver)
    },
  })
  const engine = { snapshotState() { return { active: false, budgetMs: 0, serverNow: 1 } } }
  assert.equal(registerStatusRoute(ctx, engine, () => 1), true)
  assert.deepEqual(injected, ['webServer'])
  assert.equal(route.path, STATUS_ROUTE)
})

test('heuristic: lookup tasks get query time instead of the 10s quick-answer box', () => {
  for (const q of ['已经有现成的了吗', '有同类现成工具吗', '查一下 npm 上有没有现成的插件', '帮我看看 GitHub 上有哪些类似项目', '搜索一下现成方案']) {
    const result = estimateHeuristic({ text: q }, LIMITS)
    assert(result.seconds >= 30, `${q} should get query time, got ${result.seconds}s (${result.reason})`)
  }
  assert.equal(estimateHeuristic({ text: '解释一下 JavaScript 的 Promise 是什么' }, LIMITS).seconds, 10)
})

test('heuristic: counts explicit tests, verification loops, and debugging depth', () => {
  const simple = estimateHeuristic({ text: '修复 src/app.ts 的登录问题' }, LIMITS)
  const heavy = estimateHeuristic({
    text: '修复 src/app.ts 的登录问题：复现堆栈、查看日志、定位根因，写 37 个测试点，并反复运行全部测试和构建后再跑一遍',
  }, LIMITS)
  assert.ok(heavy.seconds > simple.seconds + 60)
  assert.ok(heavy.seconds >= 180)
  assert.equal(estimateHeuristic({ text: '修复 src/app.ts 的登录问题' }, LIMITS).seconds, simple.seconds)
})

test('engine: early reset is within 10 seconds, auto-only, single-use, and race-safe', async () => {
  const start = 5_000_000
  const { engine } = engineWith({}, { now: start })
  const a = agent('reset-ok')
  await engine.processStep(payload(a, [human('解释一下 JavaScript 的 Promise 是什么')]), enter())
  const begun = engine.beginReset('reset-ok', start + 9_999)
  assert.equal(begun.ok, true)
  const finished = engine.finishReset('reset-ok', begun.token, { seconds: 180, confidence: 'high' }, start + 10_000)
  assert.equal(finished.ok, true)
  assert.equal(finished.seconds, 180)
  const state = engine.states.get('reset-ok')
  assert.equal(state.startedAt, start + 10_000)
  assert.equal(state.deadlineAt, start + 190_000)
  assert.equal(state.method, 'api')
  assert.equal(state.resetUsed, true)
  assert.equal(engine.beginReset('reset-ok', start + 10_001).reason, 'reset_used')

  const late = agent('reset-late')
  await engine.processStep(payload(late, [human('解释一下 JavaScript 的 Promise 是什么')]), enter())
  assert.equal(engine.beginReset('reset-late', start + 10_001).reason, 'reset_window_closed')

  const manual = agent('reset-manual')
  await engine.processStep(payload(manual, [human('解释一下 JavaScript 的 Promise 是什么')]), enter())
  engine.adjustBudget('reset-manual', { action: 'set', seconds: 60 }, start + 1_000, '中文')
  assert.equal(engine.beginReset('reset-manual', start + 2_000).reason, 'fixed_by_user')

  const race = agent('reset-race')
  await engine.processStep(payload(race, [human('解释一下 JavaScript 的 Promise 是什么')]), enter())
  const pending = engine.beginReset('reset-race', start + 2_000)
  assert.equal(pending.ok, true)
  engine.adjustBudget('reset-race', { action: 'extend', seconds: 60 }, start + 3_000, '中文')
  const stale = engine.finishReset('reset-race', pending.token, { seconds: 300 }, start + 4_000)
  assert.equal(stale.ok, false)
  assert.equal(stale.reason, 'state_changed')
  assert.equal(engine.states.get('reset-race').budgetMs, 70_000)
})

test('reset prompt requires all main context and ignores injected timer notices', () => {
  const prompt = buildResetPrompt({ limits: LIMITS })
  assert.match(prompt.system, /complete current context of the main agent/)
  assert.match(prompt.system, /Ignore any earlier time-limit, countdown, budget-adjustment, or reset notices/)
  assert.match(prompt.system, /dozens of tests plus repeated command\/build runs 4-15 min/)
  assert.match(prompt.system, /Return exactly one JSON object/)
  assert.match(prompt.user, /Re-estimate/)
})

test('reset tool: no parameters, auxiliary route, full main context, one reset per task', async () => {
  let tool
  const disposers = []
  const handlers = new Map()
  const llm = fakeLlm([
    { type: 'text-delta', index: 0, text: '{"seconds": 240, "confidence": "high", "reason": "Many tests and commands remain."}' },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  const ctx = {
    on(event, handler) {
      handlers.set(event, handler)
      return () => handlers.delete(event)
    },
    effect(factory) {
      const dispose = factory()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => {}
    },
    get(name) {
      if (name === 'tools') {
        return {
          register(definition) {
            tool = definition
            return () => {
              if (tool === definition) tool = undefined
            }
          },
        }
      }
      if (name === 'llm') return llm
      return undefined
    },
    logger: { warn() {} },
  }
  apply(ctx, { estimator: 'heuristic', language: 'auto', apiTimeoutMs: 1000 })
  assert.equal(tool?.name, 'reset_time_budget')
  assert.deepEqual(tool.parameters, { type: 'object', properties: {}, additionalProperties: false })
  assert.equal(tool.host, 'independent')
  assert.match(tool.description, /only within 10 seconds of task start/)
  assert.match(tool.description, /complete context currently visible/)

  const a = agent('reset-tool')
  a.model = { current: () => ({ provider: 'aux-provider', model: 'aux-model' }) }
  const context = [
    { id: 'sys', role: 'system', content: [{ type: 'text', text: 'Original system instructions' }] },
    { id: 'u1', role: 'user', content: [{ type: 'text', text: 'Build a feature with 37 tests' }], source: { kind: 'user' } },
    { id: 'as1', role: 'assistant', content: [{ type: 'tool-call', id: 'call-1', name: 'read_file', arguments: '{"path":"a.js"}' }] },
    { id: 'tr1', role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: 'full tool output' }] },
  ]
  for (const message of context) a.session.push(message)
  await handlers.get('agent/pre-step')(payload(a, [human('开发这个功能并写测试')]), async () => enter())

  const result = await tool.execute({}, { agent: a, signal: new AbortController().signal })
  assert.equal(result.ok, true)
  assert.equal(result.seconds, 240)
  assert.equal(llm.calls.length, 1)
  const call = llm.calls[0]
  assert.equal(call.provider, 'aux-provider')
  assert.equal(call.model, 'aux-model')
  assert.equal(call.purpose, 'token-sense-estimate')
  assert.equal(call.messages.length, context.length + 1)
  for (let index = 0; index < context.length; index++) {
    assert.deepEqual(call.messages[index], context[index])
  }
  assert.match(call.messages[context.length].content[0].text, /Re-estimate/)
  assert.match(call.system, /Ignore any earlier time-limit/)
  assert.match(call.system, /dozens of tests/)

  const again = await tool.execute({}, { agent: a, signal: new AbortController().signal })
  assert.equal(again.ok, false)
  assert.equal(again.reason, 'reset_used')
  assert.equal(llm.calls.length, 1)
  for (const dispose of disposers) dispose()
})
