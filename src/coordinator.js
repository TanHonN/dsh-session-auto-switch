import { isQuestionInteraction, mainViewSessionId, selectCandidate } from './candidate-policy.js'
import { releaseResources, rollbackResources } from './resource-cleanup.js'
import { createSnapshotStore } from './snapshot-store.js'
import { createCueTimeline, getCueTiming, REDUCED_MOTION_QUERY } from './switch-cue.js'

/** Observe DSH state, schedule navigation, and revalidate each switch before opening. */
export function installCoordinator(ctx, config, motionPlatform = globalThis) {
  const list = ctx.sessions.list
  const workspaceList = ctx.workspaces.list
  const sessionStatus = ctx.uiSession.sessionStatus
  const readingReady = sessionStatus.readingReady
  const manualTarget = createSnapshotStore(null)
  const automaticPaused = createSnapshotStore(false)
  const cue = createCueTimeline(motionPlatform)
  const questions = watchQuestionCards(reconcile)
  const automaticallyOpenedRequests = new Set()

  const read = (field, fallback) => {
    const value = config?.[field]?.get?.()
    return value === undefined ? fallback : value
  }
  const pauseControlEnabled = () => read('pauseControlEnabled', true) !== false
  const canAnimate = () => read('showSwitchCue', true) !== false && motionPreference?.matches === false
  const now = () => motionPlatform.performance?.now() ?? Date.now()
  let motionPreference
  let pendingSwitch = null
  let navigationTimer
  let active = false
  let evaluating = false
  let evaluateAgain = false
  let opening = false

  function readInputs() {
    const workspace = workspaceList.getSnapshot()
    return {
      catalog: list.getSnapshot(),
      archivedSessionIds: workspace.phase === 'ready' && workspace.state === 'idle' && Array.isArray(workspace.archivedSessionIds)
        ? new Set(workspace.archivedSessionIds) : null,
      statuses: sessionStatus.getSnapshot(),
      ready: readingReady.getSnapshot(),
      targetOrder: read('targetOrder', 'recent'),
      switchSpeed: config?.switchSpeed?.get?.(),
    }
  }

  function choose({ catalog, archivedSessionIds, statuses, ready, targetOrder }, mode) {
    if (archivedSessionIds === null) return null
    const automatic = mode === 'automatic'
    return selectCandidate(catalog, statuses, ready, {
      archivedSessionIds,
      targetOrder,
      requireRunningCurrent: automatic,
      skippedRequestKeys: automatic ? automaticallyOpenedRequests : undefined,
    })
  }

  function clearPendingSwitch() {
    if (navigationTimer !== undefined) motionPlatform.clearTimeout(navigationTimer)
    navigationTimer = undefined
    pendingSwitch = null
  }

  function cancelSwitch() {
    clearPendingSwitch()
    cue.clear()
  }

  function refreshCue() {
    if (!canAnimate()) cue.clear()
    else if (pendingSwitch !== null) {
      cue.preview(pendingSwitch, Math.max(0, now() - pendingSwitch.startedAt))
    }
  }

  function scheduleSwitch(selection, mode, timing) {
    clearPendingSwitch()
    const plan = { selection, mode, timing, startedAt: now(), elapsed: false }
    pendingSwitch = plan
    navigationTimer = motionPlatform.setTimeout(() => {
      if (pendingSwitch !== plan) return
      navigationTimer = undefined
      plan.elapsed = true
      reconcile()
    }, timing.riseMs + timing.holdMs)
    if (canAnimate()) cue.preview(plan, 0)
    else cue.clear()
  }

  function openSelection(selection, { mode, timing }) {
    clearPendingSwitch()
    const { targetId, requestKey } = selection
    const remember = mode === 'automatic' && requestKey !== null
    if (remember) automaticallyOpenedRequests.add(requestKey)
    opening = true
    try {
      ctx.uiWorkspace.openSession(targetId)
    } catch (error) {
      if (remember) automaticallyOpenedRequests.delete(requestKey)
      cue.clear()
      throw error
    } finally {
      opening = false
    }

    if (active && canAnimate() && mainViewSessionId(list.getSnapshot()) === targetId) {
      cue.fade(selection, mode, timing)
    } else {
      cue.clear()
    }
  }

  function reconcileSwitch(inputs, manual) {
    let plan = pendingSwitch
    const current = mainViewSessionId(inputs.catalog)
    if (plan !== null && current !== plan.selection.sessionId) {
      const wasAutomatic = plan.mode === 'automatic'
      cancelSwitch()
      // A user navigation invalidates the old automatic source, but the new
      // running source still needs its own automatic evaluation. Manual
      // gestures must never be replaced with an automatic jump.
      if (!wasAutomatic) return
      plan = null
    }
    const autoJump = read('autoJump', true) === true
    const frame = cue.frames.getSnapshot()
    if (frame?.phase === 'after' && (frame.targetId !== current || (frame.mode === 'automatic' && !autoJump))) {
      cue.clear()
    }
    const mode = plan?.mode ?? 'automatic'
    if (mode === 'automatic' && (!autoJump || automaticPaused.getSnapshot())) {
      if (plan !== null) cancelSwitch()
      return
    }
    const selection = mode === 'manual' ? manual : choose(inputs, mode)
    const sameTarget = plan !== null && sameSelection(selection, plan.selection)
    // A manual gesture keeps its chosen destination. Automatic switches can follow a new best target.
    if (selection === null || (mode === 'manual' && !sameTarget)) {
      if (plan !== null) cancelSwitch()
      return
    }
    const timing = getCueTiming(inputs.switchSpeed)
    if (!sameTarget || plan.timing !== timing) {
      scheduleSwitch(selection, mode, timing)
    } else if (plan.elapsed) {
      openSelection(selection, plan)
    }
  }

  // Workspace navigation and snapshot listeners can notify synchronously. Do not navigate using a superseded pass.
  function reconcile() {
    if (!active) return
    if (evaluating) {
      evaluateAgain = true
      return
    }
    evaluating = true
    try {
      do {
        evaluateAgain = false
        const inputs = readInputs()
        if (!pauseControlEnabled() && automaticPaused.getSnapshot()) automaticPaused.set(false)
        questions.sync(inputs.statuses)
        if (!active || evaluateAgain) continue
        const manual = choose(inputs, 'manual')
        const previous = manualTarget.getSnapshot()
        if (manual?.sessionId !== previous?.sessionId || manual?.targetId !== previous?.targetId) {
          manualTarget.set(manual === null ? null : { sessionId: manual.sessionId, targetId: manual.targetId })
        }
        if (active && !evaluateAgain && !opening) reconcileSwitch(inputs, manual)
      } while (active && evaluateAgain)
    } finally {
      evaluating = false
    }
  }

  ctx.effect(() => {
    const cleanups = [
      () => manualTarget.set(null),
      () => automaticPaused.set(false),
      cancelSwitch,
      () => automaticallyOpenedRequests.clear(),
      questions.clear,
    ]
    const stop = () => {
      active = false
      releaseResources(cleanups)
    }
    try {
      motionPreference = motionPlatform.matchMedia?.(REDUCED_MOTION_QUERY)
      if (motionPreference?.addEventListener) {
        motionPreference.addEventListener('change', refreshCue)
        cleanups.push(() => motionPreference.removeEventListener('change', refreshCue))
      }
      cleanups.push(list.subscribe(reconcile))
      cleanups.push(workspaceList.subscribe(reconcile))
      cleanups.push(sessionStatus.subscribe(reconcile))
      cleanups.push(readingReady.subscribe(reconcile))
      for (const field of ['autoJump', 'pauseControlEnabled', 'switchSpeed', 'targetOrder']) {
        const ref = config?.[field]
        if (ref?.subscribe) cleanups.push(ref.subscribe(reconcile))
      }
      if (config?.showSwitchCue?.subscribe) cleanups.push(config.showSwitchCue.subscribe(refreshCue))
      active = true
      reconcile()
    } catch (error) {
      rollbackResources(stop, error)
    }
    return stop
  }, 'dsh-session-auto-switch: observe and navigate')

  function resolveManualSwitch(sessionId) {
    if (!active || opening) return null
    const selection = choose(readInputs(), 'manual')
    if (selection === null || (sessionId !== undefined && selection.sessionId !== sessionId)) return null
    return () => {
      // Shortcut resolution and execution are distinct; a resolved gesture must not open a different target.
      if (!active || opening) return false
      const current = readInputs()
      if (!sameSelection(choose(current, 'manual'), selection)) return false
      scheduleSwitch(selection, 'manual', getCueTiming(current.switchSpeed))
      return true
    }
  }

  function toggleAutomaticPause() {
    if (!active || !pauseControlEnabled()) return false
    const paused = !automaticPaused.getSnapshot()
    automaticPaused.set(paused)
    reconcile()
    return true
  }

  function resolvePauseToggle() {
    if (!active || !pauseControlEnabled()) return null
    return toggleAutomaticPause
  }

  return {
    manualTarget,
    automaticPaused,
    switchCue: cue.frames,
    resolveManualSwitch,
    resolvePauseToggle,
    switchManually: sessionId => resolveManualSwitch(sessionId)?.() ?? false,
    toggleAutomaticPause,
  }
}

function sameSelection(selection, frame) {
  return selection !== null && selection.sessionId === frame.sessionId
    && selection.targetId === frame.targetId && selection.requestKey === frame.requestKey
}

// The status table can keep the same question object when its answer channel changes.
function watchQuestionCards(onChange) {
  const subscriptions = new Map()
  return {
    sync(statuses) {
      const current = new Set()
      for (const { pendingInteraction } of statuses.values()) {
        if (isQuestionInteraction(pendingInteraction) && typeof pendingInteraction.subscribe === 'function'
          && typeof pendingInteraction.getSnapshot === 'function') {
          current.add(pendingInteraction)
        }
      }
      for (const [question, release] of subscriptions) {
        if (current.has(question)) continue
        subscriptions.delete(question)
        release()
      }
      for (const question of current) {
        if (subscriptions.has(question)) continue
        let card = question.getSnapshot()
        subscriptions.set(question, question.subscribe(() => {
          const next = question.getSnapshot()
          const changed = card.state !== next.state || card.channel !== next.channel || card.closed !== next.closed
          card = next
          if (changed) onChange()
        }))
      }
    },
    clear() {
      const releases = [...subscriptions.values()]
      subscriptions.clear()
      releaseResources(releases)
    },
  }
}
