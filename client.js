/**
 * Token Sense Web control: a compact budget trigger below the composer.
 * It talks to the Host `/time-budget` command, so no model message is created
 * by opening the panel or changing the current task's budget.
 */

window.__ModuleLoader__.load({
  id: 'dsh-token-sense',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useId, useRef, useState, useSyncExternalStore } = React
    const createPortal = (() => {
      try {
        const dom = require('react-dom')
        if (typeof dom?.createPortal === 'function') return dom.createPortal.bind(dom)
        if (typeof dom?.default?.createPortal === 'function') return dom.default.createPortal.bind(dom.default)
      } catch {
        // Older/custom hosts can still render the panel in place.
      }
      return null
    })()

    const LOCALE_NS = 'token-sense-ui'
    const REMOTE_NAMESPACE = 'dsh-token-sense'
    const REMOTE_DESCRIPTORS = [{
      id: `${REMOTE_NAMESPACE}#${REMOTE_NAMESPACE}/status`,
      service: REMOTE_NAMESPACE,
      namespace: REMOTE_NAMESPACE,
      method: 'status',
      invocation: { kind: 'direct' },
      parameters: [{
        name: 'args',
        wire: 'args',
        source: 'json',
        codec: {
          mode: 'strict',
          typeSymbol: `${REMOTE_NAMESPACE}/args/status`,
          create: () => ({ parse: value => value }),
        },
      }],
      result: { mode: 'src-json' },
    }]
    const STRINGS = {
      zh: {
        trigger: '时间预算',
        triggerTitle: '打开时间预算控制',
        title: '时间预算',
        close: '关闭时间预算面板',
        currentLabel: '当前任务',
        nextShort: '下一任务',
        budgetLabel: '预算',
        reading: '正在读取时间预算…',
        statusUnavailable: '暂时无法读取时间预算状态，请稍后重试或刷新页面。',
        remainingLabel: '剩余',
        totalBudgetLabel: '总预算',
        overdue: '已超时',
        noActive: '当前没有进行中的时间预算。',
        nextTaskLabel: '下一任务预设',
        notSet: '未设置',
        modeLabel: '模式',
        modeGentle: '温和',
        modeNormal: '普通',
        modeAggressive: '激进',
        modeNote: '模式只影响之后的新任务；请在插件页的 Token Sense 设置中修改。',
        aggressiveWarning: '激进模式时间更短、更省 token；但时间过短时有概率被 AI 当成不合理要求而忽视，可能反而没有 token 优化效果。',
        extend1: '+1 分钟',
        extend5: '+5 分钟',
        shorten1: '-1 分钟',
        setLabel: '设定当前任务为',
        nextSetLabel: '预设下一任务为',
        minutes: '分',
        seconds: '秒',
        apply: '设定',
        applyNext: '设为下一任务',
        working: '处理中…',
        errorGeneric: '时间预算调整失败，请稍后重试。',
        invalidDuration: '请输入 5 秒到 24 小时之间的时间。',
        hint: '剩余时间、总预算与超时状态会自动刷新；任务结束后计时自动清除。下一任务预设只会在新任务开始时生效。',
        settingsTitle: 'Token Sense 设置',
        settingsIntro: '以下设置立即保存并作用于下一个任务。倒计时提醒固定每 15 秒一次；下一任务预设只保存在当前会话内存中。',
        settingsMode: '时间模式',
        settingsModeHint: '模式只影响之后自动估算的新任务；手动设置和下一任务预设不会被缩放。',
        modeGentleHint: '温和：时间 ×1.4，更宽松。',
        modeNormalHint: '普通：时间 ×1.0，默认。',
        modeAggressiveHint: '激进：时间 ×0.6，最省 token；时间过短时有概率被 AI 当作不合理要求而忽视，可能反而没有 token 优化效果。',
        settingsApiTitle: 'API 估算（可选，会产生辅助模型 token 成本）',
        settingsApiIntro: '默认启发式：不调用模型、不产生额外 API token。选择 API 后，每个新任务调用一次辅助模型，会消耗 token；失败或超时会自动回退到启发式。',
        estimatorLabel: '估算方式',
        estimatorHeuristic: '启发式（不调用模型，零 API token）',
        estimatorApi: 'API + 启发式回退（消耗辅助模型 token）',
        modelNote: '模型沿用本页现有的 Token Sense estimation 选择（例如已配置的免费 GLM 模型），不再重复填写 Provider/Model。',
        advancedApi: 'API 成本高级设置',
        apiTimeoutLabel: '超时（毫秒）',
        apiMaxOutputLabel: '最大输出 token',
        apiContextLabel: '附带最近对话条数',
        apiCapLabel: '估值封顶倍数（0=不封顶）',
        saveApi: '保存 API 设置',
        saving: '保存中…',
        apiSaved: 'API 设置已保存',
        modeSaved: '模式已保存',
        saveFailed: '保存失败，请检查设置后重试。',
        invalidApi: '请检查数字：超时 500–60000ms，输出 64–2048 tokens，上下文 0–20 条，封顶倍数 0 或 1–10。',
        settingsLoading: '正在读取设置…',
        settingsUnavailable: '当前 Host 没有提供 Token Sense 的可编辑设置。请确认插件已启用，并检查配置。',
        settingsReadonly: '当前设置文件为只读，暂时无法保存。',
        settingsMissing: '找不到 DSH 设置表单服务，请确认 dsh-client-ui-settings 已启用。',
      },
      en: {
        trigger: 'Time budget',
        triggerTitle: 'Open time budget controls',
        title: 'Time budget',
        close: 'Close time budget panel',
        currentLabel: 'Current task',
        nextShort: 'Next task',
        budgetLabel: 'Budget',
        reading: 'Reading time budget…',
        statusUnavailable: 'Could not read the time budget status. Try again or refresh the page.',
        remainingLabel: 'Left',
        totalBudgetLabel: 'Total budget',
        overdue: 'Overdue',
        noActive: 'No active time budget.',
        nextTaskLabel: 'Next-task preset',
        notSet: 'Not set',
        modeLabel: 'Mode',
        modeGentle: 'Gentle',
        modeNormal: 'Normal',
        modeAggressive: 'Aggressive',
        modeNote: 'The mode applies to new tasks. Change it in the Token Sense settings on the plugin page.',
        aggressiveWarning: 'Aggressive uses shorter limits to save more tokens, but a limit that is too short may be ignored as unreasonable, so token savings are not guaranteed.',
        extend1: '+1 min',
        extend5: '+5 min',
        shorten1: '-1 min',
        setLabel: 'Set current task to',
        nextSetLabel: 'Preset next task to',
        minutes: 'm',
        seconds: 's',
        apply: 'Set',
        applyNext: 'Set for next task',
        working: 'Working…',
        errorGeneric: 'Could not update the time budget. Try again.',
        invalidDuration: 'Enter a time from 5 seconds to 24 hours.',
        hint: 'Remaining time, total budget, and overrun refresh automatically. Timing clears when the task finishes. The next-task preset applies only when a new task starts.',
        settingsTitle: 'Token Sense settings',
        settingsIntro: 'Changes below save immediately for the next task. Countdown reminders remain every 15 seconds. The next-task preset stays in session memory only.',
        settingsMode: 'Time mode',
        settingsModeHint: 'The mode applies only to future automatic estimates; manual changes and the next-task preset are not scaled.',
        modeGentleHint: 'Gentle: time ×1.4, more headroom.',
        modeNormalHint: 'Normal: time ×1.0, default.',
        modeAggressiveHint: 'Aggressive: time ×0.6 and the most token savings; a limit that is too short may be ignored as unreasonable, so savings are not guaranteed.',
        settingsApiTitle: 'API estimation (optional, costs auxiliary-model tokens)',
        settingsApiIntro: 'The default heuristics make no model call and cost no API tokens. API mode calls the auxiliary model once per new task, which costs tokens; failures and timeouts fall back to heuristics automatically.',
        estimatorLabel: 'Estimator',
        estimatorHeuristic: 'Heuristics (no model call, zero API tokens)',
        estimatorApi: 'API with heuristic fallback (uses auxiliary-model tokens)',
        modelNote: 'The model follows the existing Token Sense estimation picker on this page (for example the configured free GLM model). There are no separate Provider/Model fields to fill here.',
        advancedApi: 'Advanced API cost settings',
        apiTimeoutLabel: 'Timeout (ms)',
        apiMaxOutputLabel: 'Max output tokens',
        apiContextLabel: 'Recent messages in context',
        apiCapLabel: 'Estimate cap multiple (0 = no cap)',
        saveApi: 'Save API settings',
        saving: 'Saving…',
        apiSaved: 'API settings saved',
        modeSaved: 'Mode saved',
        saveFailed: 'Could not save. Check the settings and try again.',
        invalidApi: 'Check the numbers: timeout 500–60000 ms, max output 64–2048 tokens, context 0–20 messages, cap 0 or 1–10.',
        settingsLoading: 'Loading settings…',
        settingsUnavailable: 'This Host does not expose editable Token Sense settings. Confirm the plugin is enabled and check its configuration.',
        settingsReadonly: 'The current settings file is read-only; changes cannot be saved.',
        settingsMissing: 'The DSH settings form service is unavailable. Confirm that dsh-client-ui-settings is enabled.',
      },
    }

    function formatSeconds(value) {
      const seconds = Math.max(0, Math.floor(value))
      if (seconds < 60) return `${seconds}s`
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
      return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
    }

    const STYLE = `
.ts-ui-root {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  width: max-content;
  max-width: 100%;
  min-width: 0;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
}
.ts-ui-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}
.ts-ui-trigger:hover {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}
.ts-ui-trigger:focus-visible,
.ts-ui-action:focus-visible,
.ts-ui-submit:focus-visible,
.ts-ui-link:focus-visible,
.ts-ui-close:focus-visible,
.ts-ui-input:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.ts-ui-panel {
  box-sizing: border-box;
  position: fixed;
  z-index: 1000000;
  width: min(340px, calc(100vw - 24px));
  max-height: calc(100vh - 24px);
  overflow-y: auto;
  padding: 10px 12px 11px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: var(--dsw-elevation-soft);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 1.45;
}
.ts-ui-panel:focus {
  outline: none;
}
.ts-ui-panel.is-inline {
  position: static;
  z-index: auto;
  width: min(340px, calc(100vw - 48px));
  max-width: 100%;
  max-height: none;
  overflow-y: visible;
  box-shadow: none;
}
.ts-ui-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.ts-ui-headerActions {
  display: flex;
  align-items: center;
  gap: 2px;
}
.ts-ui-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
.ts-ui-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 17px;
  line-height: 1;
  cursor: pointer;
}
.ts-ui-close:hover {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}
.ts-ui-link {
  min-height: 24px;
  padding: 0 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.ts-ui-link:hover:not([aria-disabled='true']) {
  background: var(--dsw-alias-bg-layer-2);
}
.ts-ui-status {
  min-height: 18px;
  margin-top: 6px;
  color: var(--dsw-alias-label-primary);
  font-variant-numeric: tabular-nums;
}
.ts-ui-status.is-loading {
  color: var(--dsw-alias-label-secondary);
}
.ts-ui-live {
  margin-top: 8px;
  padding: 7px 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
  font-variant-numeric: tabular-nums;
}
.ts-ui-liveNext {
  margin-top: 3px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}
.ts-ui-modeRow {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.ts-ui-modeButtons {
  display: inline-flex;
  gap: 4px;
}
.ts-ui-mode {
  appearance: none;
  min-height: 26px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}
.ts-ui-mode:hover:not([aria-disabled='true']) {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}
.ts-ui-mode.is-active {
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary);
  font-weight: 600;
}
.ts-ui-mode[aria-disabled='true'] {
  opacity: 0.55;
  cursor: default;
}
.ts-ui-modeNote {
  margin-top: 6px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 1.4;
}
.ts-ui-modeValue {
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  font-weight: 500;
}
.ts-ui-actions,
.ts-ui-form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}
.ts-ui-action,
.ts-ui-submit {
  appearance: none;
  min-height: 28px;
  padding: 0 9px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.ts-ui-action:hover:not([aria-disabled='true']) {
  background: var(--dsw-alias-bg-layer-2);
}
.ts-ui-submit {
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary);
  font-weight: 500;
}
.ts-ui-submit:hover:not([aria-disabled='true']) {
  background: var(--dsw-alias-bg-layer-2);
}
.ts-ui-action[aria-disabled='true'],
.ts-ui-submit[aria-disabled='true'],
.ts-ui-link[aria-disabled='true'] {
  opacity: 0.55;
  cursor: default;
}
.ts-ui-caption {
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}
.ts-ui-input {
  box-sizing: border-box;
  width: 104px;
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
}
.ts-ui-input::placeholder {
  color: var(--dsw-alias-label-secondary);
  opacity: 1;
}
.ts-ui-input[readonly] {
  opacity: 0.55;
}
.ts-ui-number {
  width: 58px;
}
.ts-ui-unit {
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
}
.ts-ui-next {
  margin-top: 10px;
  padding-top: 8px;
  border-top: 1px dashed var(--dsw-alias-border-l1);
}
.ts-ui-hint {
  margin-top: 8px;
  color: var(--dsw-alias-label-secondary);
  font-size: 11px;
  line-height: 1.4;
}
.ts-ui-error {
  margin-top: 6px;
  color: var(--dsw-alias-state-error-primary);
  font-size: 11px;
  line-height: 1.4;
}
.ts-settings-root {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 16px;
  width: min(720px, 100%);
  padding: 20px;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.5;
}
.ts-settings-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}
.ts-settings-intro,
.ts-settings-hint {
  margin: 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.ts-settings-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
}
.ts-settings-section h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.ts-settings-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.ts-settings-field > span {
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
.ts-settings-input,
.ts-settings-select {
  box-sizing: border-box;
  width: 100%;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
}
.ts-settings-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.ts-settings-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.ts-settings-message {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.ts-settings-error {
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
}
.ts-settings-advanced {
  margin-top: 4px;
}
.ts-settings-advanced > summary {
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  margin-bottom: 8px;
}
@media (max-width: 560px) {
  .ts-settings-row { grid-template-columns: 1fr; }
}
`

    function ClockIcon() {
      return h('svg', {
        width: 14,
        height: 14,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': true,
        focusable: false,
      },
        h('circle', {
          cx: 8, cy: 8, r: 6.25,
          stroke: 'currentColor', strokeWidth: 1.5,
        }),
        h('path', {
          d: 'M8 4.5V8l2.5 1.5',
          stroke: 'currentColor', strokeWidth: 1.5,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
      )
    }

    return {
      inject: ['slots', 'remote', 'remote:commands', 'locale'],
      apply(ctx) {
        const locale = ctx.locale
        const registerLocale = () => {
          const disposeZh = locale.register(LOCALE_NS, 'zh', STRINGS.zh)
          const disposeEn = locale.register(LOCALE_NS, 'en', STRINGS.en)
          return () => {
            disposeZh()
            disposeEn()
          }
        }
        ctx.effect(registerLocale, 'token-sense: register UI locale')

        const t = locale.bind(LOCALE_NS)
        const subscribeLocale = listener => locale.subscribe(listener)
        const readUiLanguage = () => {
          const active = String(locale.getSnapshot().active ?? '').toLowerCase()
          return active.startsWith('zh') ? 'zh' : 'en'
        }

        const getService = name => {
          try {
            return typeof ctx.get === 'function' ? ctx.get(name) : undefined
          } catch {
            return undefined
          }
        }
        let remoteMounted = false
        function mountRemoteStatus() {
          if (remoteMounted) return
          remoteMounted = true
          try {
            const remote = getService('remote') ?? ctx.remote
            if (!remote || typeof remote.$mount !== 'function') {
              remoteMounted = false
              return
            }
            Promise.resolve(remote.$mount({ package: REMOTE_NAMESPACE, descriptors: REMOTE_DESCRIPTORS }))
              .catch(cause => {
                remoteMounted = false
                console.warn('token-sense: live status channel mount failed', cause)
              })
          } catch (cause) {
            remoteMounted = false
            console.warn('token-sense: live status channel mount threw', cause)
          }
        }
        function remoteNamespace() {
          for (const key of [`remote:${REMOTE_NAMESPACE}`, `remote.${REMOTE_NAMESPACE}`]) {
            const namespace = getService(key)
            if (namespace) return namespace
          }
          try {
            const remote = getService('remote') ?? ctx.remote
            return remote?.[REMOTE_NAMESPACE] ?? null
          } catch {
            return null
          }
        }
        async function readRemoteStatus(sessionId) {
          const namespace = remoteNamespace()
          if (!namespace) {
            mountRemoteStatus()
            return null
          }
          if (typeof namespace.status !== 'function') return null
          const response = await namespace.status({ sessionId })
          if (response && response.ok === true) return response.value ?? null
          if (response && response.ok === false) return null
          return response ?? null
        }
        function decodeStatusText(text) {
          const raw = String(text ?? '')
          const now = Date.now()
          const parse = (minutes, seconds) => (Number(minutes ?? 0) * 60 + Number(seconds ?? 0)) * 1000
          const zh = raw.match(/(剩余|已超时)\s+(?:(\d+)m\s+)?(\d+)s\s*\/\s*总预算\s+(?:(\d+)m\s+)?(\d+)s/)
          const en = raw.match(/(?:Overdue by ((?:\d+m\s+)?\d+s)|(?:(\d+)m\s+)?(\d+)s left)\s*\/\s*(?:(\d+)m\s+)?(\d+)s total budget/i)
          if (!zh && !en) return null
          const overdue = zh ? zh[1] === '已超时' : Boolean(en[1])
          const remainingMs = zh
            ? parse(zh[2], zh[3])
            : en[1] ? parse(en[1].match(/(\d+)m/)?.[1], en[1].match(/(\d+)s/)?.[1]) : parse(en[2], en[3])
          const budgetMs = zh ? parse(zh[4], zh[5]) : parse(en[4], en[5])
          const modeName = raw.match(/(?:当前模式：|Current mode: )\s*(温和|普通|激进|Gentle|Normal|Aggressive)/i)?.[1]?.toLowerCase()
          const mode = modeName === '温和' || modeName === 'gentle' ? 'gentle'
            : modeName === '激进' || modeName === 'aggressive' ? 'aggressive'
              : modeName === '普通' || modeName === 'normal' ? 'normal' : undefined
          if (!(budgetMs > 0) || !Number.isFinite(remainingMs)) return null
          return {
            active: true,
            budgetMs,
            startedAt: null,
            deadlineAt: now + (overdue ? -remainingMs : remainingMs),
            method: null,
            nextBudgetMs: null,
            mode,
            modeFactor: undefined,
            serverNow: now,
          }
        }
        /**
         * Read status through the optional native channel first, then through the
         * Host `/time-budget status` command. The command fallback uses only public
         * DSH command RPC and therefore works even when the Client assembly does
         * not mount this plugin's dynamic Remote contribution.
         */
        async function readLiveStatus(sessionId, lang, readingSince) {
          try {
            const native = await readRemoteStatus(sessionId)
            if (native && typeof native.budgetMs === 'number') return native
          } catch {
            // Native channel may be absent in the current Client composition.
          }
          let snapshot = null
          try {
            const envelope = await ctx.remote.commands.execute(sessionId, `/time-budget status --lang ${lang}`, [])
            const execution = envelope?.ok === true ? envelope.value : null
            const candidate = execution?.result?.snapshot
            if (candidate && typeof candidate === 'object') snapshot = candidate
            else snapshot = decodeStatusText(execution?.result?.text)
          } catch {
            // Try the native channel once more below on transient command failure.
          }
          return snapshot
        }
        mountRemoteStatus()

        function TimeBudgetControl(props) {
          const { sessionId } = props
          const lang = useSyncExternalStore(subscribeLocale, readUiLanguage, () => 'en')
          const panelId = useId()
          const [openFor, setOpenFor] = useState(null)
          const [live, setLive] = useState({ sessionId: null, value: null, receivedAt: 0, readingSince: 0 })
          const [error, setError] = useState('')
          const [busy, setBusy] = useState(false)
          const [minutes, setMinutes] = useState('5')
          const [seconds, setSeconds] = useState('0')
          const [nextMinutes, setNextMinutes] = useState('5')
          const [nextSeconds, setNextSeconds] = useState('0')
          const [panelPosition, setPanelPosition] = useState(null)
          const [, setTick] = useState(0)
          const requestRef = useRef(0)
          const mountedRef = useRef(true)
          const triggerRef = useRef(null)
          const panelRef = useRef(null)
          const isOpen = openFor === sessionId

          function measurePanel() {
            const trigger = triggerRef.current
            if (!trigger) return null
            const rect = trigger.getBoundingClientRect()
            const margin = 12
            const gap = 8
            const panelWidth = Math.min(340, window.innerWidth - margin * 2)
            const preferredLeft = rect.left + rect.width / 2 - panelWidth / 2
            const maxLeft = Math.max(margin, window.innerWidth - margin - panelWidth)
            return {
              left: Math.min(Math.max(margin, preferredLeft), maxLeft),
              bottom: window.innerHeight - rect.top + gap,
              maxHeight: Math.max(140, rect.top - gap - margin),
            }
          }

          function closePanel(restoreFocus = false) {
            requestRef.current++
            setOpenFor(null)
            setBusy(false)
            setError('')
            setPanelPosition(null)
            if (restoreFocus) triggerRef.current?.focus()
          }

          useEffect(() => {
            mountedRef.current = true
            return () => {
              mountedRef.current = false
            }
          }, [])

          // A session or language switch cancels any in-flight UI request.
          useEffect(() => {
            requestRef.current++
            setBusy(false)
            setError('')
          }, [sessionId, lang])

          // The trigger and the open panel both tick locally from the Host's
          // timestamps, so elapsed time updates continuously without polling a command.
          useEffect(() => {
            const timer = window.setInterval(() => setTick(value => value + 1), 250)
            return () => window.clearInterval(timer)
          }, [])

          useEffect(() => {
            if (!sessionId) return undefined
            let cancelled = false
            const refresh = async () => {
              const readingSince = Date.now()
              try {
                const value = await readLiveStatus(sessionId, lang, readingSince)
                if (!cancelled && mountedRef.current) {
                  if (value) setLive({ sessionId, value, receivedAt: Date.now(), readingSince: 0 })
                  else setLive(previous => previous.sessionId === sessionId && previous.value
                    ? previous
                    : { sessionId, value: null, receivedAt: 0, readingSince: previous.sessionId === sessionId && previous.readingSince ? previous.readingSince : readingSince })
                }
              } catch {
                if (!cancelled && mountedRef.current) setLive(previous => previous.readingSince === 0
                  ? { sessionId, value: null, receivedAt: 0, readingSince }
                  : previous)
              }
            }
            void refresh()
            const timer = window.setInterval(refresh, 1000)
            return () => {
              cancelled = true
              window.clearInterval(timer)
            }
          }, [sessionId, lang])

          // The panel is anchored above its trigger in the viewport, so its
          // expansion never changes the host composer dock's single-line row.
          useEffect(() => {
            if (!isOpen) return
            const update = () => setPanelPosition(measurePanel())
            const frame = window.requestAnimationFrame(update)
            window.addEventListener('resize', update)
            window.addEventListener('scroll', update, true)
            return () => {
              window.cancelAnimationFrame(frame)
              window.removeEventListener('resize', update)
              window.removeEventListener('scroll', update, true)
            }
          }, [isOpen])

          useEffect(() => {
            if (!isOpen) return
            const frame = window.requestAnimationFrame(() => panelRef.current?.focus())
            return () => window.cancelAnimationFrame(frame)
          }, [isOpen])

          useEffect(() => {
            if (!isOpen) return
            const onKeyDown = (event) => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              event.stopPropagation()
              event.stopImmediatePropagation()
              closePanel(true)
            }
            window.addEventListener('keydown', onKeyDown)
            return () => window.removeEventListener('keydown', onKeyDown)
          }, [isOpen])

          const run = async (line) => {
            const request = ++requestRef.current
            setBusy(true)
            setError('')
            try {
              const envelope = await ctx.remote.commands.execute(sessionId, line, [])
              if (!mountedRef.current || request !== requestRef.current) return
              if (envelope?.ok !== true) {
                console.warn('token-sense: time-budget UI command failed', envelope?.error)
                setError(t('errorGeneric'))
                return
              }
              const execution = envelope.value
              if (!execution) {
                console.warn('token-sense: time-budget command was not recognized')
                setError(t('errorGeneric'))
                return
              }
              const result = execution.result ?? {}
              if (result.kind === 'error') {
                setError(result.text || t('errorGeneric'))
                return
              }
              try {
                const value = await readLiveStatus(sessionId, lang, Date.now())
                if (mountedRef.current && request === requestRef.current && value) {
                  setLive({ sessionId, value, receivedAt: Date.now(), readingSince: 0 })
                }
              } catch {
                // The next poll retries reading the live status.
              }
            } catch (cause) {
              console.warn('token-sense: time-budget UI request threw', cause)
              if (mountedRef.current && request === requestRef.current) setError(t('errorGeneric'))
            } finally {
              if (mountedRef.current && request === requestRef.current) setBusy(false)
            }
          }

          if (!sessionId) return null

          const sameSession = live.sessionId === sessionId
          const data = sameSession ? live.value : null
          const readingSince = sameSession && data === null ? live.readingSince : 0
          const reading = data === null && (!sameSession || (readingSince > 0 && Date.now() - readingSince < 6000))
          const active = data?.active === true
          const mode = data?.mode === 'gentle' || data?.mode === 'normal' || data?.mode === 'aggressive'
            ? data.mode
            : 'normal'
          const modeText = t(mode === 'gentle' ? 'modeGentle' : mode === 'aggressive' ? 'modeAggressive' : 'modeNormal')
          const clock = data && typeof data.serverNow === 'number'
            ? data.serverNow + (Date.now() - live.receivedAt)
            : Date.now()
          let remainingMs = 0
          let overrunMs = 0
          if (active) {
            const signedRemainingMs = data.deadlineAt - clock
            remainingMs = Math.max(0, signedRemainingMs)
            overrunMs = Math.max(0, -signedRemainingMs)
          }
          const budgetText = active ? formatSeconds(data.budgetMs / 1000) : ''
          const remainingText = formatSeconds(remainingMs / 1000)
          const overrunText = formatSeconds(overrunMs / 1000)
          const nextSecondsValue = data && typeof data.nextBudgetMs === 'number' && data.nextBudgetMs > 0
            ? Math.round(data.nextBudgetMs / 1000)
            : null
          const nextText = nextSecondsValue === null ? t('notSet') : formatSeconds(nextSecondsValue)
          const liveText = active
            ? remainingMs > 0
              ? `${t('remainingLabel')} ${remainingText} / ${t('totalBudgetLabel')} ${budgetText}`
              : `${t('overdue')} ${overrunText} / ${t('totalBudgetLabel')} ${budgetText}`
            : data !== null ? t('noActive') : reading ? t('reading') : t('statusUnavailable')
          let triggerText = `${t('trigger')} · ${modeText}`
          if (active) {
            triggerText = remainingMs > 0
              ? `${t('remainingLabel')} ${remainingText} / ${t('totalBudgetLabel')} ${budgetText} · ${modeText}`
              : `${t('overdue')} ${overrunText} / ${t('totalBudgetLabel')} ${budgetText} · ${modeText}`
          }
          else if (data === null) triggerText = `${t('trigger')} · ${reading ? t('reading') : t('statusUnavailable')}`
          else if (nextSecondsValue !== null) triggerText = `${t('nextShort')} ${formatSeconds(nextSecondsValue)} · ${modeText}`
          const triggerTitle = data === null ? t('triggerTitle') : triggerText

          function partsOf(ms) {
            const total = Math.max(0, Math.round(ms / 1000))
            return { minutes: String(Math.floor(total / 60)), seconds: String(total % 60) }
          }

          const openPanel = () => {
            if (data?.active) {
              const parts = partsOf(data.budgetMs)
              setMinutes(parts.minutes)
              setSeconds(parts.seconds)
            }
            if (nextSecondsValue !== null) {
              const parts = partsOf(nextSecondsValue * 1000)
              setNextMinutes(parts.minutes)
              setNextSeconds(parts.seconds)
            }
            setOpenFor(sessionId)
            setError('')
            setPanelPosition(measurePanel())
          }
          const toggle = () => {
            if (isOpen) closePanel(true)
            else openPanel()
          }
          const act = (input) => {
            if (busy) return
            void run(`/time-budget ${input} --lang ${lang}`)
          }
          const parseParts = (minuteValue, secondValue) => {
            if (minuteValue === '' || secondValue === '') return null
            const mm = Number(minuteValue)
            const ss = Number(secondValue)
            if (!Number.isInteger(mm) || !Number.isInteger(ss) || mm < 0 || ss < 0 || ss > 59) return null
            const total = mm * 60 + ss
            return total >= 5 && total <= 86400 ? total : null
          }
          const submitCurrent = (event) => {
            event.preventDefault()
            if (busy) return
            const total = parseParts(minutes, seconds)
            if (total === null) {
              setError(t('invalidDuration'))
              return
            }
            act(`set ${total}s`)
          }
          const submitNext = (event) => {
            event.preventDefault()
            if (busy) return
            const total = parseParts(nextMinutes, nextSeconds)
            if (total === null) {
              setError(t('invalidDuration'))
              return
            }
            act(`next ${total}s`)
          }
          const numberInput = (id, value, setter, maximum) => h('input', {
            id,
            className: 'ts-ui-input ts-ui-number',
            type: 'number',
            inputMode: 'numeric',
            min: 0,
            max: maximum,
            step: 1,
            value,
            readOnly: busy,
            onChange: event => setter(event.target.value),
          })

          const usePortal = createPortal !== null && panelPosition !== null && typeof document !== 'undefined'
          const panel = h('section', {
            id: panelId,
            ref: panelRef,
            tabIndex: -1,
            className: `ts-ui-panel${usePortal ? '' : ' is-inline'}`,
            role: 'region',
            'aria-label': t('title'),
            'aria-busy': busy,
            style: usePortal && panelPosition !== null
              ? {
                  left: `${panelPosition.left}px`,
                  bottom: `${panelPosition.bottom}px`,
                  maxHeight: `${panelPosition.maxHeight}px`,
                }
              : undefined,
          },
            h('div', { className: 'ts-ui-header' },
              h('span', { className: 'ts-ui-title' }, t('title')),
              h('button', {
                type: 'button',
                className: 'ts-ui-close',
                onClick: () => closePanel(true),
                'aria-label': t('close'),
                title: t('close'),
              }, '×'),
            ),
            h('div', {
              className: 'ts-ui-live',
              role: 'status',
              'aria-live': 'polite',
            },
              h('div', null, liveText),
              h('div', { className: 'ts-ui-liveNext' }, `${t('nextTaskLabel')}: ${nextText}`),
            ),
            h('div', { className: 'ts-ui-modeRow' },
              h('span', { className: 'ts-ui-caption' }, t('modeLabel')),
              h('span', { className: 'ts-ui-modeValue' }, modeText),
            ),
            h('div', { className: 'ts-ui-modeNote' }, mode === 'aggressive' ? t('aggressiveWarning') : t('modeNote')),
            h('div', { className: 'ts-ui-actions' },
              h('button', {
                type: 'button', className: 'ts-ui-action', 'aria-disabled': busy,
                onClick: () => act('extend 1m'),
              }, t('extend1')),
              h('button', {
                type: 'button', className: 'ts-ui-action', 'aria-disabled': busy,
                onClick: () => act('extend 5m'),
              }, t('extend5')),
              h('button', {
                type: 'button', className: 'ts-ui-action', 'aria-disabled': busy,
                onClick: () => act('shorten 1m'),
              }, t('shorten1')),
            ),
            h('form', { className: 'ts-ui-form', onSubmit: submitCurrent },
              h('label', {
                className: 'ts-ui-caption',
                htmlFor: `${panelId}-minutes`,
              }, t('setLabel')),
              numberInput(`${panelId}-minutes`, minutes, setMinutes, 1440),
              h('span', { className: 'ts-ui-unit' }, t('minutes')),
              numberInput(`${panelId}-seconds`, seconds, setSeconds, 59),
              h('span', { className: 'ts-ui-unit' }, t('seconds')),
              h('button', {
                type: 'submit', className: 'ts-ui-submit', 'aria-disabled': busy,
              }, busy ? t('working') : t('apply')),
            ),
            h('form', { className: 'ts-ui-form ts-ui-next', onSubmit: submitNext },
              h('label', {
                className: 'ts-ui-caption',
                htmlFor: `${panelId}-next-minutes`,
              }, t('nextSetLabel')),
              numberInput(`${panelId}-next-minutes`, nextMinutes, setNextMinutes, 1440),
              h('span', { className: 'ts-ui-unit' }, t('minutes')),
              numberInput(`${panelId}-next-seconds`, nextSeconds, setNextSeconds, 59),
              h('span', { className: 'ts-ui-unit' }, t('seconds')),
              h('button', {
                type: 'submit', className: 'ts-ui-submit', 'aria-disabled': busy,
              }, busy ? t('working') : t('applyNext')),
            ),
            h('div', { className: 'ts-ui-hint' }, t('hint')),
            error ? h('div', { className: 'ts-ui-error', role: 'alert' }, error) : null,
          )

          return h('div', { className: 'ts-ui-root' },
            h('style', null, STYLE),
            h('button', {
              ref: triggerRef,
              type: 'button',
              className: 'ts-ui-trigger',
              onClick: toggle,
              'aria-expanded': isOpen,
              'aria-controls': isOpen ? panelId : undefined,
              title: triggerTitle,
            }, h(ClockIcon), h('span', null, triggerText)),
            isOpen ? (usePortal ? createPortal(panel, document.body) : panel) : null,
          )
        }

        function apiDraftFrom(value) {
          return {
            estimator: value?.estimator === 'api' ? 'api' : 'heuristic',
            apiTimeoutMs: String(value?.apiTimeoutMs ?? 8000),
            apiMaxOutputTokens: String(value?.apiMaxOutputTokens ?? 512),
            apiContextMessages: String(value?.apiContextMessages ?? 12),
            apiMaxHeuristicMultiple: String(value?.apiMaxHeuristicMultiple ?? 0),
          }
        }

        function TokenSenseSettings() {
          useSyncExternalStore(subscribeLocale, readUiLanguage, () => 'en')
          const [form, setForm] = useState(null)
          const [snapshot, setSnapshot] = useState(null)
          const [missing, setMissing] = useState(false)
          const [draft, setDraft] = useState(null)
          const [busy, setBusy] = useState('')
          const [message, setMessage] = useState('')
          const [error, setError] = useState('')

          useEffect(() => {
            const configForms = getService('configForms')
            if (!configForms || typeof configForms.get !== 'function') {
              setMissing(true)
              return undefined
            }
            const controller = configForms.get('token-sense')
            setForm(controller)
            setSnapshot(controller.getSnapshot())
            return controller.subscribe(() => setSnapshot(controller.getSnapshot()))
          }, [])

          const status = snapshot?.status
          const revision = snapshot?.revision
          useEffect(() => {
            if (status === 'ready' && snapshot?.value) setDraft(apiDraftFrom(snapshot.value))
          }, [status, revision])

          const value = snapshot?.value ?? {}
          const writable = snapshot?.writable === true && status === 'ready'
          const mode = value.mode === 'gentle' || value.mode === 'aggressive' ? value.mode : 'normal'
          const modeText = t(mode === 'gentle' ? 'modeGentle' : mode === 'aggressive' ? 'modeAggressive' : 'modeNormal')
          const modeHint = t(mode === 'gentle' ? 'modeGentleHint' : mode === 'aggressive' ? 'modeAggressiveHint' : 'modeNormalHint')

          const saveMode = async (name) => {
            if (!form || !writable || busy !== '') return
            setBusy('mode')
            setError('')
            setMessage('')
            try {
              const accepted = await form.set('mode', name)
              if (accepted) setMessage(t('modeSaved'))
              else setError(t('saveFailed'))
            } catch (cause) {
              console.warn('token-sense: saving mode failed', cause)
              setError(t('saveFailed'))
            } finally {
              setBusy('')
            }
          }

          const saveApi = async (event) => {
            event.preventDefault()
            if (!form || !writable || busy !== '' || !draft) return
            const integerIn = (raw, low, high) => {
              const text = String(raw ?? '').trim()
              if (text === '') return null
              const number = Number(text)
              return Number.isInteger(number) && number >= low && number <= high ? number : null
            }
            const timeout = integerIn(draft.apiTimeoutMs, 500, 60000)
            const maxOutput = integerIn(draft.apiMaxOutputTokens, 64, 2048)
            const context = integerIn(draft.apiContextMessages, 0, 20)
            const capText = String(draft.apiMaxHeuristicMultiple ?? '').trim()
            const cap = capText === '' ? NaN : Number(capText)
            const capValid = Number.isFinite(cap) && (cap === 0 || (cap >= 1 && cap <= 10))
            if (timeout === null || maxOutput === null || context === null || !capValid) {
              setError(t('invalidApi'))
              setMessage('')
              return
            }
            setBusy('api')
            setError('')
            setMessage('')
            try {
              const accepted = await form.mutate([
                { op: 'set', path: ['estimator'], value: draft.estimator === 'api' ? 'api' : 'heuristic' },
                { op: 'set', path: ['apiTimeoutMs'], value: timeout },
                { op: 'set', path: ['apiMaxOutputTokens'], value: maxOutput },
                { op: 'set', path: ['apiContextMessages'], value: context },
                { op: 'set', path: ['apiMaxHeuristicMultiple'], value: cap },
              ])
              if (accepted) setMessage(t('apiSaved'))
              else setError(t('saveFailed'))
            } catch (cause) {
              console.warn('token-sense: saving API settings failed', cause)
              setError(t('saveFailed'))
            } finally {
              setBusy('')
            }
          }

          const input = (key, type, placeholder) => h('input', {
            className: 'ts-settings-input',
            type,
            value: draft ? draft[key] : '',
            placeholder: placeholder ?? '',
            disabled: !writable || busy !== '',
            onChange: event => {
              const next = event.target.value
              setDraft(previous => ({ ...previous, [key]: next }))
            },
          })

          let content
          if (missing) {
            content = h('div', { className: 'ts-settings-error', role: 'alert' }, t('settingsMissing'))
          } else if (!snapshot || status === 'loading' || (status === 'ready' && !draft)) {
            content = h('div', { className: 'ts-settings-hint' }, t('settingsLoading'))
          } else if (status === 'unavailable') {
            content = h('div', { className: 'ts-settings-error', role: 'alert' }, t('settingsUnavailable'))
          } else {
            content = h('div', { className: 'ts-settings-root', 'aria-busy': busy !== '' },
              h('h2', { className: 'ts-settings-title' }, t('settingsTitle')),
              h('p', { className: 'ts-settings-intro' }, t('settingsIntro')),
              !writable ? h('div', { className: 'ts-settings-error', role: 'alert' }, t('settingsReadonly')) : null,
              h('section', { className: 'ts-settings-section' },
                h('h3', null, t('settingsMode')),
                h('p', { className: 'ts-settings-hint' }, t('settingsModeHint')),
                h('div', {
                  className: 'ts-ui-modeButtons',
                  role: 'group',
                  'aria-label': t('settingsMode'),
                },
                  ['gentle', 'normal', 'aggressive'].map(name => h('button', {
                    key: name,
                    type: 'button',
                    className: `ts-ui-mode${mode === name ? ' is-active' : ''}`,
                    'aria-pressed': mode === name,
                    disabled: !writable || busy !== '',
                    onClick: () => { void saveMode(name) },
                  }, t(name === 'gentle' ? 'modeGentle' : name === 'aggressive' ? 'modeAggressive' : 'modeNormal'))),
                ),
                h('p', { className: 'ts-settings-hint' }, mode === 'aggressive' ? t('modeAggressiveHint') : modeHint),
              ),
                h('form', { className: 'ts-settings-section', onSubmit: saveApi },
                  h('h3', null, t('settingsApiTitle')),
                  h('p', { className: 'ts-settings-hint' }, t('settingsApiIntro')),
                h('label', { className: 'ts-settings-field' },
                  h('span', null, t('estimatorLabel')),
                  h('select', {
                    className: 'ts-settings-select',
                    value: draft.estimator,
                    disabled: !writable || busy !== '',
                    onChange: event => setDraft(previous => ({ ...previous, estimator: event.target.value })),
                  },
                    h('option', { value: 'heuristic' }, t('estimatorHeuristic')),
                    h('option', { value: 'api' }, t('estimatorApi')),
                  ),
                ),
                h('p', { className: 'ts-settings-hint' }, t('modelNote')),
                h('details', { className: 'ts-settings-advanced' },
                  h('summary', null, t('advancedApi')),
                  h('div', { className: 'ts-settings-row' },
                    h('label', { className: 'ts-settings-field' },
                      h('span', null, t('apiTimeoutLabel')),
                      input('apiTimeoutMs', 'number'),
                    ),
                    h('label', { className: 'ts-settings-field' },
                      h('span', null, t('apiMaxOutputLabel')),
                      input('apiMaxOutputTokens', 'number'),
                    ),
                  ),
                  h('div', { className: 'ts-settings-row' },
                    h('label', { className: 'ts-settings-field' },
                      h('span', null, t('apiContextLabel')),
                      input('apiContextMessages', 'number'),
                    ),
                    h('label', { className: 'ts-settings-field' },
                      h('span', null, t('apiCapLabel')),
                      input('apiMaxHeuristicMultiple', 'number'),
                    ),
                  ),
                ),
                h('div', { className: 'ts-settings-actions' },
                  h('button', {
                    type: 'submit',
                    className: 'ts-ui-submit',
                    disabled: !writable || busy !== '',
                  }, busy === 'api' ? t('saving') : t('saveApi')),
                  h('span', { className: 'ts-settings-message', role: 'status', 'aria-live': 'polite' },
                    busy !== '' ? t('saving') : message),
                ),
                error ? h('div', { className: 'ts-settings-error', role: 'alert' }, error) : null,
              ),
            )
          }
          return h('div', null, h('style', null, STYLE), content)
        }

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'token-sense-time-budget',
          order: 30,
          label: 'Token Sense time budget',
        }, TimeBudgetControl))
        try {
          // One place for every Token Sense preference: the plugin page already
          // hosts the auxiliary-model picker, so mode, API estimation, and the
          // advanced cost fields live together there for all supported DSH versions.
          ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
            name: 'plugins.bundle.config',
            key: 'dsh-token-sense',
            locale: LOCALE_NS,
          }, TokenSenseSettings))
        } catch (cause) {
          // Older DSH clients may not declare this slot yet; the budget panel
          // and Host defaults keep working.
          console.warn('token-sense: plugin configuration page unavailable', cause)
        }
      },
    }
  },
})
