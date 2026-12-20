window.__ModuleLoader__.load({
  id: "dsh-session-auto-switch",
  factory(require) {
    const React = require('react')
    // src/candidate-policy.js
    function mainViewSessionId(listState) {
      const byId = listState?.byId
      if (byId === null || typeof byId !== 'object') return undefined
      const current = Object.values(byId).find(row => (row?.retainedBy?.mainView ?? 0) > 0)
      return typeof current?.id === 'string' ? current.id : undefined
    }

    /** Return the current Session, best target, and optional pending request identity. */
    function selectCandidate(listState, statusSnapshot, readingReady, options = {}) {
      if (listState?.phase !== 'ready' || readingReady !== true) return null
      if (statusSnapshot === null || typeof statusSnapshot?.get !== 'function') return null

      const byId = listState.byId
      if (byId === null || typeof byId !== 'object') return null
      const sessionId = mainViewSessionId(listState)
      if (sessionId === undefined) return null
      if (options.requireRunningCurrent !== false) {
        const status = statusSnapshot.get(sessionId)
        if (status?.running !== true || pendingState(status.pendingInteraction, sessionId) !== null) return null
      }
      if (!Array.isArray(listState.ids)) return null

      const candidates = []
      for (const id of listState.ids) {
        const row = byId[id]
        if (typeof id !== 'string' || row?.id !== id || id === sessionId) continue
        if (options.archivedSessionIds?.has(id)) continue
        if (row.blank !== false || row.origin === 'subagent' || row.origin === 'side') continue
        if (!Number.isFinite(row.updatedAt)) continue

        const status = statusSnapshot.get(id)
        const interaction = status?.pendingInteraction
        const pending = pendingState(interaction, id)
        if (pending === 'unready') continue
        if (pending === 'waiting') {
          const requestKey = JSON.stringify([id, interaction.kind, interaction.key])
          if (!options.skippedRequestKeys?.has(requestKey)) candidates.push({ row, requestKey })
        } else if (status?.running === false && status.completionUnread === true) {
          candidates.push({ row, requestKey: null })
        }
      }

      const direction = options.targetOrder === 'oldest' ? 1 : -1
      candidates.sort((left, right) => Number(left.requestKey === null) - Number(right.requestKey === null)
        || direction * (left.row.updatedAt - right.row.updatedAt)
        || compareIds(left.row.id, right.row.id))
      const target = candidates[0]
      return target === undefined ? null : { sessionId, targetId: target.row.id, requestKey: target.requestKey }
    }

    function isQuestionInteraction(interaction) {
      return interaction?.kind === 'question' || interaction?.kind === 'plan-review'
    }

    /** Null means there is no blocking request; an unready projection cannot be selected. */
    function pendingState(interaction, sessionId) {
      if (interaction == null) return null
      if (interaction.sessionId !== sessionId || typeof interaction.key !== 'string' || !interaction.key) return 'unready'
      if (interaction.kind === 'approval') {
        if (interaction.answerable === true) return 'waiting'
        return interaction.answerable === false ? null : 'unready'
      }
      if (!isQuestionInteraction(interaction)) return 'unready'
      if (interaction.review !== undefined) return null
      const card = interaction.getSnapshot?.()
      if (card?.closed === true || card?.state === 'continued') return null
      if (card?.state === 'open' && card.channel === 'waterfall') return 'waiting'
      return 'unready'
    }

    function compareIds(left, right) {
      if (left < right) return -1
      if (left > right) return 1
      return 0
    }

    // src/resource-cleanup.js
    /** Drain owned disposers in reverse registration order, even if one fails. */
    function releaseResources(releases) {
      const errors = []
      while (releases.length) {
        try {
          releases.pop()()
        } catch (error) {
          errors.push(error)
        }
      }
      if (errors.length === 1) throw errors[0]
      if (errors.length > 1) throw new AggregateError(errors, 'Resource cleanup failed')
    }

    function rollbackResources(release, setupError) {
      try {
        release()
      } catch (cleanupError) {
        throw new AggregateError([setupError, cleanupError], 'Setup failed and cleanup reported an error', { cause: setupError })
      }
      throw setupError
    }

    // src/snapshot-store.js
    function createSnapshotStore(initialValue) {
      let value = initialValue
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        set(nextValue) {
          if (Object.is(value, nextValue)) return
          value = nextValue
          for (const listener of [...listeners]) listener()
        },
      }
    }

    // src/switch-cue.js
    const FAST_CUE = Object.freeze({ speed: 'fast', riseMs: 300, holdMs: 0, fadeMs: 550, fadeEasing: 'ease-out' })
    const SLOW_CUE = Object.freeze({ speed: 'slow', riseMs: 400, holdMs: 300, fadeMs: 900, fadeEasing: 'ease-in-out' })
    const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

    function getCueTiming(speed) {
      return speed === 'fast' ? FAST_CUE : SLOW_CUE
    }

    const INPUT_MARKER = '.dsh-session-auto-switch-cue[data-seat="input"]'
    const INPUT_OUTLINE = `[data-composer-card]:has(${INPUT_MARKER})::before`
    const SIDEBAR_MARKER = '.dsh-session-auto-switch-cue[data-seat="sidebar"]'
    // Host row markup, not a Slot API. Scope the decoration to the row containing our marker.
    const SIDEBAR_ROW = '[role="treeitem"][data-row-key^="session:"]'
    const CUE_COLOR = 'var(--dsw-alias-brand-primary, var(--dsw-alias-label-primary, currentColor))'

    const INPUT_STYLES = `
    ${INPUT_OUTLINE} {
      --cue-color: ${CUE_COLOR};
      --cue-peak: .92;
      content: "";
      position: absolute;
      z-index: 1;
      inset: 0;
      box-sizing: border-box;
      border: 2px solid var(--cue-color);
      border-radius: inherit;
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--cue-color) 30%, transparent),
        0 0 8px 2px color-mix(in srgb, var(--cue-color) 55%, transparent),
        0 0 18px 4px color-mix(in srgb, var(--cue-color) 24%, transparent);
      opacity: 0;
      pointer-events: none;
    }
    @media ${REDUCED_MOTION_QUERY} {
      ${INPUT_OUTLINE} {
        display: none !important;
        animation: none !important;
      }
    }
    `

    function inputAnimation({ key, phase, timing, elapsedMs = 0 }) {
      // React remounts the marker for every frame, but the card's pseudo-element
      // may survive a same-phase update. A new animation name restarts its pulse.
      const name = `dsh-session-auto-switch-input-${key}`
      const before = phase === 'before'
      const duration = before ? timing.riseMs : timing.fadeMs
      const easing = before ? 'ease-out' : timing.fadeEasing
      const delay = elapsedMs > 0 ? ` -${elapsedMs}ms` : ''
      const peak = 'var(--cue-peak)'
      return `
    [data-composer-card]:has(${INPUT_MARKER}[data-cue-frame="${key}"])::before {
      animation: ${name} ${duration}ms ${easing}${delay} both;
    }
    @keyframes ${name} {
      from { opacity: ${before ? 0 : peak}; }
      to { opacity: ${before ? peak : 0}; }
    }
    `
    }

    function sidebarAnimation({ key, phase, timing, elapsedMs = 0 }) {
      // A row shadow follows its corners without occupying either of DSH's drag-marker pseudo-elements.
      const name = `dsh-session-auto-switch-sidebar-${key}`
      const before = phase === 'before'
      const duration = before ? timing.riseMs : timing.fadeMs
      const easing = before ? 'ease-out' : timing.fadeEasing
      const delay = elapsedMs > 0 ? ` -${elapsedMs}ms` : ''
      const unlit = 'inset 0 0 0 1.5px transparent, 0 0 6px 1px transparent'
      const glow = 'inset 0 0 0 1.5px color-mix(in srgb, var(--cue-color) 86%, transparent),\n    0 0 6px 1px color-mix(in srgb, var(--cue-color) 30%, transparent)'
      return `
    @media (prefers-reduced-motion: no-preference) {
      ${SIDEBAR_ROW}:has(${SIDEBAR_MARKER}[data-cue-frame="${key}"]) {
        --cue-color: ${CUE_COLOR};
        animation: ${name} ${duration}ms ${easing}${delay} both;
      }
      @keyframes ${name} {
        from { box-shadow: ${before ? unlit : glow}; }
        to { box-shadow: ${before ? glow : unlit}; }
      }
    }
    `
    }

    /** Publish visual frames and expire the post-switch fade. */
    function createCueTimeline(platform) {
      const frames = createSnapshotStore(null)
      let fadeTimer
      let previewedPlan = null
      let sequence = 0

      function cancelFade() {
        if (fadeTimer !== undefined) platform.clearTimeout(fadeTimer)
        fadeTimer = undefined
      }

      return {
        frames,
        clear() {
          cancelFade()
          previewedPlan = null
          frames.set(null)
        },
        preview(plan, elapsedMs) {
          if (previewedPlan === plan) return
          cancelFade()
          previewedPlan = plan
          const { selection, mode, timing } = plan
          // If the cue is re-enabled mid-wait, resume its rise or hold at the current position.
          frames.set({ ...selection, phase: 'before', mode, timing, elapsedMs: Math.min(elapsedMs, timing.riseMs), key: ++sequence })
        },
        fade(selection, mode, timing) {
          cancelFade()
          previewedPlan = null
          const frame = { ...selection, phase: 'after', mode, timing, key: ++sequence }
          fadeTimer = platform.setTimeout(() => {
            if (frames.getSnapshot() !== frame) return
            fadeTimer = undefined
            frames.set(null)
          }, timing.fadeMs)
          frames.set(frame)
        },
      }
    }

    function createSwitchCueComponents(React) {
      const { createElement: h, Fragment, useSyncExternalStore } = React

      function forSeat(seat) {
        return function Cue({ sessionId, cue }) {
          const active = useSyncExternalStore(cue.subscribe, () => {
            const value = cue.getSnapshot()
            if (value === null) return null
            if (seat === 'sidebar') return value.targetId === sessionId ? value : null

            const expectedSession = value.phase === 'after' ? value.targetId : value.sessionId
            return sessionId === expectedSession ? value : null
          })
          if (active === null) return null
          const isInput = seat === 'input'
          return h(Fragment, null,
            h('style', null, isInput ? INPUT_STYLES + inputAnimation(active) : sidebarAnimation(active)),
            h('span', {
              key: active.key,
              hidden: true,
              className: 'dsh-session-auto-switch-cue',
              'data-seat': seat,
              'data-phase': active.phase,
              'data-cue-frame': active.key,
              'aria-hidden': true,
            }),
          )
        }
      }

      return { InputCue: forSeat('input'), SidebarCue: forSeat('sidebar') }
    }

    // src/coordinator.js
    /** Observe DSH state, schedule navigation, and revalidate each switch before opening. */
    function installCoordinator(ctx, config, motionPlatform = globalThis) {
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

    // src/locales.js
    const en = {
      switchControls: 'Session switching controls',
      switchSession: 'Switch to a pending or unread session',
      noCandidate: 'No session waiting for you or with an unread completion',
      pauseAutomatic: 'Pause automatic switching',
      resumeAutomatic: 'Resume automatic switching',
      settingsHeading: 'Session switching',
      settingsDescription: 'Sessions waiting for your answer or approval take priority over unread completions.',
      showButton: 'Show manual switch button',
      showButtonHint: 'Show the session switch button in the composer toolbar.',
      autoJump: 'Automatic switching',
      autoJumpHint: 'Open another eligible session while the current session is running and not waiting for you.',
      showSwitchCue: 'Switch cue',
      showSwitchCueHint: 'Show the composer and sidebar glow before and after switching. The selected switch speed always sets the wait.',
      pauseControlEnabled: 'Enable pause control',
      pauseControlEnabledHint: 'Show the pause button and enable its shortcut. Turning this control off or reloading the plugin clears the pause without changing the automatic switching setting.',
      switchSpeed: 'Switch speed',
      fast: 'Fast',
      fastHint: 'Wait 300 ms before switching. When enabled, the glow brightens during the wait and fades over 550 ms after switching.',
      slow: 'Slow (default)',
      slowHint: 'Wait 700 ms before switching. When enabled, the glow brightens for 400 ms, holds for 300 ms, and fades over 900 ms after switching.',
      shortcutTitle: 'Manually switch sessions',
      shortcutHint: 'Works in this DSH window even when the manual switch button is hidden. Shortcut changes are saved separately on this device.',
      pauseShortcutTitle: 'Pause or resume automatic switching',
      pauseShortcutHint: 'Toggle the pause state in this DSH window. Unbound by default; only active while pause control is enabled. Shortcut changes save separately on this device.',
      shortcutUnset: 'Not set',
      shortcutChange: 'Change',
      shortcutRecord: 'Record',
      shortcutPreparing: 'Preparing recorder…',
      shortcutPress: 'Press a key combination',
      shortcutRecordHint: 'Release the key to save. Press Esc to exit recording.',
      shortcutNotRecording: 'Recording unavailable',
      shortcutCancel: 'Cancel',
      shortcutMore: 'More shortcut actions',
      shortcutClear: 'Clear binding',
      shortcutReset: 'Restore default',
      shortcutLoading: 'Loading shortcut…',
      shortcutUnavailable: 'Shortcut settings are unavailable in this window.',
      shortcutConflict: 'Your binding is unchanged. Already assigned to:',
      shortcutStale: 'Shortcuts changed elsewhere. Review the current binding, then record again.',
      shortcutWriteFailed: 'Could not save the shortcut. The previous binding was kept.',
      shortcutNativeFailed: 'The desktop recorder could not start. Cancel and try again.',
      shortcutOneKey: 'Press one key with modifiers, not two keys at once.',
      shortcutTooManyKeys: 'Hold no more than two keys in addition to modifiers.',
      shortcutSaved: 'Shortcut saved.',
      'shortcutIssue.reserved': 'This key combination is reserved.',
      'shortcutIssue.unsupported-browser': 'This key combination is not supported in this browser.',
      'shortcutIssue.modifier-required': 'Include a modifier other than Shift.',
      'shortcutIssue.unsupported-key': 'This key is not supported.',
      targetOrder: 'Target order',
      recent: 'Recent',
      recentHint: 'Within the same priority, choose the session updated most recently.',
      oldest: 'Farthest',
      oldestHint: 'Within the same priority, choose the session that has gone longest without an update.',
      save: 'Save',
      saving: 'Saving…',
      loading: 'Loading settings…',
      unavailable: 'These settings are unavailable in this profile.',
      readOnly: 'This profile does not allow settings changes.',
      saveFailed: 'Settings could not be saved. Your edits are kept. Review the current settings before trying again.',
    }

    const zh = {
      switchControls: '会话切换控制',
      switchSession: '切换到待处理或完成未读的会话',
      noCandidate: '当前没有等待你处理或完成未读的会话',
      pauseAutomatic: '暂停自动切换',
      resumeAutomatic: '恢复自动切换',
      settingsHeading: '会话切换',
      settingsDescription: '等待你回答或审批的会话优先于已完成且未读的会话。',
      showButton: '显示手动切换按钮',
      showButtonHint: '在输入框工具栏中显示会话切换按钮。',
      autoJump: '自动切换',
      autoJumpHint: '当前会话正在运行且不等待你处理时，自动打开其他符合条件的会话。',
      showSwitchCue: '切换光效',
      showSwitchCueHint: '切换前后显示输入框和侧栏柔光。跳转前的等待时间始终由切换速度决定。',
      pauseControlEnabled: '启用自动切换暂停控制',
      pauseControlEnabledHint: '显示暂停按钮并启用其快捷键。关闭此控制或重载插件会清除暂停状态，不改变「自动切换」设置。',
      switchSpeed: '切换速度',
      fast: '快',
      fastHint: '等待 300 毫秒后切换。开启光效时，等待期间渐亮，切换后用 550 毫秒淡出。',
      slow: '慢（默认）',
      slowHint: '等待 700 毫秒后切换。开启光效时，渐亮 400 毫秒、停留 300 毫秒，切换后用 900 毫秒淡出。',
      shortcutTitle: '手动切换会话',
      shortcutHint: '隐藏手动切换按钮后，仍可在当前 DSH 窗口使用快捷键。快捷键单独保存在本机。',
      pauseShortcutTitle: '暂停或恢复自动切换',
      pauseShortcutHint: '在当前 DSH 窗口切换暂停状态。默认未绑定；仅在启用暂停控制时生效。快捷键单独保存在本机。',
      shortcutUnset: '未设置',
      shortcutChange: '更改',
      shortcutRecord: '录制',
      shortcutPreparing: '正在准备录制…',
      shortcutPress: '请按下组合键',
      shortcutRecordHint: '松开按键即保存，按 Esc 退出录制。',
      shortcutNotRecording: '无法录制',
      shortcutCancel: '取消',
      shortcutMore: '更多快捷键操作',
      shortcutClear: '清除绑定',
      shortcutReset: '恢复默认',
      shortcutLoading: '正在读取快捷键…',
      shortcutUnavailable: '当前窗口无法编辑快捷键。',
      shortcutConflict: '原绑定不变。此组合键已被以下操作占用：',
      shortcutStale: '快捷键已在其他位置更改。请核对当前绑定后重新录制。',
      shortcutWriteFailed: '快捷键未能保存，原绑定已保留。',
      shortcutNativeFailed: '桌面录制未能启动，请取消后重试。',
      shortcutOneKey: '请按一个键和修饰键，不要同时按两个普通键。',
      shortcutTooManyKeys: '除修饰键外，最多同时按两个键。',
      shortcutSaved: '快捷键已保存。',
      'shortcutIssue.reserved': '此组合键已被保留。',
      'shortcutIssue.unsupported-browser': '当前浏览器不支持此组合键。',
      'shortcutIssue.modifier-required': '请使用 Shift 以外的修饰键。',
      'shortcutIssue.unsupported-key': '不支持此按键。',
      targetOrder: '目标顺序',
      recent: '最近',
      recentHint: '同一优先级内，选择最近更新的会话。',
      oldest: '最远',
      oldestHint: '同一优先级内，选择最久未更新的会话。',
      save: '保存',
      saving: '正在保存…',
      loading: '正在读取设置…',
      unavailable: '此配置在当前环境中不可用。',
      readOnly: '当前配置文件不允许修改设置。',
      saveFailed: '设置未能保存，修改已保留。请核对当前设置后再试。',
    }

    // src/shortcuts.js
    const MANUAL_SHORTCUT_ID = 'sessionAutoSwitch.manual'
    const PAUSE_SHORTCUT_ID = 'sessionAutoSwitch.togglePause'

    const DESKTOP_BINDING = { code: 'KeyJ', modifiers: ['control'] }
    const WEB_BINDING = { code: 'KeyJ', modifiers: ['primary', 'alt', 'shift'] }
    const MANUAL_DEFAULTS = {
      'desktop:macos': DESKTOP_BINDING,
      'desktop:windows': DESKTOP_BINDING,
      'web:macos': WEB_BINDING,
      'web:windows': WEB_BINDING,
    }

    /** The registry checks defaults across profiles before accepting a command. */
    function registerManualShortcut(shortcuts, t, resolveManualSwitch) {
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

    /** The pause command deliberately has no default binding; users may assign it in settings. */
    function registerPauseShortcut(shortcuts, t, resolvePauseToggle) {
      const regions = ['page', 'editable']
      return shortcuts.register({
        id: PAUSE_SHORTCUT_ID,
        label: () => t('pauseShortcutTitle'),
        aliases: ['pause automatic switching', 'resume automatic switching'],
        defaults: {},
        regions,
        modals: [],
        resolve(context) {
          if (context.modal !== null || !regions.includes(context.region)) return { status: 'pass' }
          const run = resolvePauseToggle()
          return run === null ? { status: 'pass' } : { status: 'handled', run }
        },
      })
    }

    function shortcutBindingProblem(result, catalog, fixedCatalog, t, commandId = MANUAL_SHORTCUT_ID) {
      if (result.issue) return t(`shortcutIssue.${result.issue}`)
      const conflicts = (result.conflicts ?? []).filter(id => id !== commandId)
      if (conflicts.length === 0) return null
      const names = conflicts.map(id => catalog.find(row => row.id === id)?.label
        ?? fixedCatalog.find(row => row.id === id)?.label ?? id)
      return `${t('shortcutConflict')} ${names.join(', ')}`
    }

    // src/shortcut-settings.js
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
    function createShortcutCapture({ supportsPair, allowCommandDeadKey, capture, reject }) {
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

    function createShortcutSettings(React) {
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

    // src/ui.js
    const UI_STYLES = `
    .dsas-session-switch-controls {
      box-sizing: border-box;
      flex: none;
      height: 28px;
      display: inline-flex;
      align-items: center;
      border: 1px solid var(--dsw-alias-border-l2);
      border-radius: 999px;
      background: transparent;
      color: var(--dsw-alias-brand-primary);
      overflow: hidden;
    }
    .dsas-session-control-button {
      box-sizing: border-box;
      flex: 0 0 26.5px;
      width: 26.5px;
      height: 26px;
      display: inline-grid;
      place-items: center;
      padding: 0;
      border: 0;
      border-radius: 0;
      background: transparent;
      color: inherit;
      cursor: pointer;
    }
    .dsas-session-control-button:hover:not(:disabled) {
      background: var(--dsw-alias-bg-layer-2);
    }
    .dsas-session-control-button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
    .dsas-session-control-button:disabled { color: var(--dsw-alias-state-idle-primary); cursor: default; }
    .dsas-session-control-button[data-paused="true"] { background: var(--dsw-alias-bg-layer-2); }
    .dsas-session-control-button svg { width: 16px; height: 16px; }
    .dsas-session-control-divider { width: 1px; height: 16px; flex: none; background: var(--dsw-alias-border-l2); }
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

    const DEFAULT_SETTINGS = {
      showButton: true, autoJump: true, showSwitchCue: true, pauseControlEnabled: true, targetOrder: 'recent',
    }
    const SETTING_FIELDS = [...Object.keys(DEFAULT_SETTINGS), 'switchSpeed']

    function createUiComponents(React) {
      const h = React.createElement
      const ShortcutSettings = createShortcutSettings(React)

      function SessionSwitchButton({ sessionId, useShowButton, useCandidate, usePauseControlEnabled,
        useAutomaticPaused, switchSession, togglePause, t }) {
        const shown = useShowButton(value => value !== false)
        const selection = useCandidate(value => value)
        const pauseEnabled = usePauseControlEnabled(value => value !== false)
        const paused = useAutomaticPaused(value => value === true)
        if (!shown && !pauseEnabled) return null
        const available = selection?.sessionId === sessionId && typeof selection.targetId === 'string'
        const label = available ? t('switchSession') : t('noCandidate')
        const pauseIcon = h('svg', {
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': true,
          focusable: false,
        },
        h('path', {
          d: 'M6 5.5h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-5l-3 2v-2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z',
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'm11 7.1-2.9 4.6h2.4l-1.2 3.6 4.4-5h-2.5z',
          fill: 'currentColor',
        }),
        paused ? h('path', {
          d: 'M4.1 4.1 19.9 19.9', stroke: 'currentColor', strokeWidth: 2.3,
          strokeLinecap: 'round',
        }) : null)
        return h(React.Fragment, null,
          h('style', null, UI_STYLES),
          h('div', { className: 'dsas-session-switch-controls', role: 'group', 'aria-label': t('switchControls') },
            shown ? h('button', {
              type: 'button',
              className: 'dsas-session-control-button',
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
              d: 'M12.5 4.5h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-4.5l-3 2v-2h-.5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z',
              stroke: 'currentColor',
              strokeWidth: 1.8,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            }),
            h('path', {
              d: 'M1.5 11.5h5m-2.5-3 3 3-3 3',
              stroke: 'currentColor',
              strokeWidth: 1.8,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
            }))) : null,
            shown && pauseEnabled ? h('span', {
              className: 'dsas-session-control-divider',
              'aria-hidden': true,
            }) : null,
            pauseEnabled ? h('button', {
              type: 'button',
              className: 'dsas-session-control-button',
              'data-paused': paused ? 'true' : undefined,
              title: t(paused ? 'resumeAutomatic' : 'pauseAutomatic'),
              'aria-label': t(paused ? 'resumeAutomatic' : 'pauseAutomatic'),
              'aria-pressed': paused,
              onClick: togglePause,
            }, pauseIcon) : null))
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
              toggle('showButton'), toggle('autoJump'), toggle('showSwitchCue'), toggle('pauseControlEnabled')),
            h('fieldset', { className: 'dsas-order' },
              h('legend', null, t('switchSpeed')),
              choiceOption('switchSpeed', 'fast', 'fast', 'fastHint'),
              choiceOption('switchSpeed', 'slow', 'slow', 'slowHint')),
            shortcutService ? h(React.Fragment, null,
              h(ShortcutSettings, {
                service: shortcutService, useShortcutConfig, useShortcutCatalog, useFixedShortcuts, t,
                shortcutId: MANUAL_SHORTCUT_ID,
              }),
              h(ShortcutSettings, {
                service: shortcutService, useShortcutConfig, useShortcutCatalog, useFixedShortcuts, t,
                shortcutId: PAUSE_SHORTCUT_ID,
                titleKey: 'pauseShortcutTitle',
                hintKey: 'pauseShortcutHint',
              })) : null,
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

    // src/plugin.js
    const LOCALE_NAMESPACE = 'dsh.sessionAutoSwitch'
    const CONFIG_ENTRY_ID = 'dsh-session-auto-switch'

    function createPlugin(React, bundleId, motionPlatform) {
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
              const t = ctx.locale.bind(LOCALE_NAMESPACE)
              releases.push(registerManualShortcut(ctx.shortcuts, t, navigation.resolveManualSwitch))
              releases.push(registerPauseShortcut(ctx.shortcuts, t, navigation.resolvePauseToggle))
              register({
                name: 'conversation.input.right',
                id: 'dsh-session-auto-switch-button',
                order: 80,
                locale: LOCALE_NAMESPACE,
                inject: () => ({
                  hooks: {
                    showButton: config.showButton,
                    candidate: navigation.manualTarget,
                    pauseControlEnabled: config.pauseControlEnabled,
                    automaticPaused: navigation.automaticPaused,
                  },
                  switchSession: navigation.switchManually,
                  togglePause: navigation.toggleAutomaticPause,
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
    return createPlugin(React, "dsh-session-auto-switch")
  },
})
