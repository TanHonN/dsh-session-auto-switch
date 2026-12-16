import { isQuestionInteraction, mainViewSessionId, selectCandidate } from './candidate-policy.js'
import { releaseResources, rollbackResources } from './resource-cleanup.js'
import { createSnapshotStore } from './snapshot-store.js'
import { createCueTimeline, getCueTiming, REDUCED_MOTION_QUERY } from './switch-cue.js'

/** Observe DSH state and own navigation; the cue timeline only tracks visual phases. */
export function installCoordinator(ctx, config, motionPlatform = globalThis) {
  const list = ctx.sessions.list
  const sessionStatus = ctx.uiSession.sessionStatus
  const readingReady = sessionStatus.readingReady
  const manualTarget = createSnapshotStore(null)
  const cue = createCueTimeline(motionPlatform, reconcile)
  const questions = watchQuestionCards(reconcile)
  const automaticallyOpenedRequests = new Set()

  const read = (field, fallback) => {
    const value = config?.[field]?.get?.()
    return value === undefined ? fallback : value
  }
  const canAnimate = () => read('showSwitchCue', true) !== false && motionPreference?.matches === false
  let motionPreference
  let active = false
  let evaluating = false
  let evaluateAgain = false
  let opening = false

  function readInputs() {
    return {
      catalog: list.getSnapshot(),
      statuses: sessionStatus.getSnapshot(),
      ready: readingReady.getSnapshot(),
      targetOrder: read('targetOrder', 'recent'),
      switchSpeed: config?.switchSpeed?.get?.(),
    }
  }

  function choose({ catalog, statuses, ready, targetOrder }, mode) {
    const automatic = mode === 'automatic'
    return selectCandidate(catalog, statuses, ready, {
      targetOrder,
      requireRunningCurrent: automatic,
      skippedRequestKeys: automatic ? automaticallyOpenedRequests : undefined,
    })
  }

  function openSelection(selection, mode, timing) {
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

    if (active && timing && canAnimate() && mainViewSessionId(list.getSnapshot()) === targetId) {
      cue.fade(selection, mode, timing)
    } else {
      cue.clear()
    }
  }

  function reconcileCue(inputs, manual) {
    const frame = cue.frames.getSnapshot()
    const mode = frame?.mode ?? 'automatic'
    if (frame !== null) {
      const expectedView = frame.phase === 'before' ? frame.sessionId : frame.targetId
      if (mainViewSessionId(inputs.catalog) !== expectedView) {
        // A departure invalidates the old cue; do not initiate another switch in this pass.
        cue.clear()
        return
      }
    }
    if (mode === 'automatic' && read('autoJump', true) !== true) {
      cue.clear()
      return
    }

    const animated = canAnimate()
    const timing = getCueTiming(inputs.switchSpeed)
    if (frame?.phase === 'after') {
      if (!animated) cue.clear()
      if (read('autoJump', true) !== true) return
      const nextAutomatic = choose(inputs, 'automatic')
      if (nextAutomatic === null) return
      if (animated) cue.preview(nextAutomatic, 'automatic', timing)
      else openSelection(nextAutomatic, 'automatic', null)
      return
    }

    const selection = mode === 'manual' ? manual : choose(inputs, mode)
    const sameTargetPreview = frame?.phase === 'before' && sameSelection(selection, frame)
    const samePreview = sameTargetPreview && frame.timing === timing
    // Manual gestures must not change destinations; automatic previews may be replaced by a new best target.
    if (selection === null || (mode === 'manual' && !sameTargetPreview)) {
      cue.clear()
    } else if (!animated || (samePreview && cue.previewElapsed(frame))) {
      openSelection(selection, mode, animated ? frame.timing : null)
    } else if (!samePreview) {
      cue.preview(selection, mode, timing)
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
        questions.sync(inputs.statuses)
        if (!active || evaluateAgain) continue
        const manual = choose(inputs, 'manual')
        const previous = manualTarget.getSnapshot()
        if (manual?.sessionId !== previous?.sessionId || manual?.targetId !== previous?.targetId) {
          manualTarget.set(manual === null ? null : { sessionId: manual.sessionId, targetId: manual.targetId })
        }
        if (active && !evaluateAgain && !opening) reconcileCue(inputs, manual)
      } while (active && evaluateAgain)
    } finally {
      evaluating = false
    }
  }

  ctx.effect(() => {
    const cleanups = [
      () => manualTarget.set(null),
      cue.clear,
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
        motionPreference.addEventListener('change', reconcile)
        cleanups.push(() => motionPreference.removeEventListener('change', reconcile))
      }
      cleanups.push(list.subscribe(reconcile))
      cleanups.push(sessionStatus.subscribe(reconcile))
      cleanups.push(readingReady.subscribe(reconcile))
      for (const field of ['autoJump', 'showSwitchCue', 'switchSpeed', 'targetOrder']) {
        const ref = config?.[field]
        if (ref?.subscribe) cleanups.push(ref.subscribe(reconcile))
      }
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
      if (canAnimate()) cue.preview(selection, 'manual', getCueTiming(current.switchSpeed))
      else openSelection(selection, 'manual', null)
      return true
    }
  }

  return {
    manualTarget,
    switchCue: cue.frames,
    resolveManualSwitch,
    switchManually: sessionId => resolveManualSwitch(sessionId)?.() ?? false,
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
