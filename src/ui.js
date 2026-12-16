import { createShortcutSettings } from './shortcut-settings.js'
import { getCueTiming } from './switch-cue.js'

export const UI_STYLES = `
.dsas-session-switch-button {
  box-sizing: border-box;
  flex: none;
  width: 26px;
  height: 28px;
  display: inline-grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-brand-primary);
  cursor: pointer;
}
.dsas-session-switch-button:hover:not(:disabled) {
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-bg-layer-2);
}
.dsas-session-switch-button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsas-session-switch-button:disabled { color: var(--dsw-alias-state-idle-primary); cursor: default; }
.dsas-session-switch-button svg { width: 16px; height: 16px; }
.dsas-settings { display: grid; gap: 20px; color: var(--dsw-alias-label-primary); }
.dsas-settings h2 { margin: 0; font-size: 14px; font-weight: 600; }
.dsas-settings p { margin: 4px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }
.dsas-settings-group { display: grid; }
.dsas-setting-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 58px; padding: 10px 0; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsas-setting-copy { min-width: 0; }
.dsas-setting-title { font-size: 13px; font-weight: 500; }
.dsas-switch { width: 36px; height: 21px; flex: 0 0 auto; position: relative; border: 0; border-radius: 99px; background: var(--dsw-alias-bg-layer-2); cursor: pointer; }
.dsas-switch[aria-checked="true"] { background: var(--dsw-alias-brand-primary); }
.dsas-switch::after { content: ""; box-sizing: border-box; position: absolute; top: 3px; left: 3px; width: 15px; height: 15px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 50%; background: var(--dsw-alias-bg-layer-2); transition: transform 120ms ease; }
.dsas-switch[aria-checked="true"]::after { transform: translateX(15px); }
.dsas-order { display: flex; flex-wrap: wrap; gap: 8px; padding: 0; border: 0; }
.dsas-order legend { margin-bottom: 10px; font-size: 13px; font-weight: 500; }
.dsas-order-option { display: flex; align-items: flex-start; gap: 8px; min-width: 150px; flex: 1 1 150px; padding: 11px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 6px; cursor: pointer; }
.dsas-order-option:has(input:checked) { border-color: var(--dsw-alias-brand-primary); }
.dsas-order-option input { margin: 2px 0 0; accent-color: var(--dsw-alias-brand-primary); }
.dsas-order-option strong { display: block; font-size: 12px; font-weight: 500; }
.dsas-order-option small { display: block; margin-top: 4px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.4; }
.dsas-settings-footer { display: flex; align-items: center; justify-content: flex-end; gap: 12px; padding-top: 16px; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsas-settings-error { margin-right: auto !important; color: var(--dsw-alias-state-error-primary) !important; }
.dsas-save { min-height: 32px; padding: 0 14px; border: 0; border-radius: 6px; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-layer-2); cursor: pointer; }
.dsas-save:disabled { opacity: .5; cursor: default; }
`

const DEFAULT_SETTINGS = { showButton: true, autoJump: true, showSwitchCue: true, targetOrder: 'recent' }
const SETTING_FIELDS = [...Object.keys(DEFAULT_SETTINGS), 'switchSpeed']

export function createUiComponents(React) {
  const h = React.createElement
  const ShortcutSettings = createShortcutSettings(React)

  function SessionSwitchButton({ sessionId, useShowButton, useCandidate, switchSession, t }) {
    const shown = useShowButton(value => value !== false)
    const selection = useCandidate(value => value)
    if (!shown) return null
    const available = selection?.sessionId === sessionId && typeof selection.targetId === 'string'
    const label = available ? t('switchSession') : t('noCandidate')
    return h(React.Fragment, null,
      h('style', null, UI_STYLES),
      h('button', {
        type: 'button',
        className: 'dsas-session-switch-button',
        title: label,
        'aria-label': label,
        disabled: !available,
        onClick: () => { if (available) switchSession(sessionId) },
      }, h('svg', {
        viewBox: '0 0 24 24',
        fill: 'none',
        'aria-hidden': true,
        focusable: false,
      },
      h('path', {
        d: 'M9 4.5h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-5l-3 2v-2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
      h('path', {
        d: 'M1.5 10.5h7m-3-3 3 3-3 3',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))))
  }

  function SettingsPage({ view, useSettings, mutateSettings, shortcutService,
    useShortcutConfig, useShortcutCatalog, useFixedShortcuts, t }) {
    const snapshot = useSettings(value => value)
    const [edit, setEdit] = React.useState(null)
    const [saving, setSaving] = React.useState(false)
    const [failed, setFailed] = React.useState(false)
    const savingRef = React.useRef(false)

    if (view !== 'page') return null
    if (snapshot.status === 'loading') {
      return h(React.Fragment, null,
        h('style', null, UI_STYLES),
        h('p', { role: 'status' }, t('loading')))
    }
    if (snapshot.status !== 'ready' || snapshot.value === undefined) {
      return h(React.Fragment, null,
        h('style', null, UI_STYLES),
        h('p', { role: 'status' }, t('unavailable')))
    }

    // Untouched fields follow the Host; edited fields retain the revision at which the draft began.
    const accepted = { ...DEFAULT_SETTINGS, ...snapshot.value, switchSpeed: getCueTiming(snapshot.value.switchSpeed).speed }
    const draft = { ...accepted, ...edit?.changes }
    const changedFields = SETTING_FIELDS.filter(field => draft[field] !== accepted[field])
    const disabled = !snapshot.writable || typeof snapshot.revision !== 'number' || saving
    const setField = (field, value) => {
      if (disabled || savingRef.current) return
      setFailed(false)
      setEdit(current => {
        const changes = { ...current?.changes }
        if (value === accepted[field]) delete changes[field]
        else changes[field] = value
        return Object.keys(changes).length === 0 ? null : {
          revision: current?.revision ?? snapshot.revision,
          retry: current?.retry ?? false,
          changes,
        }
      })
    }
    const toggle = field => h('div', { className: 'dsas-setting-row', key: field },
      h('div', { className: 'dsas-setting-copy' },
        h('div', { className: 'dsas-setting-title' }, t(field)),
        h('p', null, t(`${field}Hint`))),
      h('button', {
        type: 'button',
        className: 'dsas-switch',
        role: 'switch',
        'aria-checked': draft[field],
        'aria-label': t(field),
        disabled,
        onClick: () => setField(field, !draft[field]),
      }))

    const save = async () => {
      if (disabled || savingRef.current || !edit || !changedFields.length) return
      const operations = changedFields.map(field => ({ op: 'set', path: [field], value: draft[field] }))
      // A refusal refreshes the form. Only a new Save gesture retries against the visible revision.
      const revision = edit.retry ? snapshot.revision : edit.revision
      savingRef.current = true
      setSaving(true)
      setFailed(false)
      let saved = false
      try {
        saved = await mutateSettings(operations, revision)
      } catch {
        // Transport failures, like Host refusals, leave the draft available for retry.
      } finally {
        if (saved) setEdit(null)
        else {
          setEdit({ ...edit, retry: true })
          setFailed(true)
        }
        savingRef.current = false
        setSaving(false)
      }
    }

    const choiceOption = (field, value, title, hint) => h('label', {
      className: 'dsas-order-option',
      key: `${field}-${value}`,
    },
    h('input', {
      type: 'radio',
      name: `dsh-session-auto-switch-${field}`,
      value,
      checked: draft[field] === value,
      disabled,
      onChange: () => setField(field, value),
    }),
    h('span', null,
      h('strong', null, t(title)),
      h('small', null, t(hint))))

    return h(React.Fragment, null,
      h('style', null, UI_STYLES),
      h('section', { className: 'dsas-settings' },
        h('header', null,
          h('h2', null, t('settingsHeading')),
          h('p', null, t('settingsDescription'))),
        h('div', { className: 'dsas-settings-group' },
          toggle('showButton'), toggle('autoJump'), toggle('showSwitchCue')),
        h('fieldset', { className: 'dsas-order' },
          h('legend', null, t('switchSpeed')),
          choiceOption('switchSpeed', 'fast', 'fast', 'fastHint'),
          choiceOption('switchSpeed', 'slow', 'slow', 'slowHint')),
        shortcutService ? h(ShortcutSettings, { service: shortcutService, useShortcutConfig, useShortcutCatalog, useFixedShortcuts, t }) : null,
        h('fieldset', { className: 'dsas-order' },
          h('legend', null, t('targetOrder')),
          choiceOption('targetOrder', 'recent', 'recent', 'recentHint'),
          choiceOption('targetOrder', 'oldest', 'oldest', 'oldestHint')),
        h('footer', { className: 'dsas-settings-footer' },
          failed ? h('p', { className: 'dsas-settings-error', role: 'status' }, t('saveFailed')) : null,
          !snapshot.writable ? h('p', { role: 'status' }, t('readOnly')) : null,
          h('button', {
            type: 'button',
            className: 'dsas-save',
            disabled: disabled || !changedFields.length,
            onClick: save,
          }, saving ? t('saving') : t('save')))))
  }

  return { SessionSwitchButton, SettingsPage }
}
