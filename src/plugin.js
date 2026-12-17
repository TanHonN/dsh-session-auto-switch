import { installCoordinator } from './coordinator.js'
import { en, zh } from './locales.js'
import { releaseResources, rollbackResources } from './resource-cleanup.js'
import { registerManualShortcut } from './shortcuts.js'
import { createSwitchCueComponents } from './switch-cue.js'
import { createUiComponents } from './ui.js'

const LOCALE_NAMESPACE = 'dsh.sessionAutoSwitch'
const CONFIG_ENTRY_ID = 'dsh-session-auto-switch'

export function createPlugin(React, bundleId, motionPlatform) {
  const { SessionSwitchButton, SettingsPage } = createUiComponents(React)
  const { InputCue, SidebarCue } = createSwitchCueComponents(React)
  return {
    inject: ['sessions', 'workspaces', 'uiSession', 'uiSession.sessionStatus', 'uiWorkspace', 'slots', 'locale', 'configForms', 'shortcuts'],
    apply(ctx, config) {
      ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, { en, zh }), 'dsh-session-auto-switch: dictionaries')

      const navigation = installCoordinator(ctx, config, motionPlatform)
      const configForm = ctx.configForms.get(CONFIG_ENTRY_ID)
      ctx.effect(() => {
        const releases = []
        const releaseSlots = () => releaseResources(releases)
        const register = (spec, component) => {
          releases.push(ctx.slots.inject(spec.name, () => ctx.slots.register(spec, component)))
        }
        const registerCue = (name, id, order, component) => register({
          name, id, order, inject: () => ({ cue: navigation.switchCue }),
        }, component)
        try {
          releases.push(registerManualShortcut(ctx.shortcuts, ctx.locale.bind(LOCALE_NAMESPACE), navigation.resolveManualSwitch))
          register({
            name: 'conversation.input.right',
            id: 'dsh-session-auto-switch-button',
            order: 80,
            locale: LOCALE_NAMESPACE,
            inject: () => ({
              hooks: { showButton: config.showButton, candidate: navigation.manualTarget },
              switchSession: navigation.switchManually,
            }),
          }, SessionSwitchButton)
          registerCue('conversation.input.overlay', 'dsh-session-auto-switch-input-cue', 70, InputCue)
          registerCue('sidebar.session.row.trailing', 'dsh-session-auto-switch-row-cue', 90, SidebarCue)
          register({
            name: 'plugins.bundle.config',
            key: bundleId,
            locale: LOCALE_NAMESPACE,
            inject: () => ({
              hooks: {
                settings: configForm,
                shortcutConfig: ctx.shortcuts.config,
                shortcutCatalog: ctx.shortcuts.catalog,
                fixedShortcuts: ctx.shortcuts.fixedCatalog,
              },
              shortcutService: ctx.shortcuts,
              mutateSettings: (ops, revision) => configForm.mutate(ops, revision),
            }),
          }, SettingsPage)
        } catch (error) {
          rollbackResources(releaseSlots, error)
        }
        return releaseSlots
      }, 'dsh-session-auto-switch: shortcuts and slots')
    },
  }
}
