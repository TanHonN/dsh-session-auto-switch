import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (typeof manifest.name !== 'string' || manifest.name.length === 0) {
  throw new Error('package.json must declare a non-empty package name')
}

const modules = [
  ['src/candidate-policy.js', []],
  ['src/resource-cleanup.js', []],
  ['src/snapshot-store.js', []],
  ['src/switch-cue.js', ["import { createSnapshotStore } from './snapshot-store.js'\n"]],
  ['src/coordinator.js', [
    "import { isQuestionInteraction, mainViewSessionId, selectCandidate } from './candidate-policy.js'\n",
    "import { releaseResources, rollbackResources } from './resource-cleanup.js'\n",
    "import { createSnapshotStore } from './snapshot-store.js'\n",
    "import { createCueTimeline, getCueTiming, REDUCED_MOTION_QUERY } from './switch-cue.js'\n",
  ]],
  ['src/locales.js', []],
  ['src/shortcuts.js', []],
  ['src/shortcut-settings.js', ["import { MANUAL_SHORTCUT_ID, shortcutBindingProblem } from './shortcuts.js'\n"]],
  ['src/ui.js', [
    "import { createShortcutSettings } from './shortcut-settings.js'\n",
    "import { MANUAL_SHORTCUT_ID, PAUSE_SHORTCUT_ID } from './shortcuts.js'\n",
    "import { getCueTiming } from './switch-cue.js'\n",
  ]],
  ['src/plugin.js', [
    "import { installCoordinator } from './coordinator.js'\n",
    "import { en, zh } from './locales.js'\n",
    "import { releaseResources, rollbackResources } from './resource-cleanup.js'\n",
    "import { registerManualShortcut, registerPauseShortcut } from './shortcuts.js'\n",
    "import { createSwitchCueComponents } from './switch-cue.js'\n",
    "import { createUiComponents } from './ui.js'\n",
  ]],
]

const source = []
for (const [path, imports] of modules) {
  let code = await readFile(join(root, path), 'utf8')
  code = code.replace(/\r\n/g, '\n')
  for (const declaration of imports) {
    if (!code.includes(declaration)) throw new Error(`Expected import not found in ${path}`)
    code = code.replace(declaration, '')
  }
  code = code.replace(/^export /gm, '')
  if (/^\s*(?:import|export)\s/mu.test(code)) {
    throw new Error(`Unsupported module syntax in ${path}; update the explicit bundle inputs`)
  }
  source.push(`// ${path}\n${code.trim()}`)
}

const bundle = `window.__ModuleLoader__.load({
  id: ${JSON.stringify(manifest.name)},
  factory(require) {
    const React = require('react')
${source.map(code => code.split('\n').map(line => line ? `    ${line}` : '').join('\n')).join('\n\n')}
    return createPlugin(React, ${JSON.stringify(manifest.name)})
  },
})
`

const outputDirectory = join(root, 'dist')
await mkdir(outputDirectory, { recursive: true })
await writeFile(join(outputDirectory, 'client.js'), bundle)
