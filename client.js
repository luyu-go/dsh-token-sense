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
    const STRINGS = {
      zh: {
        trigger: '时间预算',
        triggerTitle: '打开时间预算控制',
        title: '调整当前任务时间',
        refresh: '查看当前预算',
        refreshTitle: '读取当前时间预算',
        close: '关闭时间预算面板',
        hint: '只调整当前任务；结果会显示在这里，并在下一次模型调用时告知主 AI。',
        extend1: '+1 分钟',
        extend5: '+5 分钟',
        shorten1: '-1 分钟',
        clear: '取消限制',
        setLabel: '设定为',
        placeholder: '例如 5m、300s、1h',
        apply: '设置',
        working: '处理中…',
        errorGeneric: '时间预算调整失败，请稍后重试。',
        emptyDuration: '请输入时间，例如 5m 或 90s。',
      },
      en: {
        trigger: 'Time budget',
        triggerTitle: 'Open time budget controls',
        title: "Adjust this task's time",
        refresh: 'View budget',
        refreshTitle: 'Read the current time budget',
        close: 'Close time budget panel',
        hint: 'Applies to this task only. Results appear here and are reported to the agent on its next model call.',
        extend1: '+1 min',
        extend5: '+5 min',
        shorten1: '-1 min',
        clear: 'Clear limit',
        setLabel: 'Set to',
        placeholder: 'e.g. 5m, 300s, 1h',
        apply: 'Set',
        working: 'Working…',
        errorGeneric: 'Could not update the time budget. Try again.',
        emptyDuration: 'Enter a duration such as 5m or 90s.',
      },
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

        function TimeBudgetControl(props) {
          const { sessionId } = props
          const lang = useSyncExternalStore(subscribeLocale, readUiLanguage, () => 'en')
          const panelId = useId()
          const [openFor, setOpenFor] = useState(null)
          const [status, setStatus] = useState({ sessionId: null, text: '' })
          const [error, setError] = useState('')
          const [busy, setBusy] = useState(false)
          const [custom, setCustom] = useState('5m')
          const [panelPosition, setPanelPosition] = useState(null)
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
            setStatus({ sessionId: null, text: '' })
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
            setStatus(previous =>
              previous.sessionId === null && previous.text === '' ? previous : { sessionId: null, text: '' })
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

          // Opening or switching the panel stays side-effect free: every
          // /time-budget execution logs a visible command row in Chat, so only
          // explicit user actions below run a command and return fresh status.
          const run = async (line) => {
            const request = ++requestRef.current
            setBusy(true)
            setError('')
            setStatus({ sessionId: null, text: '' })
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
              setStatus({ sessionId, text: result.text || '' })
            } catch (cause) {
              console.warn('token-sense: time-budget UI request threw', cause)
              if (mountedRef.current && request === requestRef.current) setError(t('errorGeneric'))
            } finally {
              if (mountedRef.current && request === requestRef.current) setBusy(false)
            }
          }

          if (!sessionId) return null

          const openPanel = () => {
            setOpenFor(sessionId)
            setError('')
            setStatus({ sessionId: null, text: '' })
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
          const submitCustom = (event) => {
            event.preventDefault()
            if (busy) return
            const value = custom.trim()
            if (value === '') {
              setError(t('emptyDuration'))
              return
            }
            act(`set ${value}`)
          }
          const currentStatus = status.sessionId === sessionId ? status.text : ''
          const statusText = busy ? t('working') : currentStatus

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
              h('div', { className: 'ts-ui-headerActions' },
                h('button', {
                  type: 'button',
                  className: 'ts-ui-link',
                  onClick: () => act('status'),
                  'aria-disabled': busy,
                  title: t('refreshTitle'),
                }, t('refresh')),
                h('button', {
                  type: 'button',
                  className: 'ts-ui-close',
                  onClick: () => closePanel(true),
                  'aria-label': t('close'),
                  title: t('close'),
                }, '×'),
              ),
            ),
            statusText ? h('div', {
              className: `ts-ui-status${busy ? ' is-loading' : ''}`,
              role: 'status',
              'aria-live': 'polite',
            }, statusText) : null,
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
              h('button', {
                type: 'button', className: 'ts-ui-action', 'aria-disabled': busy,
                onClick: () => act('clear'),
              }, t('clear')),
            ),
            h('form', { className: 'ts-ui-form', onSubmit: submitCustom },
              h('label', { className: 'ts-ui-caption', htmlFor: `${panelId}-duration` }, t('setLabel')),
              h('input', {
                id: `${panelId}-duration`,
                className: 'ts-ui-input',
                type: 'text',
                inputMode: 'text',
                value: custom,
                placeholder: t('placeholder'),
                maxLength: 24,
                readOnly: busy,
                autoComplete: 'off',
                spellCheck: false,
                onChange: event => setCustom(event.target.value),
              }),
              h('button', {
                type: 'submit', className: 'ts-ui-submit', 'aria-disabled': busy,
              }, busy ? t('working') : t('apply')),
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
              title: t('triggerTitle'),
            }, h(ClockIcon), h('span', null, t('trigger'))),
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
