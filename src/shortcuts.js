export const MANUAL_SHORTCUT_ID = 'sessionAutoSwitch.manual'

const DESKTOP_BINDING = { code: 'KeyJ', modifiers: ['control'] }
const WEB_BINDING = { code: 'KeyJ', modifiers: ['primary', 'alt', 'shift'] }
const MANUAL_DEFAULTS = {
  'desktop:macos': DESKTOP_BINDING,
  'desktop:windows': DESKTOP_BINDING,
  'web:macos': WEB_BINDING,
  'web:windows': WEB_BINDING,
}

/** The registry checks defaults across profiles before accepting a command. */
export function registerManualShortcut(shortcuts, t, resolveManualSwitch) {
  const defaults = { ...MANUAL_DEFAULTS }
  const regions = ['page', 'editable']
  for (;;) {
    try {
      return shortcuts.register({
        id: MANUAL_SHORTCUT_ID,
        label: () => t('shortcutTitle'),
        aliases: ['manual session switch', 'jump to pending session', 'jump to unread session'],
        defaults,
        regions,
        modals: [],
        resolve(context) {
          // Native Desktop bindings can reach resolve even when a modal or terminal owns input.
          if (context.modal !== null || !regions.includes(context.region)) return { status: 'pass' }
          const run = resolveManualSwitch()
          return run === null ? { status: 'pass' } : { status: 'handled', run }
        },
      })
    } catch (error) {
      // An already registered command owns this default. Retry without that profile, not with another key.
      const message = error?.message ?? ''
      const profile = message.match(/\(([^()]+)\)$/u)?.[1]
      if (!message.startsWith(`Conflicting shortcut defaults: ${MANUAL_SHORTCUT_ID} and `)
        || !Object.hasOwn(defaults, profile)) throw error
      delete defaults[profile]
    }
  }
}

export function shortcutBindingProblem(result, catalog, fixedCatalog, t) {
  if (result.issue) return t(`shortcutIssue.${result.issue}`)
  const conflicts = (result.conflicts ?? []).filter(id => id !== MANUAL_SHORTCUT_ID)
  if (conflicts.length === 0) return null
  const names = conflicts.map(id => catalog.find(row => row.id === id)?.label
    ?? fixedCatalog.find(row => row.id === id)?.label ?? id)
  return `${t('shortcutConflict')} ${names.join(', ')}`
}
