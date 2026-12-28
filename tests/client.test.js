import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { selectCandidate } from '../src/candidate-policy.js'
import { createPlugin } from '../src/plugin.js'
import { createShortcutCapture, createShortcutSettings } from '../src/shortcut-settings.js'
import { MANUAL_SHORTCUT_ID, PAUSE_SHORTCUT_ID, registerManualShortcut } from '../src/shortcuts.js'
import { getCueTiming, REDUCED_MOTION_QUERY } from '../src/switch-cue.js'
import { createUiComponents } from '../src/ui.js'

const ENTRY_ID = 'dsh-session-auto-switch'
const PACKAGE_NAME = 'dsh-session-auto-switch'
const SWITCH_BUTTON_ID = `${ENTRY_ID}-button`
const SLOW_PREVIEW_MS = 700
const SLOW_FADE_MS = 900
const SPEED_OPTIONS = [
  { speed: 'fast', riseMs: 300, holdMs: 0, fadeMs: 550, fadeEasing: 'ease-out' },
  { speed: 'slow', riseMs: 400, holdMs: 300, fadeMs: SLOW_FADE_MS, fadeEasing: 'ease-in-out' },
]

function session(id, options = {}) {
  return {
    id,
    blank: false,
    updatedAt: 1,
    retainedBy: { mainView: 0 },
    ...options,
  }
}

function status(running, completionUnread = false, pendingInteraction = undefined) {
  return { running, completionUnread, pendingInteraction }
}

function approval(sessionId, key, answerable = true) {
  return { sessionId, key, kind: 'approval', answerable }
}

function question(sessionId, key, { kind = 'question', review, ...card } = {}) {
  const source = observable({ state: 'open', channel: 'waterfall', closed: false, ...card })
  return { sessionId, key, kind, review, ...source }
}

function createReact() {
  const state = []
  let hookIndex = 0
  return {
    Fragment: 'fragment',
    beginRender() { hookIndex = 0 },
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children }
    },
    useState(initial) {
      const index = hookIndex++
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial
      return [state[index], next => {
        state[index] = typeof next === 'function' ? next(state[index]) : next
      }]
    },
    useRef(initial) {
      const index = hookIndex++
      if (!(index in state)) state[index] = { current: initial }
      return state[index]
    },
    useId() { return 'test-description' },
    useLayoutEffect() {},
    useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot() },
  }
}

function render(react, component, props) {
  react.beginRender()
  return component(props)
}

function findAll(node, predicate, results = []) {
  if (node === null || typeof node !== 'object') return results
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, results)
    return results
  }
  if (predicate(node)) results.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, results)
  return results
}

test('selection waits for both list and reading baselines', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate')
  const statuses = new Map([
    ['main', status(true)],
    ['candidate', status(false, true)],
  ])

  assert.equal(selectCandidate({ phase: 'pending', ids: ['main', 'candidate'], byId: { main, candidate } }, statuses, true), null)
  assert.equal(selectCandidate({ phase: 'ready', ids: ['main', 'candidate'], byId: { main, candidate } }, statuses, false), null)
})

test('automatic selection requires a running main-view session', () => {
  const candidate = session('candidate')
  const list = { phase: 'ready', ids: ['candidate'], byId: { candidate } }
  assert.equal(selectCandidate(list, new Map([['candidate', status(false, true)]]), true), null)

  const main = session('main', { retainedBy: { mainView: 1 } })
  const withMain = { phase: 'ready', ids: ['main', 'candidate'], byId: { main, candidate } }
  assert.equal(selectCandidate(withMain, new Map([
    ['main', status(undefined)],
    ['candidate', status(false, true)],
  ]), true), null)
  assert.equal(selectCandidate(withMain, new Map([
    ['main', status(false)],
    ['candidate', status(false, true)],
  ]), true), null)
})

test('manual selection does not require the main-view session to be running', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate')
  const list = { phase: 'ready', ids: ['main', 'candidate'], byId: { main, candidate } }
  const statuses = new Map([['main', status(false)], ['candidate', status(false, true)]])

  assert.equal(selectCandidate(list, statuses, true, { requireRunningCurrent: false })?.targetId, 'candidate')
})

test('archived pending requests and unread completions are excluded in both selection modes', () => {
  const rows = [
    session('main', { retainedBy: { mainView: 1 } }),
    session('archived-approval', { updatedAt: 30 }),
    session('archived-unread', { updatedAt: 20 }),
    session('available-unread', { updatedAt: 10 }),
  ]
  const list = {
    phase: 'ready', ids: rows.map(row => row.id), byId: Object.fromEntries(rows.map(row => [row.id, row])),
  }
  const statuses = new Map([
    ['main', status(true)],
    ['archived-approval', status(undefined, false, approval('archived-approval', 'a1'))],
    ['archived-unread', status(false, true)],
    ['available-unread', status(false, true)],
  ])
  const archivedSessionIds = new Set(['archived-approval', 'archived-unread'])

  for (const requireRunningCurrent of [true, false]) {
    assert.equal(selectCandidate(list, statuses, true, { requireRunningCurrent, archivedSessionIds })?.targetId, 'available-unread')
  }
})

test('selection sorts recent or farthest by update time with stable id tie-break', () => {
  const main = session('main', { retainedBy: { mainView: 1 }, updatedAt: 1 })
  const older = session('older', { updatedAt: 10 })
  const newestB = session('newest-b', { updatedAt: 20 })
  const newestA = session('newest-a', { updatedAt: 20 })
  const retainedFallback = session('fallback', { updatedAt: 999 })
  const rows = [main, older, newestB, newestA]
  const list = {
    phase: 'ready',
    ids: rows.map(row => row.id),
    byId: Object.fromEntries([...rows, retainedFallback].map(row => [row.id, row])),
  }
  const statuses = new Map([...rows, retainedFallback]
    .map(row => [row.id, status(row.id === 'main', row.id !== 'main')]))

  assert.equal(selectCandidate(list, statuses, true)?.targetId, 'newest-a')
  assert.equal(selectCandidate(list, statuses, true, { targetOrder: 'oldest' })?.targetId, 'older')
})

test('non-waiting targets still require known stopped state and an unread completion', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidates = [
    session('blank', { blank: true, updatedAt: 100 }),
    session('active', { updatedAt: 90 }),
    session('unknown', { updatedAt: 80 }),
    session('read', { updatedAt: 70 }),
    session('unready', { updatedAt: 60 }),
    session('subagent', { origin: 'subagent', updatedAt: 50 }),
    session('side', { origin: 'side', updatedAt: 40 }),
  ]
  const statuses = new Map([
    ['main', status(true)],
    ['blank', status(true, false, approval('blank', 'a1'))],
    ['active', status(true, true)],
    ['unknown', status(undefined, true)],
    ['read', status(false, false)],
    ['unready', status(false, true, { kind: 'approval' })],
    ['subagent', status(true, false, question('subagent', 'q1'))],
    ['side', status(false, true, approval('side', 'a2'))],
  ])
  const list = {
    phase: 'ready',
    ids: ['main', ...candidates.map(row => row.id)],
    byId: Object.fromEntries([main, ...candidates].map(row => [row.id, row])),
  }

  assert.equal(selectCandidate(list, statuses, true), null)
})

test('live questions and approvals outrank unread completions in either sort order', () => {
  const rows = [
    session('main', { retainedBy: { mainView: 1 } }),
    session('completed-old', { updatedAt: 1 }),
    session('approval', { updatedAt: 2 }),
    session('plan', { updatedAt: 3 }),
    session('completed-recent', { updatedAt: 4 }),
  ]
  const list = {
    phase: 'ready', ids: rows.map(row => row.id), byId: Object.fromEntries(rows.map(row => [row.id, row])),
  }
  const statuses = new Map([
    ['main', status(true)],
    ['completed-old', status(false, true)],
    ['approval', status(undefined, false, approval('approval', 'a1'))],
    ['plan', status(true, false, question('plan', 'p1', { kind: 'plan-review' }))],
    ['completed-recent', status(false, true)],
  ])

  assert.equal(selectCandidate(list, statuses, true)?.targetId, 'plan')
  assert.equal(selectCandidate(list, statuses, true, { targetOrder: 'oldest' })?.targetId, 'approval')
})

test('question reviews, continued questions and settled approvals are not live waiting targets', () => {
  const rows = [
    session('main', { retainedBy: { mainView: 1 } }),
    session('unread', { updatedAt: 1 }),
    session('reviewed', { updatedAt: 20 }),
    session('continued', { updatedAt: 30 }),
    session('settled', { updatedAt: 40 }),
  ]
  const list = {
    phase: 'ready', ids: rows.map(row => row.id), byId: Object.fromEntries(rows.map(row => [row.id, row])),
  }
  const statuses = new Map([
    ['main', status(true)],
    ['unread', status(false, true)],
    ['reviewed', status(false, false, question('reviewed', 'q1', { review: [], channel: 'none' }))],
    ['continued', status(true, false, question('continued', 'q2', { state: 'continued', channel: 'rpc' }))],
    ['settled', status(true, false, approval('settled', 'a1', false))],
  ])

  assert.equal(selectCandidate(list, statuses, true)?.targetId, 'unread')
})

function observable(value) {
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    setSnapshot(next) {
      value = next
      for (const listener of [...listeners]) listener()
    },
    listenerCount: () => listeners.size,
  }
}

function configRef(value) {
  const source = observable(value)
  return {
    get: source.getSnapshot,
    subscribe: source.subscribe,
    set: source.setSnapshot,
    listenerCount: source.listenerCount,
  }
}

function configForm(value = {
  showButton: true, autoJump: true, showSwitchCue: true, pauseControlEnabled: true, switchSpeed: 'slow', targetOrder: 'recent',
}) {
  const source = observable({
    status: 'ready',
    value,
    base: undefined,
    user: undefined,
    revision: 7,
    writable: true,
  })
  const mutations = []
  return {
    source,
    mutations,
    getSnapshot: source.getSnapshot,
    subscribe: source.subscribe,
    async mutate(ops, revision) {
      mutations.push({ ops, revision })
      return true
    },
  }
}

function workspaceSnapshot(archivedSessionIds = [], phase = 'ready', state = 'idle') {
  return { phase, state, archivedSessionIds }
}

function createContext({ list, statuses, readingReady, workspace = workspaceSnapshot(), configValues = {} }) {
  const listStore = observable(list)
  const workspaceStore = observable(workspace)
  const statusStore = observable(statuses)
  const readyStore = observable(readingReady)
  const config = {
    showButton: configRef(configValues.showButton ?? true),
    autoJump: configRef(configValues.autoJump ?? true),
    showSwitchCue: configRef(configValues.showSwitchCue ?? true),
    pauseControlEnabled: configRef(configValues.pauseControlEnabled ?? true),
    switchSpeed: configRef(configValues.switchSpeed),
    targetOrder: configRef(configValues.targetOrder ?? 'recent'),
  }
  const cleanups = []
  const navigations = []
  const slotEntries = []
  const registeredSlots = []
  const settingsForm = configForm()
  const configFormRequests = []
  const shortcutCommands = new Map()
  const selectMain = id => {
    const byId = { ...listStore.getSnapshot().byId }
    for (const [rowId, row] of Object.entries(byId)) {
      byId[rowId] = {
        ...row,
        retainedBy: { ...row.retainedBy, mainView: rowId === id ? 1 : 0 },
      }
    }
    listStore.setSnapshot({ ...listStore.getSnapshot(), byId })
  }
  const ctx = {
    sessions: { list: listStore },
    workspaces: { list: workspaceStore },
    uiSession: { sessionStatus: Object.assign(statusStore, { readingReady: readyStore }) },
    uiWorkspace: {
      openSession(id) {
        navigations.push(id)
        selectMain(id)
      },
    },
    configForms: {
      get(entryId) {
        configFormRequests.push(entryId)
        return settingsForm
      },
    },
    locale: {
      bind: () => key => key,
      register(namespace, dictionaries) {
        slotEntries.push({ namespace, dictionaries })
        return () => {}
      },
    },
    shortcuts: {
      catalog: observable([]),
      config: observable({ status: 'ready', revision: 'initial' }),
      fixedCatalog: observable([]),
      register(command) {
        shortcutCommands.set(command.id, command)
        return () => shortcutCommands.delete(command.id)
      },
    },
    slots: {
      inject(name, register) {
        const cleanup = register()
        slotEntries.push({ name })
        return () => { if (typeof cleanup === 'function') cleanup() }
      },
      register(spec, component) {
        const entry = { spec, component }
        registeredSlots.push(entry)
        return () => {
          const index = registeredSlots.indexOf(entry)
          if (index >= 0) registeredSlots.splice(index, 1)
        }
      },
    },
    effect(register) {
      cleanups.push(register())
    },
  }
  return {
    ctx, config, cleanups, listStore, workspaceStore, statusStore, readyStore, navigations, registeredSlots, selectMain,
    settingsForm, configFormRequests, shortcutCommands,
  }
}

function createTestPlugin(platform) {
  const react = createReact()
  return { plugin: createPlugin(react, PACKAGE_NAME, platform), react }
}

function dispose(setup) {
  for (const cleanup of setup.cleanups.reverse()) cleanup?.()
}

test('coordinator startup waits for both baselines and then auto-navigates', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate', { updatedAt: 10 })
  const setup = createContext({
    list: { phase: 'pending', ids: ['main', 'candidate'], byId: { main, candidate } },
    statuses: new Map([['main', status(true)], ['candidate', status(false, true)]]),
    readingReady: false,
  })
  const clock = createMotionClock()
  const { plugin } = createTestPlugin(clock)

  plugin.apply(setup.ctx, setup.config)
  assert.deepEqual(setup.navigations, [])
  setup.listStore.setSnapshot({ ...setup.listStore.getSnapshot(), phase: 'ready' })
  assert.deepEqual(setup.navigations, [])
  setup.readyStore.setSnapshot(true)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate'])
  dispose(setup)
})

test('both navigation modes wait for the archive baseline and respect it when it arrives', t => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const archived = session('archived', { updatedAt: 20 })
  const available = session('available', { updatedAt: 10 })
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'archived', 'available'], byId: { main, archived, available } },
    statuses: new Map([['main', status(true)], ['archived', status(false, true)], ['available', status(false, true)]]),
    readingReady: true,
    workspace: workspaceSnapshot([], 'pending', 'loading'),
  })
  t.after(() => dispose(setup))
  const clock = createMotionClock()
  const { plugin } = createTestPlugin(clock)

  plugin.apply(setup.ctx, setup.config)
  assert.deepEqual(setup.navigations, [])
  const manual = setup.registeredSlots.find(entry => entry.spec.id === SWITCH_BUTTON_ID).spec.inject()
  assert.equal(manual.switchSession('main'), false)
  setup.workspaceStore.setSnapshot(workspaceSnapshot(['archived']))
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['available'])
})

test('a previously loaded archive set is not used while the Workspace stream is reconnecting', t => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const target = session('target')
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'target'], byId: { main, target } },
    statuses: new Map([['main', status(true)], ['target', status(false, true)]]),
    readingReady: true,
    workspace: workspaceSnapshot([], 'ready', 'loading'),
  })
  t.after(() => dispose(setup))
  const clock = createMotionClock()
  const { plugin } = createTestPlugin(clock)

  plugin.apply(setup.ctx, setup.config)
  const manual = setup.registeredSlots.find(entry => entry.spec.id === SWITCH_BUTTON_ID).spec.inject()
  assert.equal(manual.switchSession('main'), false)
  assert.deepEqual(setup.navigations, [])
  setup.workspaceStore.setSnapshot(workspaceSnapshot(['target']))
  assert.equal(manual.switchSession('main'), false)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, [])
  setup.workspaceStore.setSnapshot(workspaceSnapshot())
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['target'])
})

test('coordinator opens a question when its live channel attaches to the same card', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate')
  const unread = session('unread')
  const card = question('candidate', 'q1', { channel: 'none' })
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'candidate', 'unread'], byId: { main, candidate, unread } },
    statuses: new Map([['main', status(true)], ['candidate', status(true, false, card)]]),
    readingReady: true,
  })
  const clock = createMotionClock()
  const { plugin } = createTestPlugin(clock)

  plugin.apply(setup.ctx, setup.config)
  assert.deepEqual(setup.navigations, [])
  assert.equal(card.listenerCount(), 1)
  card.setSnapshot({ ...card.getSnapshot(), channel: 'waterfall' })
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate'])
  setup.statusStore.setSnapshot(new Map([
    ['main', status(true)], ['candidate', status(true, false, card)], ['unread', status(false, true)],
  ]))
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate'])
  card.setSnapshot({ ...card.getSnapshot(), state: 'continued', channel: 'rpc' })
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate', 'unread'])
  setup.statusStore.setSnapshot(new Map([['main', status(true)], ['candidate', status(true)]]))
  assert.equal(card.listenerCount(), 0)
  const replacement = question('candidate', 'q2')
  setup.statusStore.setSnapshot(new Map([['main', status(true)], ['candidate', status(true, false, replacement)]]))
  assert.equal(replacement.listenerCount(), 1)
  dispose(setup)
  assert.equal(replacement.listenerCount(), 0)
})

test('a running main-view request prevents automatic switching but not manual navigation', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate')
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'candidate'], byId: { main, candidate } },
    statuses: new Map([
      ['main', status(true, false, approval('main', 'a1'))],
      ['candidate', status(true, false, question('candidate', 'q1'))],
    ]),
    readingReady: true,
  })
  const clock = createMotionClock()
  const { plugin } = createTestPlugin(clock)

  plugin.apply(setup.ctx, setup.config)
  const navigation = setup.registeredSlots.find(slot => slot.spec.id === SWITCH_BUTTON_ID)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, [])
  assert.equal(navigation.spec.inject().switchSession('main'), true)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate'])
  dispose(setup)
})

test('the same request cannot auto-navigate again even if republished, but a new request can', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate')
  const completed = session('completed')
  const card = question('candidate', 'q1')
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'candidate', 'completed'], byId: { main, candidate, completed } },
    statuses: new Map([['main', status(true)], ['candidate', status(true, false, card)], ['completed', status(false)]]),
    readingReady: true,
  })
  const clock = createMotionClock()
  const { plugin } = createTestPlugin(clock)
  const publish = (pending, completedUnread = false) => setup.statusStore.setSnapshot(new Map([
    ['main', status(true)],
    ['candidate', completedUnread ? status(false, true, pending) : status(true, false, pending)],
    ['completed', status(false, completedUnread)],
  ]))

  plugin.apply(setup.ctx, setup.config)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate'])
  setup.selectMain('main')
  assert.deepEqual(setup.navigations, ['candidate'])
  publish(undefined)
  publish(question('candidate', 'q1'), true)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate', 'completed'])

  const navigation = setup.registeredSlots.find(slot => slot.spec.id === SWITCH_BUTTON_ID)
  assert.equal(navigation.spec.inject().switchSession('completed'), true)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate', 'completed', 'candidate'])
  publish(question('candidate', 'q1'))
  setup.selectMain('main')
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate', 'completed', 'candidate'])
  publish(question('candidate', 'q2'))
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate', 'completed', 'candidate', 'candidate'])
  dispose(setup)
})

test('automatic switching can be disabled while manual selection remains available', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate', { updatedAt: 10 })
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'candidate'], byId: { main, candidate } },
    statuses: new Map([['main', status(true)], ['candidate', status(false, true)]]),
    readingReady: true,
    configValues: { autoJump: false },
  })
  const clock = createMotionClock()
  const { plugin } = createTestPlugin(clock)

  plugin.apply(setup.ctx, setup.config)
  const navigation = setup.registeredSlots.find(slot => slot.spec.id === SWITCH_BUTTON_ID)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, [])
  assert.deepEqual(navigation.spec.inject().hooks.candidate.getSnapshot(), { sessionId: 'main', targetId: 'candidate' })
  assert.equal(navigation.spec.inject().switchSession('main'), true)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate'])
  assert.equal(setup.registeredSlots.length, 4)
  dispose(setup)
  assert.equal(setup.registeredSlots.length, 0)
})

test('pausing cancels automatic preview and resuming starts a fresh wait', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  const control = setup.slot('conversation.input.right').spec.inject()

  assert.equal(control.hooks.automaticPaused.getSnapshot(), false)
  setup.clock.advance(200)
  assert.equal(setup.cue.getSnapshot().phase, 'before')
  assert.equal(control.togglePause(), true)
  assert.equal(control.hooks.automaticPaused.getSnapshot(), true)
  assert.equal(setup.cue.getSnapshot(), null)
  assert.equal(setup.clock.pendingTimers(), 0)

  setup.statusStore.setSnapshot(new Map([
    ['main', status(true)], ['target', status(false)], ['other', status(false, true)],
  ]))
  setup.clock.advance(SLOW_PREVIEW_MS * 2)
  assert.deepEqual(setup.navigations, [])
  assert.equal(setup.clock.pendingTimers(), 0)

  assert.equal(control.togglePause(), true)
  assert.equal(control.hooks.automaticPaused.getSnapshot(), false)
  assert.equal(setup.cue.getSnapshot().targetId, 'other')
  setup.clock.advance(SLOW_PREVIEW_MS - 1)
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(1)
  assert.deepEqual(setup.navigations, ['other'])
})

test('disabling pause control resumes automatic switching and leaves its shortcut inactive', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  const control = setup.slot('conversation.input.right').spec.inject()
  const command = setup.shortcutCommands.get(PAUSE_SHORTCUT_ID)

  assert.equal(control.togglePause(), true)
  assert.equal(control.hooks.automaticPaused.getSnapshot(), true)
  setup.config.pauseControlEnabled.set(false)
  assert.equal(control.hooks.automaticPaused.getSnapshot(), false)
  assert.equal(control.togglePause(), false)
  assert.equal(command.resolve(pageShortcutContext).status, 'pass')
  assert.equal(setup.clock.pendingTimers(), 1)
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['target'])
})

test('manual button and shortcut remain usable while automatic switching is paused', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  const controls = setup.slot('conversation.input.right').spec.inject()
  const manualCommand = setup.shortcutCommands.get(MANUAL_SHORTCUT_ID)
  controls.togglePause()

  assert.equal(controls.hooks.automaticPaused.getSnapshot(), true)
  assert.equal(controls.switchSession('main'), true)
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(controls.hooks.automaticPaused.getSnapshot(), true)

  const resolved = manualCommand.resolve(pageShortcutContext)
  assert.equal(resolved.status, 'handled')
  assert.equal(resolved.run(), true)
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['target', 'other'])
  assert.equal(controls.hooks.automaticPaused.getSnapshot(), true)
})

test('pause shortcut leaves a pending manual switch untouched and resets on remount', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  const controls = setup.slot('conversation.input.right').spec.inject()
  const command = setup.shortcutCommands.get(PAUSE_SHORTCUT_ID)
  assert.equal(command.resolve({ ...pageShortcutContext, region: 'terminal' }).status, 'pass')
  assert.equal(command.resolve({ ...pageShortcutContext, modal: 'settings' }).status, 'pass')
  assert.deepEqual(command.defaults, {})

  assert.equal(controls.switchSession('main'), true)
  setup.clock.advance(SLOW_PREVIEW_MS - 1)
  const cue = setup.cue.getSnapshot()
  const resolved = command.resolve({ ...pageShortcutContext, region: 'editable' })
  assert.equal(resolved.status, 'handled')
  assert.equal(resolved.run(), true)
  assert.equal(controls.hooks.automaticPaused.getSnapshot(), true)
  assert.equal(setup.cue.getSnapshot(), cue)
  setup.clock.advance(1)
  assert.deepEqual(setup.navigations, ['target'])

  dispose(setup)
  setup.cleanups.length = 0
  assert.equal(resolved.run(), false)
  setup.selectMain('main')
  createTestPlugin(setup.clock).plugin.apply(setup.ctx, setup.config)
  assert.equal(setup.slot('conversation.input.right').spec.inject().hooks.automaticPaused.getSnapshot(), false)
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['target', 'target'])
})

test('manual selection works while the current Session is idle', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate')
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'candidate'], byId: { main, candidate } },
    statuses: new Map([['main', status(false)], ['candidate', status(false, true)]]),
    readingReady: true,
    configValues: { autoJump: false },
  })
  const clock = createMotionClock()
  const { plugin } = createTestPlugin(clock)

  plugin.apply(setup.ctx, setup.config)
  const navigation = setup.registeredSlots.find(slot => slot.spec.id === SWITCH_BUTTON_ID)
  assert.deepEqual(setup.navigations, [])
  assert.equal(navigation.spec.inject().switchSession('another-session'), false)
  assert.equal(navigation.spec.inject().switchSession('main'), true)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate'])
  dispose(setup)
})

test('changing target order refreshes the manual target and auto selection', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const recent = session('recent', { updatedAt: 20 })
  const oldest = session('oldest', { updatedAt: 10 })
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'recent', 'oldest'], byId: { main, recent, oldest } },
    statuses: new Map([
      ['main', status(true)],
      ['recent', status(false, true)],
      ['oldest', status(false, true)],
    ]),
    readingReady: true,
    configValues: { autoJump: false },
  })
  const { plugin } = createTestPlugin()

  plugin.apply(setup.ctx, setup.config)
  const navigation = setup.registeredSlots.find(slot => slot.spec.id === SWITCH_BUTTON_ID)
  assert.equal(navigation.spec.inject().hooks.candidate.getSnapshot().targetId, 'recent')
  setup.config.targetOrder.set('oldest')
  assert.equal(navigation.spec.inject().hooks.candidate.getSnapshot().targetId, 'oldest')
  dispose(setup)
})

test('enabling automatic switching immediately evaluates the current snapshots', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate')
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'candidate'], byId: { main, candidate } },
    statuses: new Map([['main', status(true)], ['candidate', status(false, true)]]),
    readingReady: true,
    configValues: { autoJump: false },
  })
  const clock = createMotionClock()
  const { plugin } = createTestPlugin(clock)

  plugin.apply(setup.ctx, setup.config)
  assert.deepEqual(setup.navigations, [])
  setup.config.autoJump.set(true)
  assert.equal(clock.pendingTimers(), 1)
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate'])
  dispose(setup)
})

test('coordinator responds to unread updates and cleans every subscription', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate', { updatedAt: 10 })
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'candidate'], byId: { main, candidate } },
    statuses: new Map([['main', status(true)], ['candidate', status(false, false)]]),
    readingReady: true,
  })
  const clock = createMotionClock()
  const { plugin } = createTestPlugin(clock)

  plugin.apply(setup.ctx, setup.config)
  assert.equal(setup.listStore.listenerCount(), 1)
  assert.equal(setup.workspaceStore.listenerCount(), 1)
  assert.equal(setup.statusStore.listenerCount(), 1)
  assert.equal(setup.readyStore.listenerCount(), 1)
  assert.equal(setup.config.autoJump.listenerCount(), 1)
  assert.equal(setup.config.pauseControlEnabled.listenerCount(), 1)
  assert.equal(setup.config.showSwitchCue.listenerCount(), 1)
  assert.equal(setup.config.switchSpeed.listenerCount(), 1)
  assert.equal(setup.config.targetOrder.listenerCount(), 1)
  setup.statusStore.setSnapshot(new Map([
    ['main', status(true)],
    ['candidate', status(false, true)],
  ]))
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate'])
  dispose(setup)
  assert.equal(setup.listStore.listenerCount(), 0)
  assert.equal(setup.workspaceStore.listenerCount(), 0)
  assert.equal(setup.statusStore.listenerCount(), 0)
  assert.equal(setup.readyStore.listenerCount(), 0)
  assert.equal(setup.config.autoJump.listenerCount(), 0)
  assert.equal(setup.config.pauseControlEnabled.listenerCount(), 0)
  assert.equal(setup.config.showSwitchCue.listenerCount(), 0)
  assert.equal(setup.config.switchSpeed.listenerCount(), 0)
  assert.equal(setup.config.targetOrder.listenerCount(), 0)
  setup.statusStore.setSnapshot(new Map([['main', status(true)], ['candidate', status(false, true)]]))
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['candidate'])
})

test('coordinator releases earlier subscriptions when setup fails partway through', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const setup = createContext({
    list: { phase: 'ready', ids: ['main'], byId: { main } },
    statuses: new Map([['main', status(true)]]),
    readingReady: true,
  })
  setup.ctx.uiSession.sessionStatus.subscribe = () => {
    throw new Error('status subscription unavailable')
  }
  const { plugin } = createTestPlugin()

  assert.throws(() => plugin.apply(setup.ctx, setup.config), /status subscription unavailable/)
  assert.equal(setup.listStore.listenerCount(), 0)
  assert.equal(setup.workspaceStore.listenerCount(), 0)
  assert.equal(setup.readyStore.listenerCount(), 0)
  dispose(setup)
})

function createMotionClock(reduced = false) {
  let now = 0
  let nextId = 0
  const timers = new Map()
  const listeners = new Set()
  const preference = {
    matches: reduced,
    addEventListener: (_, listener) => listeners.add(listener),
    removeEventListener: (_, listener) => listeners.delete(listener),
  }
  return {
    performance: { now: () => now },
    matchMedia(query) {
      assert.equal(query, REDUCED_MOTION_QUERY)
      return preference
    },
    setTimeout(callback, delay) {
      const id = ++nextId
      timers.set(id, { callback, at: now + delay })
      return id
    },
    clearTimeout: id => timers.delete(id),
    pendingTimers: () => timers.size,
    listenerCount: () => listeners.size,
    setReduced(matches) {
      preference.matches = matches
      for (const listener of [...listeners]) listener()
    },
    advance(ms) {
      const goal = now + ms
      while (timers.size > 0) {
        const [id, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
        if (timer.at > goal) break
        now = timer.at
        timers.delete(id)
        timer.callback()
      }
      now = goal
    },
  }
}

function setupAutomaticCue({ waiting = false, reduced = false, configValues } = {}) {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const target = session('target', { updatedAt: 2 })
  const other = session('other', { updatedAt: 1 })
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'target', 'other'], byId: { main, target, other } },
    statuses: new Map([
      ['main', status(true)],
      ['target', waiting ? status(true, false, approval('target', 'a1')) : status(false, true)],
      ['other', status(false, true)],
    ]),
    readingReady: true,
    configValues,
  })
  const clock = createMotionClock(reduced)
  const { plugin, react } = createTestPlugin(clock)
  plugin.apply(setup.ctx, setup.config)
  const slot = name => setup.registeredSlots.find(entry => entry.spec.name === name)
  const cue = slot('conversation.input.overlay').spec.inject().cue
  function renderCue(name, sessionId) {
    const { spec, component } = slot(name)
    return render(react, component, { ...spec.inject(), sessionId })
  }
  return { ...setup, clock, cue, renderCue, slot }
}

test('automatic cue starts before navigation and fades on the new input and target row', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  const { clock, cue, renderCue, navigations } = setup
  const input = 'conversation.input.overlay'
  const row = 'sidebar.session.row.trailing'
  const glow = tree => findAll(tree, node => node.props.className === 'dsh-session-auto-switch-cue')[0]
  assert.deepEqual(navigations, [])
  assert.equal(glow(renderCue(input, 'main')).props['data-phase'], 'before')
  assert.equal(glow(renderCue(row, 'target')).props['aria-hidden'], true)
  assert.equal(renderCue(row, 'main'), null)
  assert.equal(renderCue(row, 'other'), null)
  assert.equal(renderCue(input, 'target'), null)
  clock.advance(SLOW_PREVIEW_MS - 1)
  assert.deepEqual(navigations, [])
  clock.advance(1)
  assert.deepEqual(navigations, ['target'])
  assert.equal(renderCue(input, 'main'), null)
  assert.equal(glow(renderCue(input, 'target')).props['data-phase'], 'after')
  assert.equal(glow(renderCue(row, 'target')).props['data-phase'], 'after')
  clock.advance(SLOW_FADE_MS - 1)
  assert.equal(cue.getSnapshot().phase, 'after')
  clock.advance(1)
  assert.equal(cue.getSnapshot(), null)
  assert.deepEqual(navigations, ['target'])
})

test('cue timings preserve the fast A and slow C profiles with slow as the default', () => {
  for (const timing of SPEED_OPTIONS) assert.deepEqual(getCueTiming(timing.speed), timing)
  assert.equal(getCueTiming(undefined), getCueTiming('slow'))
  assert.equal(getCueTiming('toString'), getCueTiming('slow'))
})

for (const mode of ['automatic', 'manual']) {
  for (const timing of SPEED_OPTIONS) {
    const { speed, riseMs, holdMs, fadeMs, fadeEasing } = timing
    test(`${mode} switching uses the ${speed} profile for preview, outline and fade`, t => {
      const setup = setupAutomaticCue({
        configValues: { autoJump: mode === 'automatic', switchSpeed: speed },
      })
      t.after(() => dispose(setup))
      if (mode === 'manual') setup.slot('conversation.input.right').spec.inject().switchSession('main')

      const before = setup.cue.getSnapshot()
      assert.deepEqual(before.timing, timing)
      const inputBefore = setup.renderCue('conversation.input.overlay', 'main')
      assert.match(inputBefore.children[0].children[0], new RegExp(`animation: dsh-session-auto-switch-input-\\d+ ${riseMs}ms ease-out both`))
      const [rowBeforeCss, rowBeforeMarker] = setup.renderCue('sidebar.session.row.trailing', 'target').children
      assert.match(rowBeforeCss.children[0], new RegExp(`animation: dsh-session-auto-switch-sidebar-${rowBeforeMarker.props['data-cue-frame']} ${riseMs}ms ease-out both`))

      setup.clock.advance(riseMs + holdMs - 1)
      assert.deepEqual(setup.navigations, [])
      setup.clock.advance(1)
      assert.deepEqual(setup.navigations, ['target'])
      const after = setup.cue.getSnapshot()
      assert.equal(after.phase, 'after')
      assert.equal(after.timing, before.timing)
      const inputAfter = setup.renderCue('conversation.input.overlay', 'target')
      assert.match(inputAfter.children[0].children[0], new RegExp(`animation: dsh-session-auto-switch-input-\\d+ ${fadeMs}ms ${fadeEasing} both`))
      const [rowAfterCss, rowAfterMarker] = setup.renderCue('sidebar.session.row.trailing', 'target').children
      assert.match(rowAfterCss.children[0], new RegExp(`animation: dsh-session-auto-switch-sidebar-${rowAfterMarker.props['data-cue-frame']} ${fadeMs}ms ${fadeEasing} both`))
      setup.clock.advance(fadeMs - 1)
      assert.equal(setup.cue.getSnapshot(), after)
      setup.clock.advance(1)
      assert.equal(setup.cue.getSnapshot(), null)
    })
  }
}

for (const mode of ['automatic', 'manual']) {
  test(`changing speed during ${mode} preview restarts the same target with the new profile`, t => {
    const setup = setupAutomaticCue({ configValues: { autoJump: mode === 'automatic' } })
    t.after(() => dispose(setup))
    if (mode === 'manual') setup.slot('conversation.input.right').spec.inject().switchSession('main')
    const originalKey = setup.cue.getSnapshot().key

    setup.clock.advance(450)
    setup.config.switchSpeed.set('fast')
    const updated = setup.cue.getSnapshot()
    assert.equal(updated.targetId, 'target')
    assert.equal(updated.mode, mode)
    assert.equal(updated.timing.speed, 'fast')
    assert.notEqual(updated.key, originalKey)
    setup.clock.advance(299)
    assert.deepEqual(setup.navigations, [])
    setup.clock.advance(1)
    assert.deepEqual(setup.navigations, ['target'])
    const fade = setup.cue.getSnapshot()
    setup.config.switchSpeed.set('slow')
    assert.equal(setup.cue.getSnapshot(), fade)
    assert.equal(fade.timing.speed, 'fast')
    setup.clock.advance(550)
    assert.equal(setup.cue.getSnapshot(), null)
  })
}

for (const mode of ['automatic', 'manual']) {
  for (const { speed, riseMs, holdMs } of SPEED_OPTIONS) {
    test(`disabling the cue preserves the ${mode} ${speed} navigation delay`, t => {
      const setup = setupAutomaticCue({ configValues: {
        autoJump: mode === 'automatic', showSwitchCue: false, switchSpeed: speed,
      } })
      t.after(() => dispose(setup))
      if (mode === 'manual') {
        assert.equal(setup.slot('conversation.input.right').spec.inject().switchSession('main'), true)
      }
      assert.equal(setup.cue.getSnapshot(), null)
      assert.equal(setup.clock.pendingTimers(), 1)
      setup.clock.advance(riseMs + holdMs - 1)
      assert.deepEqual(setup.navigations, [])
      setup.clock.advance(1)
      assert.deepEqual(setup.navigations, ['target'])
      assert.equal(setup.cue.getSnapshot(), null)
      assert.equal(setup.clock.pendingTimers(), 0)
    })
  }

  test(`turning off the cue during ${mode} preview preserves the scheduled switch`, t => {
    const setup = setupAutomaticCue({ configValues: { autoJump: mode === 'automatic' } })
    t.after(() => dispose(setup))
    if (mode === 'manual') setup.slot('conversation.input.right').spec.inject().switchSession('main')
    assert.equal(setup.cue.getSnapshot().phase, 'before')
    setup.clock.advance(250)

    setup.config.showSwitchCue.set(false)
    assert.equal(setup.cue.getSnapshot(), null)
    assert.equal(setup.clock.pendingTimers(), 1)
    setup.clock.advance(SLOW_PREVIEW_MS - 251)
    assert.deepEqual(setup.navigations, [])
    setup.clock.advance(1)
    assert.deepEqual(setup.navigations, ['target'])
    assert.equal(setup.cue.getSnapshot(), null)
    assert.equal(setup.clock.pendingTimers(), 0)
  })

  test(`turning off the cue clears an in-progress ${mode} fade`, t => {
    const setup = setupAutomaticCue({ configValues: { autoJump: mode === 'automatic' } })
    t.after(() => dispose(setup))
    if (mode === 'manual') setup.slot('conversation.input.right').spec.inject().switchSession('main')
    setup.clock.advance(SLOW_PREVIEW_MS)
    assert.equal(setup.cue.getSnapshot().phase, 'after')

    setup.config.showSwitchCue.set(false)
    assert.equal(setup.cue.getSnapshot(), null)
    assert.equal(setup.clock.pendingTimers(), 0)
    assert.deepEqual(setup.navigations, ['target'])
  })
}

for (const showSwitchCue of [true, false]) {
  test(`a host selection finishes before automatic navigation with the cue ${showSwitchCue ? 'on' : 'off'}`, t => {
    const idle = session('idle', { retainedBy: { mainView: 1 } })
    const running = session('running')
    const pending = session('pending')
    const setup = createContext({
      list: { phase: 'ready', ids: ['running', 'idle', 'pending'], byId: { running, idle, pending } },
      statuses: new Map([
        ['idle', status(false)], ['running', status(true)], ['pending', status(true, false, approval('pending', 'a1'))],
      ]),
      readingReady: true,
      configValues: { showSwitchCue },
    })
    t.after(() => dispose(setup))
    const clock = createMotionClock()
    createTestPlugin(clock).plugin.apply(setup.ctx, setup.config)

    // DSH retains the new row before it commits the selection and releases the old row.
    const catalog = setup.listStore.getSnapshot()
    setup.listStore.setSnapshot({
      ...catalog, byId: { ...catalog.byId, running: { ...running, retainedBy: { mainView: 1 } } },
    })
    assert.deepEqual(setup.navigations, [])
    setup.selectMain('running')
    clock.advance(SLOW_PREVIEW_MS - 1)
    assert.deepEqual(setup.navigations, [])
    clock.advance(1)
    assert.deepEqual(setup.navigations, ['pending'])
  })
}

test('turning the cue back on during a pending switch resumes the visual preview', t => {
  const setup = setupAutomaticCue({ configValues: { autoJump: false, showSwitchCue: false } })
  t.after(() => dispose(setup))
  const manual = setup.slot('conversation.input.right').spec.inject().switchSession
  assert.equal(manual('main'), true)
  setup.clock.advance(250)
  assert.equal(setup.cue.getSnapshot(), null)
  setup.config.showSwitchCue.set(true)
  assert.equal(setup.cue.getSnapshot().phase, 'before')
  const input = setup.renderCue('conversation.input.overlay', 'main')
  const row = setup.renderCue('sidebar.session.row.trailing', 'target')
  for (const tree of [input, row]) assert.match(tree.children[0].children[0], /400ms ease-out -250ms both/)
  setup.clock.advance(SLOW_PREVIEW_MS - 251)
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(1)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(setup.cue.getSnapshot().phase, 'after')
})

test('cue CSS outlines the full composer card with supported theme tokens', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  const style = findAll(setup.renderCue('conversation.input.overlay', 'main'), node => node.type === 'style')[0]
  const css = style.children[0]
  const outline = css.match(/\[data-composer-card\]:has\(\.dsh-session-auto-switch-cue\[data-seat="input"\]\)::before \{([^}]+)\}/)?.[1] ?? ''

  assert.match(css, /--dsw-alias-brand-primary/)
  assert.match(css, /--dsw-alias-label-primary/)
  assert.doesNotMatch(css, /--dsw-alias-state-business-primary/)
  assert.match(css, /--cue-peak: \.92/)
  assert.match(outline, /\binset: 0;/)
  assert.match(outline, /border: 2px solid var\(--cue-color\)/)
  assert.match(outline, /border-radius: inherit/)
  assert.match(outline, /pointer-events: none/)
})

test('sidebar cue animates a rounded outline on the target row without using drag pseudo-elements', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  const row = 'sidebar.session.row.trailing'
  const [style, marker] = setup.renderCue(row, 'target').children
  const css = style.children[0]

  assert.equal(marker.props.hidden, true, 'the slot marker must not occupy the trailing strip')
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\)/)
  assert.ok(css.includes(`[role="treeitem"][data-row-key^="session:"]:has(.dsh-session-auto-switch-cue[data-seat="sidebar"][data-cue-frame="${marker.props['data-cue-frame']}"]) {`))
  assert.doesNotMatch(css, /::(?:before|after)/)
  assert.match(css, /--dsw-alias-brand-primary.*--dsw-alias-label-primary/)
  assert.match(css, /from \{ box-shadow: inset 0 0 0 1\.5px transparent/)
  assert.match(css, /to \{ box-shadow: inset 0 0 0 1\.5px color-mix/)

  setup.clock.advance(SLOW_PREVIEW_MS)
  const fade = setup.renderCue(row, 'target').children[0].children[0]
  assert.match(fade, /from \{ box-shadow: inset 0 0 0 1\.5px color-mix/)
  assert.match(fade, /to \{ box-shadow: inset 0 0 0 1\.5px transparent/)
})

test('an incoming pending target keeps the sidebar cue without needing the ordinary composer to render', t => {
  const setup = setupAutomaticCue({ waiting: true })
  t.after(() => dispose(setup))
  const row = 'sidebar.session.row.trailing'
  assert.ok(setup.renderCue(row, 'target'))
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['target'])
  assert.ok(setup.renderCue(row, 'target'))
  assert.equal(setup.cue.getSnapshot().phase, 'after')
  setup.clock.advance(SLOW_FADE_MS)
  assert.equal(setup.renderCue(row, 'target'), null)
})

test('a newly ineligible target is not opened by its expired preview', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.clock.advance(SLOW_PREVIEW_MS - 20)
  setup.statusStore.setSnapshot(new Map([
    ['main', status(true)], ['target', status(false)], ['other', status(false, true)],
  ]))
  assert.equal(setup.cue.getSnapshot().targetId, 'other')
  setup.clock.advance(20)
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(SLOW_PREVIEW_MS - 20)
  assert.deepEqual(setup.navigations, ['other'])
})

test('a new interaction on the current session cancels a pending automatic switch', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.statusStore.setSnapshot(new Map([
    ['main', status(true, false, approval('main', 'new'))], ['target', status(false, true)],
  ]))
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.equal(setup.cue.getSnapshot(), null)
  assert.deepEqual(setup.navigations, [])
})

test('changing main view during an automatic preview re-evaluates the new running source', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.statusStore.setSnapshot(new Map([
    ['main', status(true)], ['target', status(false, true)], ['other', status(true)],
  ]))
  setup.selectMain('other')
  assert.equal(setup.cue.getSnapshot().sessionId, 'other')
  assert.equal(setup.cue.getSnapshot().targetId, 'target')
  setup.clock.advance(SLOW_PREVIEW_MS - 1)
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(1)
  assert.deepEqual(setup.navigations, ['target'])
})

test('manual switching previews the source and target before fading on the new session', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  const manual = setup.slot('conversation.input.right').spec.inject().switchSession
  assert.equal(manual('main'), true)
  assert.equal(setup.cue.getSnapshot().mode, 'manual')
  assert.equal(setup.cue.getSnapshot().phase, 'before')
  assert.equal(setup.renderCue('conversation.input.overlay', 'main').children[1].props['data-phase'], 'before')
  assert.equal(setup.renderCue('sidebar.session.row.trailing', 'target').children[1].props['data-phase'], 'before')
  assert.deepEqual(setup.navigations, [])

  setup.clock.advance(SLOW_PREVIEW_MS - 1)
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(1)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(setup.cue.getSnapshot().mode, 'manual')
  assert.equal(setup.cue.getSnapshot().phase, 'after')
  assert.equal(setup.renderCue('conversation.input.overlay', 'target').children[1].props['data-phase'], 'after')
  assert.equal(setup.renderCue('sidebar.session.row.trailing', 'target').children[1].props['data-phase'], 'after')
  setup.clock.advance(SLOW_FADE_MS)
  assert.equal(setup.cue.getSnapshot(), null)
  assert.deepEqual(setup.navigations, ['target'])
})

test('taking over the same automatic preview restarts both the visual cue and the wait', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  const seat = 'sidebar.session.row.trailing'
  const getRowAnimation = () => {
    const [style, marker] = setup.renderCue(seat, 'target').children
    const animation = `dsh-session-auto-switch-sidebar-${marker.props['data-cue-frame']}`
    assert.ok(style.children[0].includes(`animation: ${animation} 400ms`))
    return animation
  }
  function inputAnimationName(sessionId, duration) {
    const [style, marker] = setup.renderCue('conversation.input.overlay', sessionId).children
    assert.equal(marker.props.hidden, true)
    const css = style.children[0]
    const name = css.match(new RegExp(`animation: (dsh-session-auto-switch-input-\\d+) ${duration}ms`))?.[1]
    assert.ok(name, 'the card outline has an animation with the expected duration')
    assert.ok(css.includes(`[data-cue-frame="${marker.props['data-cue-frame']}"])::before`))
    assert.ok(css.includes(`@keyframes ${name}`))
    return name
  }
  const automaticRowAnimation = getRowAnimation()
  const automaticAnimation = inputAnimationName('main', 400)
  setup.clock.advance(SLOW_PREVIEW_MS - 20)
  const manual = setup.slot('conversation.input.right').spec.inject().switchSession
  assert.equal(manual('main'), true)
  assert.equal(setup.clock.pendingTimers(), 1)
  assert.notEqual(getRowAnimation(), automaticRowAnimation)
  assert.notEqual(inputAnimationName('main', 400), automaticAnimation)
  setup.clock.advance(20)
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(SLOW_PREVIEW_MS - 20)
  assert.deepEqual(setup.navigations, ['target'])
  inputAnimationName('target', SLOW_FADE_MS)
})

test('synchronous intermediate view changes cannot trigger another navigation during a manual commit', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.statusStore.setSnapshot(new Map([
    ['main', status(true)], ['target', status(false, true)], ['other', status(true)],
  ]))
  const open = setup.ctx.uiWorkspace.openSession
  setup.ctx.uiWorkspace.openSession = id => {
    setup.selectMain('other')
    open(id)
  }
  setup.slot('conversation.input.right').spec.inject().switchSession('main')
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(setup.cue.getSnapshot().phase, 'after')
  assert.equal(setup.cue.getSnapshot().targetId, 'target')
})

test('navigation without a confirmed main-view change does not produce a fade', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.ctx.uiWorkspace.openSession = id => setup.navigations.push(id)
  setup.clock.advance(SLOW_PREVIEW_MS + SLOW_FADE_MS)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(setup.cue.getSnapshot(), null)
  assert.equal(setup.clock.pendingTimers(), 0)
})

for (const mode of ['automatic', 'manual']) {
  test(`replacing the request on the same target invalidates the ${mode} preview`, t => {
    const setup = setupAutomaticCue({ waiting: true, configValues: { autoJump: mode === 'automatic' } })
    t.after(() => dispose(setup))
    if (mode === 'manual') setup.slot('conversation.input.right').spec.inject().switchSession('main')
    setup.clock.advance(SLOW_PREVIEW_MS - 20)
    setup.statusStore.setSnapshot(new Map([
      ['main', status(true)], ['target', status(true, false, approval('target', 'a2'))],
    ]))
    setup.clock.advance(20)
    assert.deepEqual(setup.navigations, [])
    setup.clock.advance(SLOW_PREVIEW_MS - 20)
    assert.deepEqual(setup.navigations, mode === 'automatic' ? ['target'] : [])
  })
}

test('manual cue still works while automatic switching is disabled and the source is idle', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.config.autoJump.set(false)
  setup.statusStore.setSnapshot(new Map([
    ['main', status(false)], ['target', status(false, true)], ['other', status(false, true)],
  ]))
  const manual = setup.slot('conversation.input.right').spec.inject().switchSession

  assert.equal(manual('main'), true)
  assert.equal(setup.cue.getSnapshot().mode, 'manual')
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(setup.cue.getSnapshot().phase, 'after')
})

test('manual switching retains its delay when reduced motion is already enabled', t => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const target = session('target')
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'target'], byId: { main, target } },
    statuses: new Map([['main', status(false)], ['target', status(false, true)]]),
    readingReady: true,
    configValues: { autoJump: false },
  })
  const clock = createMotionClock(true)
  const { plugin } = createTestPlugin(clock)
  t.after(() => dispose(setup))
  plugin.apply(setup.ctx, setup.config)
  const manual = setup.registeredSlots.find(slot => slot.spec.id === SWITCH_BUTTON_ID).spec.inject()
  const cue = setup.registeredSlots.find(slot => slot.spec.name === 'conversation.input.overlay').spec.inject().cue

  assert.equal(manual.switchSession('main'), true)
  clock.advance(SLOW_PREVIEW_MS - 1)
  assert.deepEqual(setup.navigations, [])
  clock.advance(1)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(cue.getSnapshot(), null)
  assert.equal(clock.pendingTimers(), 0)
})

test('manual switching retains its delay when the runtime has no matchMedia', t => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const target = session('target')
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'target'], byId: { main, target } },
    statuses: new Map([['main', status(false)], ['target', status(false, true)]]),
    readingReady: true,
    configValues: { autoJump: false },
  })
  const clock = createMotionClock()
  const { plugin } = createTestPlugin({ ...clock, matchMedia: undefined })
  t.after(() => dispose(setup))
  plugin.apply(setup.ctx, setup.config)
  const manual = setup.registeredSlots.find(slot => slot.spec.id === SWITCH_BUTTON_ID).spec.inject()
  const cue = setup.registeredSlots.find(slot => slot.spec.name === 'conversation.input.overlay').spec.inject().cue

  assert.equal(manual.switchSession('main'), true)
  clock.advance(SLOW_PREVIEW_MS - 1)
  assert.deepEqual(setup.navigations, [])
  clock.advance(1)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(cue.getSnapshot(), null)
})

test('manual cue cancels when the source changes before the scheduled switch', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.config.autoJump.set(false)
  const manual = setup.slot('conversation.input.right').spec.inject().switchSession

  assert.equal(manual('main'), true)
  setup.selectMain('other')
  assert.equal(setup.cue.getSnapshot(), null)
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, [])
})

test('manual source changes cancel the gesture without starting automatic navigation', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.config.autoJump.set(false)
  const manual = setup.slot('conversation.input.right').spec.inject().switchSession

  assert.equal(manual('main'), true)
  setup.config.autoJump.set(true)
  setup.selectMain('other')
  assert.equal(setup.cue.getSnapshot(), null)
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, [])
})

test('manual cue cancels when its target is no longer the best eligible candidate', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.config.autoJump.set(false)
  const manual = setup.slot('conversation.input.right').spec.inject().switchSession

  assert.equal(manual('main'), true)
  setup.statusStore.setSnapshot(new Map([
    ['main', status(true)], ['target', status(false)], ['other', status(false, true)],
  ]))
  assert.equal(setup.cue.getSnapshot(), null)
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, [])
})

test('archiving the automatic preview target starts a fresh preview for the remaining candidate', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  assert.equal(setup.cue.getSnapshot().targetId, 'target')
  setup.clock.advance(SLOW_PREVIEW_MS - 20)

  setup.workspaceStore.setSnapshot(workspaceSnapshot(['target']))
  assert.equal(setup.cue.getSnapshot().targetId, 'other')
  setup.clock.advance(20)
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(SLOW_PREVIEW_MS - 20)
  assert.deepEqual(setup.navigations, ['other'])
})

test('archiving the manual preview target cancels the gesture without opening its replacement', t => {
  const setup = setupAutomaticCue({ configValues: { autoJump: false } })
  t.after(() => dispose(setup))
  const { switchSession, hooks } = setup.slot('conversation.input.right').spec.inject()
  assert.equal(switchSession('main'), true)
  assert.equal(setup.cue.getSnapshot().targetId, 'target')

  setup.workspaceStore.setSnapshot(workspaceSnapshot(['target']))
  assert.equal(setup.cue.getSnapshot(), null)
  assert.equal(hooks.candidate.getSnapshot().targetId, 'other')
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, [])
  assert.equal(switchSession('main'), true)
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['other'])
})

test('a manual switch without a cue checks the latest archive snapshot when the delay expires', t => {
  const setup = setupAutomaticCue({ configValues: { autoJump: false, showSwitchCue: false } })
  t.after(() => dispose(setup))
  const manual = setup.slot('conversation.input.right').spec.inject().switchSession
  assert.equal(manual('main'), true)
  setup.clock.advance(SLOW_PREVIEW_MS - 1)
  setup.workspaceStore.getSnapshot = () => workspaceSnapshot(['target'])
  setup.clock.advance(1)
  assert.deepEqual(setup.navigations, [])
  assert.equal(setup.clock.pendingTimers(), 0)
})

test('turning on reduced motion during a manual preview preserves the scheduled switch', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.config.autoJump.set(false)
  const manual = setup.slot('conversation.input.right').spec.inject().switchSession

  assert.equal(manual('main'), true)
  setup.clock.advance(250)
  setup.clock.setReduced(true)
  assert.equal(setup.cue.getSnapshot(), null)
  setup.clock.advance(SLOW_PREVIEW_MS - 251)
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(1)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(setup.cue.getSnapshot(), null)
  assert.equal(setup.clock.pendingTimers(), 0)
})

test('manual navigation failure clears its preview and timer', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.config.autoJump.set(false)
  const failure = new Error('manual navigation failed')
  setup.ctx.uiWorkspace.openSession = () => { throw failure }
  const manual = setup.slot('conversation.input.right').spec.inject().switchSession

  assert.equal(manual('main'), true)
  assert.throws(() => setup.clock.advance(SLOW_PREVIEW_MS), error => error === failure)
  assert.equal(setup.cue.getSnapshot(), null)
  assert.equal(setup.clock.pendingTimers(), 0)
})

test('reduced motion retains the automatic pre-navigation wait', t => {
  const setup = setupAutomaticCue({ reduced: true })
  t.after(() => dispose(setup))
  assert.equal(setup.cue.getSnapshot(), null)
  setup.clock.advance(SLOW_PREVIEW_MS - 1)
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(1)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(setup.cue.getSnapshot(), null)
  assert.equal(setup.clock.pendingTimers(), 0)
})

test('an automatic switch still revalidates the target after reduced motion hides the cue', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.clock.advance(SLOW_PREVIEW_MS - 20)
  setup.clock.setReduced(true)
  setup.workspaceStore.setSnapshot(workspaceSnapshot(['target']))
  assert.equal(setup.cue.getSnapshot(), null)
  setup.clock.advance(20)
  assert.deepEqual(setup.navigations, [])
  setup.clock.advance(SLOW_PREVIEW_MS - 20)
  assert.deepEqual(setup.navigations, ['other'])
  assert.equal(setup.clock.pendingTimers(), 0)
})

test('leaving the destination during its fade clears the old cue immediately', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.equal(setup.cue.getSnapshot().phase, 'after')

  setup.selectMain('other')
  assert.equal(setup.cue.getSnapshot(), null)
  assert.equal(setup.clock.pendingTimers(), 0)
  setup.clock.advance(SLOW_FADE_MS)
  assert.deepEqual(setup.navigations, ['target'])
})

test('a new automatic target immediately replaces the current fade with its preview', t => {
  const setup = setupAutomaticCue({ waiting: true })
  t.after(() => dispose(setup))
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['target'])
  const fade = setup.cue.getSnapshot()
  assert.equal(fade.phase, 'after')

  setup.statusStore.setSnapshot(new Map([
    ['main', status(true)],
    ['target', status(true)],
    ['other', status(false, true)],
  ]))

  const preview = setup.cue.getSnapshot()
  assert.equal(preview.phase, 'before')
  assert.equal(preview.targetId, 'other')
  assert.notEqual(preview.key, fade.key)
  assert.equal(setup.clock.pendingTimers(), 1)
  setup.clock.advance(SLOW_PREVIEW_MS - 1)
  assert.deepEqual(setup.navigations, ['target'])
  setup.clock.advance(1)
  assert.deepEqual(setup.navigations, ['target', 'other'])
  assert.equal(setup.cue.getSnapshot().phase, 'after')
})

test('status changes without an eligible automatic target leave the current fade intact', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.clock.advance(SLOW_PREVIEW_MS)
  const fade = setup.cue.getSnapshot()

  setup.statusStore.setSnapshot(new Map([
    ['main', status(true)],
    ['target', status(false, true)],
    ['other', status(false, false)],
  ]))

  assert.equal(setup.cue.getSnapshot(), fade)
  assert.equal(setup.clock.pendingTimers(), 1)
  setup.clock.advance(SLOW_FADE_MS)
  assert.equal(setup.cue.getSnapshot(), null)
  assert.deepEqual(setup.navigations, ['target'])
})

test('a failed automatic open clears the preview and lets the same pending request retry', t => {
  const setup = setupAutomaticCue({ waiting: true })
  t.after(() => dispose(setup))
  const openSession = setup.ctx.uiWorkspace.openSession
  const failure = new Error('navigation failed')
  setup.ctx.uiWorkspace.openSession = () => { throw failure }

  assert.throws(() => setup.clock.advance(SLOW_PREVIEW_MS), error => error === failure)
  assert.equal(setup.cue.getSnapshot(), null)
  assert.equal(setup.clock.pendingTimers(), 0)
  assert.deepEqual(setup.navigations, [])

  setup.ctx.uiWorkspace.openSession = openSession
  setup.statusStore.setSnapshot(new Map(setup.statusStore.getSnapshot()))
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['target'])
  assert.equal(setup.cue.getSnapshot().phase, 'after')
})

test('a runtime without matchMedia retains the automatic pre-navigation wait', t => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const target = session('target', { updatedAt: 2 })
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'target'], byId: { main, target } },
    statuses: new Map([['main', status(true)], ['target', status(false, true)]]),
    readingReady: true,
  })
  const clock = createMotionClock()
  const { plugin } = createTestPlugin({ ...clock, matchMedia: undefined })
  t.after(() => dispose(setup))
  plugin.apply(setup.ctx, setup.config)

  clock.advance(SLOW_PREVIEW_MS - 1)
  assert.deepEqual(setup.navigations, [])
  clock.advance(1)
  assert.deepEqual(setup.navigations, ['target'])
  const cue = setup.registeredSlots.find(entry => entry.spec.name === 'conversation.input.overlay').spec.inject().cue
  assert.equal(cue.getSnapshot(), null)
  assert.equal(clock.pendingTimers(), 0)
})

test('disabling automatic switching during the preview cancels the navigation', t => {
  const setup = setupAutomaticCue()
  t.after(() => dispose(setup))
  setup.config.autoJump.set(false)
  setup.clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, [])
  assert.equal(setup.cue.getSnapshot(), null)
})

test('disposing during a preview leaves no timers or reduced-motion listeners', () => {
  const setup = setupAutomaticCue()
  const { hooks, switchSession } = setup.slot('conversation.input.right').spec.inject()
  dispose(setup)
  assert.equal(switchSession('main'), false)
  assert.equal(hooks.candidate.getSnapshot(), null)
  assert.equal(setup.registeredSlots.length, 0)
  setup.clock.advance(SLOW_PREVIEW_MS + SLOW_FADE_MS)
  assert.deepEqual(setup.navigations, [])
  assert.equal(setup.cue.getSnapshot(), null)
  assert.equal(setup.clock.pendingTimers(), 0)
  assert.equal(setup.clock.listenerCount(), 0)
})

test('failure to register a later slot releases the slots already installed by that effect', t => {
  const setup = createContext({
    list: { phase: 'ready', ids: [], byId: {} }, statuses: new Map(), readingReady: true,
  })
  t.after(() => dispose(setup))
  const inject = setup.ctx.slots.inject
  const failure = new Error('settings slot unavailable')
  setup.ctx.slots.inject = (name, register) => {
    if (name === 'plugins.bundle.config') throw failure
    return inject(name, register)
  }
  const { plugin } = createTestPlugin()
  assert.throws(() => plugin.apply(setup.ctx, setup.config), error => error === failure)
  assert.deepEqual(setup.registeredSlots, [])
})

test('slot rollback still releases other slots if a disposer throws', t => {
  const setup = createContext({
    list: { phase: 'ready', ids: [], byId: {} }, statuses: new Map(), readingReady: true,
  })
  t.after(() => dispose(setup))
  const inject = setup.ctx.slots.inject
  const setupFailure = new Error('settings slot unavailable')
  const cleanupFailure = new Error('failed to dispose row contribution')
  setup.ctx.slots.inject = (name, register) => {
    if (name === 'plugins.bundle.config') throw setupFailure
    const release = inject(name, register)
    return () => {
      release()
      if (name === 'sidebar.session.row.trailing') throw cleanupFailure
    }
  }
  const { plugin } = createTestPlugin()
  assert.throws(() => plugin.apply(setup.ctx, setup.config), error => {
    assert.equal(error.cause, setupFailure)
    assert.deepEqual(error.errors, [setupFailure, cleanupFailure])
    return true
  })
  assert.deepEqual(setup.registeredSlots, [])
})

test('manual and pause controls share a capsule with equal-width buttons and independent visibility', () => {
  const react = createReact()
  const { SessionSwitchButton } = createUiComponents(react)
  const calls = []
  const props = {
    sessionId: 'main',
    useShowButton: selector => selector(true),
    useCandidate: selector => selector({ sessionId: 'main', targetId: 'candidate' }),
    usePauseControlEnabled: selector => selector(true),
    useAutomaticPaused: selector => selector(false),
    switchSession: id => calls.push(['switch', id]),
    togglePause: () => calls.push(['pause']),
    t: key => key,
  }

  const fragment = render(react, SessionSwitchButton, props)
  const group = findAll(fragment, node => node.props.className === 'dsas-session-switch-controls')[0]
  assert.equal(group.props.role, 'group')
  assert.equal(group.props['aria-label'], 'switchControls')
  const buttons = findAll(group, node => node.type === 'button')
  const css = fragment.children.find(child => child?.type === 'style')?.children[0] ?? ''
  const groupRule = css.match(/\.dsas-session-switch-controls\s*\{([^}]+)\}/)?.[1] ?? ''
  const buttonRule = css.match(/\.dsas-session-control-button\s*\{([^}]+)\}/)?.[1] ?? ''
  assert.match(groupRule, /border-radius:\s*999px/)
  assert.match(groupRule, /border:\s*1px solid var\(--dsw-alias-border-l2\)/)
  assert.match(buttonRule, /box-sizing:\s*border-box/)
  assert.match(buttonRule, /\bflex:\s*0\s+0\s+26\.5px/)
  assert.match(buttonRule, /\bwidth:\s*26\.5px/)
  assert.match(buttonRule, /\bheight:\s*26px/)
  const dividerRule = css.match(/\.dsas-session-control-divider\s*\{([^}]+)\}/)?.[1] ?? ''
  assert.match(dividerRule, /\bwidth:\s*1px/)
  assert.equal(26.5 * 2 + 1 + 2, 56)
  assert.equal(buttons.length, 2)
  assert.equal(buttons[0].props.disabled, false)
  assert.equal(buttons[0].props['aria-label'], 'switchSession')
  assert.equal(buttons[0].children[0].type, 'svg')
  const manualIconPaths = findAll(buttons[0].children[0], node => node.type === 'path')
  assert.equal(manualIconPaths.length, 2)
  assert.equal(manualIconPaths[0].props.d,
    'M12.5 4.5h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-4.5l-3 2v-2h-.5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z')
  assert.equal(manualIconPaths[1].props.d, 'M1.5 11.5h5m-2.5-3 3 3-3 3')
  assert.equal(buttons[1].props['aria-label'], 'pauseAutomatic')
  assert.equal(buttons[1].props['aria-pressed'], false)
  assert.equal(buttons[1].children[0].type, 'svg')
  const runningPauseIcon = findAll(buttons[1].children[0], node => node.type === 'path')
  assert.equal(runningPauseIcon.length, 2)
  assert.equal(runningPauseIcon[0].props.d,
    'M6 5.5h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-5l-3 2v-2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z')
  assert.equal(runningPauseIcon[1].props.d, 'm11 7.1-2.9 4.6h2.4l-1.2 3.6 4.4-5h-2.5z')
  buttons[0].props.onClick()
  buttons[1].props.onClick()
  assert.deepEqual(calls, [['switch', 'main'], ['pause']])

  const disabledTree = render(react, SessionSwitchButton, { ...props, useCandidate: selector => selector(null) })
  const disabledButton = findAll(disabledTree, node => node.type === 'button')[0]
  assert.equal(disabledButton.props.className, buttons[0].props.className)
  assert.equal(disabledButton.props.disabled, true)
  assert.equal(disabledButton.props['aria-label'], 'noCandidate')
  disabledButton.props.onClick()
  assert.deepEqual(calls, [['switch', 'main'], ['pause']])

  const pauseOnly = render(react, SessionSwitchButton, { ...props, useShowButton: selector => selector(false) })
  assert.equal(findAll(pauseOnly, node => node.type === 'button').length, 1)
  assert.equal(findAll(pauseOnly, node => node.props.className === 'dsas-session-control-divider').length, 0)
  const paused = render(react, SessionSwitchButton, { ...props, useAutomaticPaused: selector => selector(true) })
  const pause = findAll(paused, node => node.props['aria-label'] === 'resumeAutomatic')[0]
  assert.equal(pause.props['aria-pressed'], true)
  const resumeIcon = findAll(pause.children[0], node => node.type === 'path')
  assert.equal(resumeIcon.length, 3)
  assert.equal(resumeIcon[2].props.d, 'M4.1 4.1 19.9 19.9')
  assert.equal(pause.props.title, 'resumeAutomatic')
  assert.equal(pause.props['data-paused'], 'true')
  const hidden = render(react, SessionSwitchButton, {
    ...props,
    useShowButton: selector => selector(false),
    usePauseControlEnabled: selector => selector(false),
  })
  assert.equal(hidden, null)
})

test('bundle settings save only changed fields against the current revision', async () => {
  const react = createReact()
  const { SettingsPage } = createUiComponents(react)
  const form = configForm()
  const props = {
    view: 'page',
    useSettings: selector => selector(form.getSnapshot()),
    mutateSettings: form.mutate,
    t: key => key,
  }

  let tree = render(react, SettingsPage, props)
  findAll(tree, node => node.props.role === 'switch')[0].props.onClick()
  tree = render(react, SettingsPage, props)
  findAll(tree, node => node.type === 'input' && node.props.value === 'oldest')[0].props.onChange()
  tree = render(react, SettingsPage, props)
  const save = findAll(tree, node => node.type === 'button' && node.children.includes('save'))[0]
  assert.equal(save.props.disabled, false)
  await save.props.onClick()
  assert.deepEqual(form.mutations, [{
    revision: 7,
    ops: [
      { op: 'set', path: ['showButton'], value: false },
      { op: 'set', path: ['targetOrder'], value: 'oldest' },
    ],
  }])
})

test('bundle settings default the cue to on for existing configs and save only the cue when toggled', async () => {
  const react = createReact()
  const { SettingsPage } = createUiComponents(react)
  const form = configForm({ showButton: false, autoJump: false, targetOrder: 'oldest' })
  const props = {
    view: 'page',
    useSettings: selector => selector(form.getSnapshot()),
    mutateSettings: form.mutate,
    t: key => key,
  }
  const cueToggle = tree => findAll(tree, node => node.props.role === 'switch' && node.props['aria-label'] === 'showSwitchCue')[0]
  let tree = render(react, SettingsPage, props)
  assert.equal(cueToggle(tree).props['aria-checked'], true)
  cueToggle(tree).props.onClick()
  tree = render(react, SettingsPage, props)
  assert.equal(cueToggle(tree).props['aria-checked'], false)
  const save = findAll(tree, node => node.type === 'button' && node.children.includes('save'))[0]
  assert.equal(save.props.disabled, false)
  await save.props.onClick()
  assert.deepEqual(form.mutations, [{
    revision: 7,
    ops: [{ op: 'set', path: ['showSwitchCue'], value: false }],
  }])

  form.source.setSnapshot({ ...form.getSnapshot(), value: { ...form.getSnapshot().value, showSwitchCue: false } })
  const reopened = createReact()
  assert.equal(cueToggle(render(reopened, createUiComponents(reopened).SettingsPage, props)).props['aria-checked'], false)
})

test('bundle settings enable the pause control by default and save its toggle separately', async () => {
  const react = createReact()
  const { SettingsPage } = createUiComponents(react)
  const form = configForm({ showButton: true, autoJump: true, showSwitchCue: true, targetOrder: 'recent' })
  const props = {
    view: 'page',
    useSettings: selector => selector(form.getSnapshot()),
    mutateSettings: form.mutate,
    t: key => key,
  }
  const controlToggle = tree => findAll(tree, node => node.props.role === 'switch'
    && node.props['aria-label'] === 'pauseControlEnabled')[0]

  let tree = render(react, SettingsPage, props)
  assert.equal(controlToggle(tree).props['aria-checked'], true)
  controlToggle(tree).props.onClick()
  tree = render(react, SettingsPage, props)
  assert.equal(controlToggle(tree).props['aria-checked'], false)
  await findAll(tree, node => node.type === 'button' && node.children.includes('save'))[0].props.onClick()
  assert.deepEqual(form.mutations, [{
    revision: 7,
    ops: [{ op: 'set', path: ['pauseControlEnabled'], value: false }],
  }])
})

test('bundle settings default missing speed to slow and save the fast choice', async () => {
  const react = createReact()
  const { SettingsPage } = createUiComponents(react)
  const form = configForm({ showButton: true, autoJump: true, showSwitchCue: true, targetOrder: 'recent' })
  const props = {
    view: 'page',
    useSettings: selector => selector(form.getSnapshot()),
    mutateSettings: form.mutate,
    t: key => key,
  }
  const option = (tree, speed) => findAll(tree, node => node.type === 'input'
    && node.props.name === 'dsh-session-auto-switch-switchSpeed' && node.props.value === speed)[0]

  let tree = render(react, SettingsPage, props)
  assert.equal(option(tree, 'slow').props.checked, true)
  assert.equal(option(tree, 'fast').props.checked, false)
  option(tree, 'fast').props.onChange()
  tree = render(react, SettingsPage, props)
  assert.equal(option(tree, 'fast').props.checked, true)
  const save = findAll(tree, node => node.type === 'button' && node.children.includes('save'))[0]
  await save.props.onClick()
  assert.deepEqual(form.mutations, [{
    revision: 7,
    ops: [{ op: 'set', path: ['switchSpeed'], value: 'fast' }],
  }])
})

test('bundle settings report a rejected save', async () => {
  const react = createReact()
  const { SettingsPage } = createUiComponents(react)
  const form = configForm()
  form.mutate = async () => false
  const props = {
    view: 'page',
    useSettings: selector => selector(form.getSnapshot()),
    mutateSettings: form.mutate,
    t: key => key,
  }

  let tree = render(react, SettingsPage, props)
  findAll(tree, node => node.props.role === 'switch')[0].props.onClick()
  tree = render(react, SettingsPage, props)
  await findAll(tree, node => node.type === 'button' && node.children.includes('save'))[0].props.onClick()
  tree = render(react, SettingsPage, props)
  assert.equal(findAll(tree, node => node.props.role === 'status')[0].children[0], 'saveFailed')
})

test('settings retain edited fields and fence the first save at the revision where editing began', async () => {
  const react = createReact()
  const { SettingsPage } = createUiComponents(react)
  const form = configForm()
  const props = {
    view: 'page',
    useSettings: selector => selector(form.getSnapshot()),
    async mutateSettings(ops, revision) {
      form.mutations.push({ ops, revision })
      return revision === form.getSnapshot().revision
    },
    t: key => key,
  }
  const renderPage = () => render(react, SettingsPage, props)
  const toggle = (tree, label) => findAll(tree, node => node.props['aria-label'] === label)[0]
  const save = tree => findAll(tree, node => node.type === 'button' && node.children.includes('save'))[0]

  toggle(renderPage(), 'showButton').props.onClick()
  form.source.setSnapshot({ ...form.getSnapshot(), revision: 8, value: { ...form.getSnapshot().value, autoJump: false } })
  let tree = renderPage()
  assert.equal(toggle(tree, 'showButton').props['aria-checked'], false)
  assert.equal(toggle(tree, 'autoJump').props['aria-checked'], false)
  await save(tree).props.onClick()
  assert.deepEqual(form.mutations, [{ revision: 7, ops: [{ op: 'set', path: ['showButton'], value: false }] }])

  tree = renderPage()
  assert.equal(toggle(tree, 'showButton').props['aria-checked'], false)
  assert.equal(save(tree).props.disabled, false)
  await save(tree).props.onClick()
  assert.deepEqual(form.mutations[1], { revision: 8, ops: [{ op: 'set', path: ['showButton'], value: false }] })
})

test('settings allow only one pending save and return to the accepted Host values', async () => {
  const react = createReact()
  const { SettingsPage } = createUiComponents(react)
  const form = configForm()
  let finishWrite
  const write = new Promise(resolve => { finishWrite = resolve })
  const props = {
    view: 'page',
    useSettings: selector => selector(form.getSnapshot()),
    async mutateSettings(ops, revision) {
      form.mutations.push({ ops, revision })
      await write
      form.source.setSnapshot({ ...form.getSnapshot(), revision: 8, value: { ...form.getSnapshot().value, showButton: false } })
      return true
    },
    t: key => key,
  }
  const renderPage = () => render(react, SettingsPage, props)
  const toggle = tree => findAll(tree, node => node.props['aria-label'] === 'showButton')[0]
  const save = (tree, label = 'save') => findAll(tree, node => node.type === 'button' && node.children.includes(label))[0]
  toggle(renderPage()).props.onClick()
  const act = save(renderPage()).props.onClick
  const pending = act()
  const duplicate = act()
  const savingDisabled = save(renderPage(), 'saving').props.disabled
  finishWrite()
  await Promise.all([pending, duplicate])
  assert.equal(form.mutations.length, 1)
  assert.equal(savingDisabled, true)
  assert.equal(toggle(renderPage()).props['aria-checked'], false)
  assert.equal(save(renderPage()).props.disabled, true)
})

test('bundle settings distinguish loading from an unavailable Config entry', () => {
  const react = createReact()
  const { SettingsPage } = createUiComponents(react)
  const snapshot = observable({ status: 'loading', value: undefined, revision: undefined, writable: false })
  const props = {
    view: 'page',
    useSettings: selector => selector(snapshot.getSnapshot()),
    mutateSettings: async () => false,
    t: key => key,
  }

  assert.equal(findAll(render(react, SettingsPage, props), node => node.props.role === 'status')[0].children[0], 'loading')
  snapshot.setSnapshot({ status: 'unavailable', value: undefined, revision: undefined, writable: false })
  assert.equal(findAll(render(react, SettingsPage, props), node => node.props.role === 'status')[0].children[0], 'unavailable')
})

test('Host config declares six volatile defaults and manifest dependencies', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const hostSource = await readFile(new URL('../index.js', import.meta.url), 'utf8')
  const bundlePatch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.equal(packageJson.name, PACKAGE_NAME)
  assert.equal(bundlePatch.trim(), `- insert:\n    - id: ${ENTRY_ID}\n      name: '${PACKAGE_NAME}'`)
  assert.match(hostSource, /showButton: Schema\.boolean\(\)\.default\(true\)\.volatile\(\)/)
  assert.match(hostSource, /autoJump: Schema\.boolean\(\)\.default\(true\)\.volatile\(\)/)
  assert.match(hostSource, /showSwitchCue: Schema\.boolean\(\)\.default\(true\)\.volatile\(\)/)
  assert.match(hostSource, /pauseControlEnabled: Schema\.boolean\(\)\.default\(true\)\.volatile\(\)/)
  assert.match(hostSource, /switchSpeed: Schema\.union\(\['fast', 'slow'\]\)\.default\('slow'\)\.volatile\(\)/)
  assert.match(hostSource, /targetOrder: Schema\.union\(\['recent', 'oldest'\]\)\.default\('recent'\)\.volatile\(\)/)
  assert.equal(packageJson.dependencies['@deepseek-ai/schemastery'], '~3.20.0')
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-api-workspace-controller'))
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session-status'))
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'))
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-plugin-manager'))
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'))
  assert.ok(packageJson.dsh.client.inject.includes('@deepseek-ai/dsh-client-shortcuts'))
})

test('built Client entry registers the configured plugin and service dependencies', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const packageLock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'))
  const clientSource = await readFile(new URL('../dist/client.js', import.meta.url), 'utf8')
  const react = createReact()
  const clock = createMotionClock()
  let registration
  const sandbox = {
    ...clock,
    window: {
      __ModuleLoader__: {
        load(value) { registration = value },
      },
    },
  }

  vm.runInNewContext(clientSource, sandbox)
  assert.equal(registration.id, packageJson.name)
  const loadedPlugin = registration.factory(name => {
    assert.equal(name, 'react')
    return react
  })
  assert.deepEqual(Array.from(loadedPlugin.inject), [
    'sessions', 'workspaces', 'uiSession', 'uiSession:sessionStatus', 'uiWorkspace', 'slots', 'locale', 'configForms', 'shortcuts',
  ])
  assert.equal(typeof loadedPlugin.apply, 'function')
  assert.equal(packageJson.version, '0.1.3')
  assert.equal(packageJson.engines.dsh, '>=0.4.0-rc.1 <0.5.0-0')
  assert.equal(packageLock.version, packageJson.version)
  assert.equal(packageLock.packages[''].version, packageJson.version)
  assert.equal(packageLock.packages[''].engines.dsh, packageJson.engines.dsh)

  const main = session('main', { retainedBy: { mainView: 1 } })
  const candidate = session('candidate', { updatedAt: 10 })
  const pending = session('pending', { updatedAt: 5 })
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'candidate', 'pending'], byId: { main, candidate, pending } },
    statuses: new Map([
      ['main', status(true)], ['candidate', status(false, true)], ['pending', status(true, false, approval('pending', 'a1'))],
    ]),
    readingReady: true,
  })
  loadedPlugin.apply(setup.ctx, setup.config)
  assert.deepEqual(setup.navigations, [])
  const cue = setup.registeredSlots.find(slot => slot.spec.name === 'conversation.input.overlay').spec.inject().cue
  assert.equal(cue.getSnapshot().phase, 'before')
  clock.advance(SLOW_PREVIEW_MS)
  assert.deepEqual(setup.navigations, ['pending'])
  assert.equal(cue.getSnapshot().phase, 'after')
  const composer = setup.registeredSlots.find(slot => slot.spec.id === SWITCH_BUTTON_ID)
  assert.equal(composer.spec.locale, 'dsh.sessionAutoSwitch')
  const settings = setup.registeredSlots.find(slot => slot.spec.name === 'plugins.bundle.config')
  assert.equal(settings.spec.key, packageJson.name)
  assert.equal(settings.spec.locale, composer.spec.locale)
  const settingsInjection = settings.spec.inject()
  assert.equal(settingsInjection.hooks.settings, setup.settingsForm)
  assert.equal(settingsInjection.hooks.shortcutCatalog, setup.ctx.shortcuts.catalog)
  assert.equal(settingsInjection.hooks.shortcutConfig, setup.ctx.shortcuts.config)
  assert.equal(settingsInjection.hooks.fixedShortcuts, setup.ctx.shortcuts.fixedCatalog)
  assert.equal(settingsInjection.shortcutService, setup.ctx.shortcuts)
  assert.equal(settingsInjection.hooks.settings.getSnapshot().status, 'ready')
  assert.equal(typeof settingsInjection.hooks.settings.subscribe, 'function')
  assert.equal(typeof settingsInjection.mutateSettings, 'function')
  assert.deepEqual(setup.configFormRequests, [ENTRY_ID])
  assert.equal(await settingsInjection.mutateSettings([{ op: 'set', path: ['autoJump'], value: false }], 7), true)
  assert.deepEqual(setup.settingsForm.mutations, [{
    ops: [{ op: 'set', path: ['autoJump'], value: false }],
    revision: 7,
  }])
  assert.ok(!setup.registeredSlots.some(slot => slot.spec.name === 'plugins.row.config'))
  assert.ok(setup.shortcutCommands.has(MANUAL_SHORTCUT_ID))
  assert.ok(setup.shortcutCommands.has(PAUSE_SHORTCUT_ID))
  dispose(setup)
  assert.equal(setup.shortcutCommands.size, 0)
  assert.equal(clock.pendingTimers(), 0)
  assert.equal(clock.listenerCount(), 0)
})

const pageShortcutContext = { region: 'page', modal: null, target: null }

test('shortcut uses the configured fast cue when the button and automatic switching are off', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const pending = session('pending')
  const clock = createMotionClock()
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'pending'], byId: { main, pending } },
    statuses: new Map([['main', status(false)], ['pending', status(true, false, approval('pending', 'a1'))]]),
    readingReady: true,
    configValues: { showButton: false, autoJump: false, switchSpeed: 'fast' },
  })
  createTestPlugin(clock).plugin.apply(setup.ctx, setup.config)
  const command = setup.shortcutCommands.get(MANUAL_SHORTCUT_ID)
  const cue = setup.registeredSlots.find(slot => slot.spec.name === 'conversation.input.overlay').spec.inject().cue
  assert.equal(command.resolve({ ...pageShortcutContext, region: 'terminal' }).status, 'pass')
  assert.equal(command.resolve({ ...pageShortcutContext, modal: 'settings' }).status, 'pass')
  assert.equal(cue.getSnapshot(), null)
  const resolved = command.resolve({ ...pageShortcutContext, region: 'editable' })
  assert.equal(resolved.status, 'handled')
  resolved.run()
  assert.equal(cue.getSnapshot().mode, 'manual')
  assert.equal(cue.getSnapshot().phase, 'before')
  assert.equal(cue.getSnapshot().timing.speed, 'fast')
  clock.advance(299)
  assert.deepEqual(setup.navigations, [])
  clock.advance(1)
  assert.deepEqual(setup.navigations, ['pending'])
  assert.equal(cue.getSnapshot().phase, 'after')
  clock.advance(550)
  assert.equal(cue.getSnapshot(), null)
  assert.equal(command.resolve(pageShortcutContext).status, 'pass')
  dispose(setup)
  assert.equal(setup.shortcutCommands.size, 0)
})

test('a resolved shortcut does not retarget if the candidate changes before execution', () => {
  const main = session('main', { retainedBy: { mainView: 1 } })
  const target = session('target')
  const another = session('another')
  const setup = createContext({
    list: { phase: 'ready', ids: ['main', 'target', 'another'], byId: { main, target, another } },
    statuses: new Map([['main', status(false)], ['target', status(false, true)], ['another', status(false)]]),
    readingReady: true,
    configValues: { showSwitchCue: false },
  })
  const clock = createMotionClock()
  createTestPlugin(clock).plugin.apply(setup.ctx, setup.config)
  const command = setup.shortcutCommands.get(MANUAL_SHORTCUT_ID)
  const resolved = command.resolve(pageShortcutContext)
  setup.statusStore.setSnapshot(new Map([['main', status(false)], ['target', status(false)], ['another', status(false, true)]]))
  assert.equal(resolved.run(), false)
  assert.deepEqual(setup.navigations, [])
  command.resolve(pageShortcutContext).run()
  clock.advance(SLOW_PREVIEW_MS - 1)
  assert.deepEqual(setup.navigations, [])
  clock.advance(1)
  assert.deepEqual(setup.navigations, ['another'])
  dispose(setup)
})

test('an occupied registered default is omitted only in the colliding profile', () => {
  const attempts = []
  let accepted
  const unbind = () => {}
  const shortcuts = { register(command) {
    attempts.push({ ...command.defaults })
    if (command.defaults['web:macos']) throw new Error(`Conflicting shortcut defaults: ${command.id} and session.other (web:macos)`)
    accepted = command
    return unbind
  } }
  assert.equal(registerManualShortcut(shortcuts, key => key, () => null), unbind)
  assert.deepEqual(Object.keys(attempts[0]).sort(), ['desktop:macos', 'desktop:windows', 'web:macos', 'web:windows'])
  assert.deepEqual(accepted.defaults['web:windows'], { code: 'KeyJ', modifiers: ['primary', 'alt', 'shift'] })
  assert.equal(accepted.defaults['web:macos'], undefined)
  assert.equal(accepted.resolve(pageShortcutContext).status, 'pass')
  assert.throws(() => registerManualShortcut({ register() { throw new Error('Registration unavailable') } }, key => key, () => null),
    /Registration unavailable/)
})

test('manual shortcut defaults use physical Ctrl+J on Desktop and retain the Web bindings', () => {
  let command
  registerManualShortcut({ register(value) { command = value; return () => {} } }, key => key, () => null)
  assert.deepEqual(command.defaults['desktop:macos'], { code: 'KeyJ', modifiers: ['control'] })
  assert.deepEqual(command.defaults['desktop:windows'], { code: 'KeyJ', modifiers: ['control'] })
  assert.deepEqual(command.defaults['web:macos'], { code: 'KeyJ', modifiers: ['primary', 'alt', 'shift'] })
  assert.deepEqual(command.defaults['web:windows'], { code: 'KeyJ', modifiers: ['primary', 'alt', 'shift'] })
  assert.equal(command.defaults['desktop:linux'], undefined)
  assert.equal(command.defaults['web:linux'], undefined)
})

const keyEvent = (code, options = {}) => ({ code, key: code, ...options })

test('physical recording ignores repeat and IME, preserves Tab, and captures only a released combination', () => {
  const bindings = []
  const rejected = []
  const input = createShortcutCapture({ capture: binding => bindings.push(binding), reject: error => rejected.push(error) })
  assert.equal(input.down(keyEvent('Tab', { shiftKey: true })), false)
  assert.equal(input.down(keyEvent('KeyK', { isComposing: true })), false)
  assert.equal(input.down(keyEvent('KeyK', { getModifierState: name => name === 'AltGraph' })), false)
  assert.equal(input.down(keyEvent('KeyE', { key: 'Dead', altKey: true })), false)
  assert.equal(input.down(keyEvent('KeyA')), false)
  assert.equal(input.up(keyEvent('KeyA')), false)
  input.down(keyEvent('ControlLeft', { ctrlKey: true }))
  input.down(keyEvent('KeyJ', { ctrlKey: true, altKey: true, shiftKey: true }))
  input.down(keyEvent('KeyJ', { repeat: true }))
  assert.deepEqual(bindings, [])
  input.up(keyEvent('KeyJ'))
  assert.deepEqual(bindings, [{ code: 'KeyJ', modifiers: ['control', 'alt', 'shift'] }])
  input.down(keyEvent('KeyL'))
  input.down(keyEvent('KeyK'))
  input.up(keyEvent('KeyL'))
  input.up(keyEvent('KeyK'))
  assert.deepEqual(rejected, ['shortcutOneKey'])
  assert.equal(bindings.length, 1)
})

test('Desktop recording supports two overlapping keys, cancels on reset, and accepts macOS Command release', () => {
  const bindings = []
  const input = createShortcutCapture({ supportsPair: true, capture: binding => bindings.push(binding), reject: assert.fail })
  input.down(keyEvent('KeyX', { metaKey: true }))
  input.down(keyEvent('KeyY', { metaKey: true }))
  input.up(keyEvent('MetaLeft'))
  assert.deepEqual(bindings, [{ code: 'KeyX', secondCode: 'KeyY', modifiers: ['meta'] }])
  input.down(keyEvent('KeyJ', { metaKey: true }))
  input.reset()
  input.up(keyEvent('KeyJ'))
  assert.equal(bindings.length, 1)
})

test('shortcut recording captures modifiers pressed after the ordinary key', () => {
  const bindings = []
  const input = createShortcutCapture({ capture: binding => bindings.push(binding), reject: assert.fail })

  input.down(keyEvent('KeyJ'))
  input.down(keyEvent('ControlLeft', { ctrlKey: true }))
  input.up(keyEvent('KeyJ', { ctrlKey: true }))

  assert.deepEqual(bindings, [{ code: 'KeyJ', modifiers: ['control'] }])
})

test('shortcut recording retains a modifier released before the ordinary key', () => {
  const bindings = []
  const input = createShortcutCapture({ capture: binding => bindings.push(binding), reject: assert.fail })

  input.down(keyEvent('KeyJ'))
  input.down(keyEvent('ControlLeft', { ctrlKey: true }))
  input.up(keyEvent('ControlLeft'))
  input.up(keyEvent('KeyJ'))

  assert.deepEqual(bindings, [{ code: 'KeyJ', modifiers: ['control'] }])
})

function shortcutRowFixture({ target, edit, describe, shortcutId = MANUAL_SHORTCUT_ID } = {}) {
  const react = createReact()
  const view = createShortcutSettings(react)
  const base = { id: shortcutId, binding: { code: 'KeyJ' }, keys: ['Ctrl', '+', 'J'], modified: true, conflicts: [], issue: null }
  const config = observable({ status: 'ready', revision: 'revision-1' })
  const catalog = observable([{ ...base, ...target }, ...(shortcutId === PAUSE_SHORTCUT_ID
    ? [{ id: MANUAL_SHORTCUT_ID, label: 'Manually switch sessions' }] : [])])
  const fixed = observable([{ id: 'fixed.submit', label: 'Submit message' }])
  const edits = []
  const props = {
    t: key => key,
    service: {
      describeBinding: binding => ({
        binding,
        issue: null,
        conflicts: describe?.(binding) ?? (binding.code === 'KeyB' ? ['fixed.submit'] : [shortcutId]),
      }),
      edit: async (operation, revision) => { edits.push({ operation, revision }); return edit?.() ?? { status: 'saved' } },
    },
    useShortcutConfig: selector => selector(config.getSnapshot()),
    useShortcutCatalog: selector => selector(catalog.getSnapshot()),
    useFixedShortcuts: selector => selector(fixed.getSnapshot()),
    shortcutId,
  }
  const draw = () => render(react, view, props)
  const button = label => findAll(draw(), node => node.type === 'button' && node.children[0] === label)[0]
  const recorder = () => findAll(draw(), node => typeof node.type === 'function')[0]?.props
  const message = () => findAll(draw(), node => node.props.role === 'status')[0].children[0]
  return { draw, button, recorder, message, edits, config }
}

test('pause shortcut settings edit their own unbound-by-default command id', async () => {
  const row = shortcutRowFixture({
    shortcutId: PAUSE_SHORTCUT_ID,
    target: { binding: null, keys: [], modified: false },
  })
  assert.ok(row.button('shortcutRecord'))
  row.button('shortcutRecord').props.onClick()
  await row.recorder().onCapture({ code: 'KeyP', modifiers: ['control', 'shift'] })
  assert.deepEqual(row.edits, [{
    operation: {
      id: PAUSE_SHORTCUT_ID,
      type: 'set',
      binding: { code: 'KeyP', modifiers: ['control', 'shift'] },
    },
    revision: 'revision-1',
  }])
})

test('recording the pause shortcut reports a manual shortcut collision without editing either binding', () => {
  const row = shortcutRowFixture({
    shortcutId: PAUSE_SHORTCUT_ID,
    target: { binding: null, keys: [], modified: false },
    describe: () => [MANUAL_SHORTCUT_ID],
  })
  row.button('shortcutRecord').props.onClick()
  row.recorder().onCapture({ code: 'KeyJ', modifiers: ['control'] })
  assert.equal(row.message(), 'shortcutConflict Manually switch sessions')
  assert.deepEqual(row.edits, [])
})

test('shortcut setting displays effective keys and suppresses a displaced default', () => {
  const bound = shortcutRowFixture()
  assert.deepEqual(findAll(bound.draw(), node => node.type === 'kbd').map(node => node.children[0]), ['Ctrl', 'J'])
  assert.ok(bound.button('shortcutChange'))
  const conflict = shortcutRowFixture({ target: { modified: false, conflicts: ['fixed.submit'] } })
  assert.equal(findAll(conflict.draw(), node => node.type === 'kbd').length, 0)
  assert.ok(conflict.button('shortcutRecord'))
  assert.equal(conflict.message(), 'shortcutConflict Submit message')
})

test('recording reports occupied keys inline, leaves the accepted binding alone, and Esc exits', () => {
  const row = shortcutRowFixture()
  row.button('shortcutChange').props.onClick()
  row.recorder().onCapture({ code: 'KeyB', modifiers: ['meta'] })
  assert.equal(row.message(), 'shortcutConflict Submit message')
  assert.deepEqual(row.edits, [])
  const group = findAll(row.draw(), node => node.props.role === 'group')[0]
  let consumed = false
  group.props.onKeyDownCapture({ key: 'Escape', preventDefault: () => { consumed = true }, stopPropagation() {} })
  assert.equal(consumed, true)
  assert.equal(row.recorder(), undefined)
  assert.ok(row.button('shortcutChange'))
})

test('shortcut settings capture the reviewed revision and require a new gesture after a stale response', async () => {
  const row = shortcutRowFixture({ edit: () => ({ status: 'stale' }) })
  row.button('shortcutChange').props.onClick()
  await row.recorder().onCapture({ code: 'KeyM', modifiers: ['meta', 'shift'] })
  assert.deepEqual(row.edits, [{ operation: { id: MANUAL_SHORTCUT_ID, type: 'set', binding: { code: 'KeyM', modifiers: ['meta', 'shift'] } }, revision: 'revision-1' }])
  assert.equal(row.message(), 'shortcutStale')
  assert.equal(row.recorder(), undefined)
  row.button('shortcutChange').props.onClick()
  row.config.setSnapshot({ status: 'ready', revision: 'revision-2' })
  row.recorder().onCapture({ code: 'KeyM', modifiers: ['meta', 'shift'] })
  assert.equal(row.edits.length, 1)
  assert.equal(row.message(), 'shortcutStale')
})

test('shortcut clear and restore are separate immediate edits using the DSH shortcut revision', async () => {
  const row = shortcutRowFixture()
  await row.button('shortcutClear').props.onClick()
  await row.button('shortcutReset').props.onClick()
  assert.deepEqual(row.edits, [
    { operation: { id: MANUAL_SHORTCUT_ID, type: 'set', binding: null }, revision: 'revision-1' },
    { operation: { id: MANUAL_SHORTCUT_ID, type: 'reset' }, revision: 'revision-1' },
  ])
  const cleared = shortcutRowFixture({ target: { keys: [], binding: null } })
  assert.ok(cleared.button('shortcutRecord'))
  assert.equal(cleared.button('shortcutClear').props.disabled, true)
  assert.equal(cleared.button('shortcutReset').props.disabled, false)
})

for (const status of ['saved', 'write-failed']) {
  test(`leaving the recorder releases it even while a ${status} write is pending`, async () => {
    let complete
    const delayed = new Promise(resolve => { complete = resolve })
    const row = shortcutRowFixture({ edit: () => delayed })
    row.button('shortcutChange').props.onClick()
    const saving = row.recorder().onCapture({ code: 'KeyM', modifiers: ['meta', 'shift'] })
    const group = findAll(row.draw(), node => node.props.role === 'group')[0]
    assert.equal(group.props['aria-busy'], true)
    group.props.onBlur({ currentTarget: { contains: () => false }, relatedTarget: { nodeType: 1 } })
    assert.equal(row.recorder(), undefined)
    complete({ status })
    await saving
    assert.equal(row.recorder(), undefined)
    assert.equal(row.message(), status === 'saved' ? 'shortcutSaved' : 'shortcutWriteFailed')
  })
}
