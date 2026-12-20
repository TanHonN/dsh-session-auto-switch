import { MANUAL_SHORTCUT_ID, shortcutBindingProblem } from './shortcuts.js'

const SHORTCUT_STYLES = `
.dsas-shortcut { container-type: inline-size; }
.dsas-shortcut-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, 1fr); align-items: center; gap: 8px; min-height: 36px; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; }
.dsas-shortcut-row[data-recording] { border-color: var(--dsw-alias-brand-primary); }
.dsas-shortcut-keys { display: flex; justify-content: center; align-items: center; flex-wrap: wrap; gap: 4px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsas-shortcut-keys kbd { padding: 2px 5px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 5px; font: inherit; }
.dsas-shortcut-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 4px; }
.dsas-shortcut-control { display: inline-block; padding: 3px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: transparent; color: inherit; font: inherit; font-size: 12px; cursor: pointer; }
.dsas-shortcut-control:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.dsas-shortcut-control:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsas-shortcut-control:disabled { opacity: .55; cursor: default; }
.dsas-shortcut-record { color: var(--dsw-alias-brand-primary); }
.dsas-shortcut-more { position: relative; }
.dsas-shortcut-more > summary { display: block; list-style: none; }
.dsas-shortcut-more > summary::-webkit-details-marker { display: none; }
.dsas-shortcut-menu { position: absolute; z-index: 1; right: 0; top: calc(100% + 4px); display: grid; gap: 4px; padding: 4px; min-width: max-content; border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; background: var(--dsw-alias-bg-layer-2); }
@container (max-width: 430px) {
  .dsas-shortcut-row { grid-template-columns: minmax(0, 1fr) auto; }
  .dsas-shortcut-keys { grid-column: 1 / -1; grid-row: 2; justify-content: flex-start; }
}
`

const MODIFIER_KEY = /^(Control|Alt|Shift|Meta)(Left|Right)$/u
const modifiersOf = event => [event.ctrlKey && 'control', event.altKey && 'alt',
  event.shiftKey && 'shift', event.metaKey && 'meta'].filter(Boolean)
const MODIFIER_NAMES = { Control: 'control', Alt: 'alt', Shift: 'shift', Meta: 'meta' }
const MODIFIER_ORDER = ['control', 'alt', 'shift', 'meta']
const modifierOf = code => MODIFIER_NAMES[code.match(MODIFIER_KEY)?.[1]]

function activeModifiers(held, event) {
  const active = new Set([...held].map(modifierOf))
  for (const modifier of modifiersOf(event ?? {})) active.add(modifier)
  return MODIFIER_ORDER.filter(modifier => active.has(modifier))
}

/** Convert focused recorder events into a released physical combination. */
export function createShortcutCapture({ supportsPair, allowCommandDeadKey, capture, reject }) {
  const held = new Set()
  const heldModifiers = new Set()
  let pending = null
  let deadKey = false
  const reset = () => { held.clear(); heldModifiers.clear(); pending = null; deadKey = false }
  return {
    reset,
    down(event) {
      const composing = event.isComposing || event.keyCode === 229 || event.getModifierState?.('AltGraph')
      const commandDeadKey = allowCommandDeadKey && event.code === 'KeyN' && event.metaKey && event.altKey
        && !event.ctrlKey && !event.shiftKey
      if (composing) { reset(); return false }
      if (event.key === 'Dead' && !commandDeadKey) { reset(); deadKey = true; return false }
      if (deadKey && !MODIFIER_KEY.test(event.code)) { deadKey = false; return false }
      if (modifierOf(event.code) !== undefined) {
        heldModifiers.add(event.code)
        // Modifiers may be pressed after a regular key; keep that overlap if released first.
        if (pending !== null) pending.modifiers = activeModifiers(heldModifiers, event)
        return true
      }
      if (event.code === 'Tab' && !event.ctrlKey && !event.altKey && !event.metaKey) return false
      if (event.repeat) return true
      if (held.size === 0) pending = { code: event.code, modifiers: activeModifiers(heldModifiers, event) }
      else if (supportsPair && held.size === 1 && pending !== null && !held.has(event.code)) {
        pending = { ...pending, secondCode: event.code, modifiers: activeModifiers(heldModifiers, event) }
      } else {
        pending = null
        reject(supportsPair ? 'shortcutTooManyKeys' : 'shortcutOneKey')
      }
      held.add(event.code)
      return true
    },
    up(event) {
      const modifier = modifierOf(event.code)
      if (modifier !== undefined) {
        const wasHeld = heldModifiers.delete(event.code)
        const metaReleased = modifier === 'meta' && pending?.modifiers.includes('meta')
          && ![...heldModifiers].some(code => modifierOf(code) === 'meta')
        if (!wasHeld && !metaReleased) return false
        if (metaReleased) {
          const binding = pending
          pending = null
          held.clear()
          if (binding !== null) capture(binding)
        }
        return true
      }
      if (!held.delete(event.code)) return false
      const binding = pending
      pending = null
      if (binding !== null) capture(binding)
      return true
    },
  }
}

export function createShortcutSettings(React) {
  const h = React.createElement
  const consume = event => { event.preventDefault(); event.stopPropagation() }

  function ShortcutRecorder({ service, onCapture, onError, busy, error, descriptionId, t }) {
    const element = React.useRef(null)
    const handlers = React.useRef(null)
    const [nativeState, setNativeState] = React.useState(service.runtime === 'desktop' ? 'waiting' : 'ready')
    React.useLayoutEffect(() => { handlers.current = { onCapture, onError } })
    const [input] = React.useState(() => createShortcutCapture({
      supportsPair: service.runtime === 'desktop' && ['macos', 'windows'].includes(service.platform),
      allowCommandDeadKey: service.runtime === 'web' && service.platform === 'macos',
      capture: binding => handlers.current.onCapture(binding),
      reject: key => handlers.current.onError(key),
    }))
    React.useEffect(() => {
      element.current?.focus({ preventScroll: true })
      globalThis.addEventListener?.('blur', input.reset)
      return () => globalThis.removeEventListener?.('blur', input.reset)
    }, [input])
    React.useEffect(() => {
      if (service.runtime !== 'desktop') return
      let active = true
      void service.recording(true).then(() => {
        if (active) setNativeState('ready')
      }, () => {
        if (active) { setNativeState('failed'); handlers.current.onError('shortcutNativeFailed') }
      })
      return () => {
        active = false
        void service.recording(false).catch(() => { /* The owning window may have closed. */ })
      }
    }, [service])

    return h('button', {
      type: 'button', ref: element, className: 'dsas-shortcut-control dsas-shortcut-record',
      'aria-disabled': busy || nativeState !== 'ready',
      'aria-invalid': error || undefined,
      'aria-describedby': descriptionId,
      onBlur: input.reset,
      onCompositionStart: input.reset,
      onKeyDown: event => {
        const key = event.nativeEvent ?? event
        if (busy || nativeState !== 'ready') {
          if (key.code !== 'Tab') consume(event)
        } else if (input.down(key)) consume(event)
      },
      onKeyUp: event => { if (input.up(event.nativeEvent ?? event)) consume(event) },
    }, busy ? t('saving') : t(nativeState === 'waiting' ? 'shortcutPreparing'
      : nativeState === 'failed' ? 'shortcutNotRecording' : 'shortcutPress'))
  }

  return function ShortcutSettings({ service, useShortcutCatalog, useShortcutConfig, useFixedShortcuts,
    shortcutId = MANUAL_SHORTCUT_ID, titleKey = 'shortcutTitle', hintKey = 'shortcutHint', t }) {
    const config = useShortcutConfig(value => value)
    const catalog = useShortcutCatalog(value => value)
    const fixed = useFixedShortcuts(value => value)
    const target = catalog.find(row => row.id === shortcutId)
    const [record, setRecord] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    const [feedback, setFeedback] = React.useState(null)
    const descriptionId = React.useId()
    const writing = React.useRef(false)
    const activeRecord = React.useRef(null)
    const mainButton = React.useRef(null)
    const moreMenu = React.useRef(null)
    const refocus = React.useRef(false)
    React.useLayoutEffect(() => {
      if (record === null && refocus.current) {
        refocus.current = false
        mainButton.current?.focus({ preventScroll: true })
      }
    }, [record])

    const ready = config.status === 'ready' && target !== undefined
    React.useLayoutEffect(() => {
      if (!ready && record !== null) {
        activeRecord.current = null
        setRecord(null)
      }
    }, [ready, record])
    const bindingProblem = target && shortcutBindingProblem(target, catalog, fixed, t, shortcutId)
    const keys = config.status === 'loading' || bindingProblem ? [] : target?.keys ?? []
    const endRecord = (session, returnFocus) => {
      if (session === null || activeRecord.current !== session) return
      activeRecord.current = null
      refocus.current = returnFocus
      setRecord(null)
    }
    const cancel = returnFocus => {
      endRecord(record, returnFocus)
      if (!writing.current) setFeedback(null)
    }
    const report = key => setFeedback({ text: t(key), error: true })
    const save = async (operation, revision, fromRecording = false) => {
      if (!ready || writing.current) return
      writing.current = true
      setBusy(true)
      setFeedback(null)
      try {
        const result = await service.edit({ id: shortcutId, ...operation }, revision)
        if (result.status === 'saved') {
          if (fromRecording) endRecord(record, true)
          setFeedback({ text: t('shortcutSaved'), error: false })
        } else if (result.status === 'conflict') {
          setFeedback({ text: shortcutBindingProblem(result, catalog, fixed, t, shortcutId) ?? t('shortcutConflict'), error: true })
        } else if (result.status === 'stale' || result.status === 'not-ready' || result.status === 'unreadable') {
          if (fromRecording) endRecord(record, true)
          report(result.status === 'stale' ? 'shortcutStale' : 'shortcutUnavailable')
        } else report('shortcutWriteFailed')
      } catch {
        report('shortcutWriteFailed')
      } finally {
        writing.current = false
        setBusy(false)
      }
    }
    const capture = binding => {
      if (writing.current || !ready || record === null || activeRecord.current !== record) return
      if (record.revision !== config.revision) {
        endRecord(record, true)
        report('shortcutStale')
        return
      }
      let described
      try { described = service.describeBinding(binding) } catch { report('shortcutIssue.unsupported-key'); return }
      const problem = shortcutBindingProblem(described, catalog, fixed, t, shortcutId)
      if (problem !== null) { setFeedback({ text: problem, error: true }); return }
      return save({ type: 'set', binding }, record.revision, true)
    }
    const menuAction = operation => {
      if (moreMenu.current) {
        moreMenu.current.open = false
        mainButton.current?.focus({ preventScroll: true })
      }
      return save(operation, config.revision)
    }
    const inRecorder = record !== null && ready
    const message = feedback?.text ?? (config.status === 'loading' ? t('shortcutLoading')
      : !ready ? t('shortcutUnavailable') : bindingProblem)
    return h('div', { className: 'dsas-shortcut' },
      h('style', null, SHORTCUT_STYLES),
      h('div', {
        className: 'dsas-shortcut-row', role: 'group', 'aria-label': t(titleKey),
        'aria-busy': busy,
        'data-recording': inRecorder || undefined,
        onKeyDownCapture: event => {
          const key = event.nativeEvent ?? event
          if (key.key !== 'Escape' || key.isComposing || key.keyCode === 229 || modifiersOf(key).length > 0) return
          const menu = moreMenu.current
          if (!inRecorder && !menu?.open) return
          consume(event)
          if (key.repeat) return
          if (inRecorder) {
            if (!writing.current) cancel(true)
          } else {
            menu.open = false
            menu.firstElementChild?.focus({ preventScroll: true })
          }
        },
        onBlur: inRecorder ? event => {
          if (!event.relatedTarget?.nodeType || !event.currentTarget.contains(event.relatedTarget)) cancel(false)
        } : undefined,
      },
      h('span', { className: 'dsas-setting-title' }, t(titleKey)),
      h('div', { className: 'dsas-shortcut-keys' }, inRecorder
        ? h(ShortcutRecorder, { service, onCapture: capture, onError: report, busy, error: feedback?.error,
          descriptionId, t })
        : keys.length ? keys.map((key, index) => key === '+'
          ? h('span', { key: index, 'aria-hidden': true }, key) : h('kbd', { key: index }, key)) : t('shortcutUnset')),
      h('div', { className: 'dsas-shortcut-actions' }, inRecorder
        ? h('button', { type: 'button', className: 'dsas-shortcut-control', disabled: busy, onClick: () => cancel(true) }, t('shortcutCancel'))
        : h(React.Fragment, null,
          h('button', {
            type: 'button', ref: mainButton, className: 'dsas-shortcut-control', disabled: !ready, 'aria-disabled': busy || !ready,
            onClick: () => {
              if (!ready || writing.current) return
              setFeedback(null)
              activeRecord.current = { revision: config.revision }
              setRecord(activeRecord.current)
            },
          }, t(keys.length ? 'shortcutChange' : 'shortcutRecord')),
          ready && (target.binding !== null || target.modified) ? h('details', {
            className: 'dsas-shortcut-more', ref: moreMenu,
            onBlur: event => {
              if (!event.relatedTarget?.nodeType || !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
            },
          },
            h('summary', { className: 'dsas-shortcut-control', 'aria-label': t('shortcutMore') }, '···'),
            h('div', { className: 'dsas-shortcut-menu' },
              h('button', { type: 'button', className: 'dsas-shortcut-control', disabled: busy || target.binding === null,
                onClick: () => menuAction({ type: 'set', binding: null }) }, t('shortcutClear')),
              h('button', { type: 'button', className: 'dsas-shortcut-control', disabled: busy || !target.modified,
                onClick: () => menuAction({ type: 'reset' }) }, t('shortcutReset')))) : null))),
      h('p', null, t(hintKey)),
      h('p', { id: descriptionId, role: 'status', className: feedback?.error || (!feedback && bindingProblem) ? 'dsas-settings-error' : undefined },
        message ?? (inRecorder ? t('shortcutRecordHint') : null)))
  }
}
