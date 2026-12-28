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
        usedShort: '用时',
        nextShort: '下一任务',
        budgetLabel: '预算',
        usedLabel: '已用',
        remainingLabel: '剩余',
        timeHintReached: '已到时间提示',
        noActive: '当前没有进行中的时间预算。',
        nextTaskLabel: '下一任务预设',
        notSet: '未设置',
        modeLabel: '模式',
        modeGentle: '温和',
        modeNormal: '普通',
        modeAggressive: '激进',
        modeNote: '模式只影响之后的新任务；当前任务可用下方按钮调整。',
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
        hint: '当前时间与已用时间会自动刷新；下一任务预设只会在新任务开始时生效。',
      },
      en: {
        trigger: 'Time budget',
        triggerTitle: 'Open time budget controls',
        title: 'Time budget',
        close: 'Close time budget panel',
        currentLabel: 'Current task',
        usedShort: 'Used',
        nextShort: 'Next task',
        budgetLabel: 'Budget',
        usedLabel: 'Used',
        remainingLabel: 'Left',
        timeHintReached: 'Time hint reached',
        noActive: 'No active time budget.',
        nextTaskLabel: 'Next-task preset',
        notSet: 'Not set',
        modeLabel: 'Mode',
        modeGentle: 'Gentle',
        modeNormal: 'Normal',
        modeAggressive: 'Aggressive',
        modeNote: 'The mode applies to new tasks; use the controls below to adjust the current one.',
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
        hint: 'Current and elapsed time refresh automatically. The next-task preset applies only when a new task starts.',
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
        async function readLiveStatus(sessionId) {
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
        mountRemoteStatus()

        function TimeBudgetControl(props) {
          const { sessionId } = props
          const lang = useSyncExternalStore(subscribeLocale, readUiLanguage, () => 'en')
          const panelId = useId()
          const [openFor, setOpenFor] = useState(null)
          const [live, setLive] = useState({ sessionId: null, value: null, receivedAt: 0 })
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
              try {
                const value = await readLiveStatus(sessionId)
                if (!cancelled && mountedRef.current && value) {
                  setLive({ sessionId, value, receivedAt: Date.now() })
                }
              } catch {
                // A transient status-channel failure must not break the control;
                // the next poll retries and explicit commands still work.
              }
            }
            void refresh()
            const timer = window.setInterval(refresh, 1000)
            return () => {
              cancelled = true
              window.clearInterval(timer)
            }
          }, [sessionId])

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
                const value = await readLiveStatus(sessionId)
                if (mountedRef.current && request === requestRef.current && value) {
                  setLive({ sessionId, value, receivedAt: Date.now() })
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

          const data = live.sessionId === sessionId ? live.value : null
          const active = data?.active === true
          const mode = data?.mode === 'gentle' || data?.mode === 'normal' || data?.mode === 'aggressive'
            ? data.mode
            : 'normal'
          const modeText = t(mode === 'gentle' ? 'modeGentle' : mode === 'aggressive' ? 'modeAggressive' : 'modeNormal')
          const clock = data && typeof data.serverNow === 'number'
            ? data.serverNow + (Date.now() - live.receivedAt)
            : Date.now()
          let usedMs = 0
          let remainingMs = 0
          if (active) {
            usedMs = Math.max(0, clock - data.startedAt)
            remainingMs = Math.max(0, data.deadlineAt - clock)
          }
          const budgetText = active ? formatSeconds(data.budgetMs / 1000) : ''
          const usedText = formatSeconds(usedMs / 1000)
          const remainingText = formatSeconds(remainingMs / 1000)
          const nextSecondsValue = data && typeof data.nextBudgetMs === 'number' && data.nextBudgetMs > 0
            ? Math.round(data.nextBudgetMs / 1000)
            : null
          const nextText = nextSecondsValue === null ? t('notSet') : formatSeconds(nextSecondsValue)
          const liveText = active
            ? `${t('budgetLabel')} ${budgetText} · ${t('usedLabel')} ${usedText} · ${remainingMs > 0 ? `${t('remainingLabel')} ${remainingText}` : t('timeHintReached')}`
            : t('noActive')
          let triggerText = `${t('trigger')} · ${modeText}`
          if (active) triggerText = `${t('usedShort')} ${usedText} · ${t('budgetLabel')} ${budgetText} · ${modeText}`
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
              h('div', {
                className: 'ts-ui-modeButtons',
                role: 'group',
                'aria-label': t('modeLabel'),
              },
                ['gentle', 'normal', 'aggressive'].map(name => h('button', {
                  key: name,
                  type: 'button',
                  className: `ts-ui-mode${mode === name ? ' is-active' : ''}`,
                  'aria-pressed': mode === name,
                  'aria-disabled': busy,
                  onClick: () => act(`mode ${name}`),
                }, t(name === 'gentle' ? 'modeGentle' : name === 'aggressive' ? 'modeAggressive' : 'modeNormal')))
              ),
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

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'token-sense-time-budget',
          order: 30,
          label: 'Token Sense time budget',
        }, TimeBudgetControl))
      },
    }
  },
})
