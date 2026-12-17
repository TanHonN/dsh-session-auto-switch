import { createSnapshotStore } from './snapshot-store.js'

const FAST_CUE = Object.freeze({ speed: 'fast', riseMs: 300, holdMs: 0, fadeMs: 550, fadeEasing: 'ease-out' })
const SLOW_CUE = Object.freeze({ speed: 'slow', riseMs: 400, holdMs: 300, fadeMs: 900, fadeEasing: 'ease-in-out' })
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export function getCueTiming(speed) {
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
export function createCueTimeline(platform) {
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

export function createSwitchCueComponents(React) {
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
