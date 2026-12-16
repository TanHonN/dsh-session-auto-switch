import { createSnapshotStore } from './snapshot-store.js'

const FAST_CUE = Object.freeze({ speed: 'fast', riseMs: 300, holdMs: 0, fadeMs: 550, fadeEasing: 'ease-out' })
const SLOW_CUE = Object.freeze({ speed: 'slow', riseMs: 400, holdMs: 300, fadeMs: 900, fadeEasing: 'ease-in-out' })
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export function getCueTiming(speed) {
  return speed === 'fast' ? FAST_CUE : SLOW_CUE
}

const INPUT_MARKER = '.dsh-session-auto-switch-cue[data-seat="input"]'
const INPUT_OUTLINE = `[data-composer-card]:has(${INPUT_MARKER})::before`

const CUE_STYLES = `
.dsh-session-auto-switch-cue {
  --cue-color: var(--dsw-alias-brand-primary, var(--dsw-alias-label-primary, currentColor));
  pointer-events: none;
  opacity: 0;
}
${INPUT_OUTLINE} {
  --cue-color: var(--dsw-alias-brand-primary, var(--dsw-alias-label-primary, currentColor));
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
.dsh-session-auto-switch-cue[data-seat="sidebar"][data-phase="before"] {
  animation: dsh-session-auto-switch-brighten var(--cue-rise-duration) ease-out both;
}
.dsh-session-auto-switch-cue[data-seat="sidebar"][data-phase="after"] {
  animation: dsh-session-auto-switch-soften var(--cue-fade-duration) var(--cue-fade-easing) both;
}
.dsh-session-auto-switch-cue[data-seat="sidebar"] {
  --cue-peak: .86;
  display: inline-block;
  box-sizing: border-box;
  inline-size: 10px;
  block-size: 10px;
  border: 2px solid var(--cue-color);
  border-radius: 999px;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--cue-color) 30%, transparent),
    0 0 8px 2px color-mix(in srgb, var(--cue-color) 56%, transparent),
    0 0 16px 3px color-mix(in srgb, var(--cue-color) 24%, transparent);
}
@keyframes dsh-session-auto-switch-brighten {
  from { opacity: 0; }
  to { opacity: var(--cue-peak); }
}
@keyframes dsh-session-auto-switch-soften {
  from { opacity: var(--cue-peak); }
  to { opacity: 0; }
}
@media ${REDUCED_MOTION_QUERY} {
  .dsh-session-auto-switch-cue { display: none; animation: none !important; }
  ${INPUT_OUTLINE} {
    display: none !important;
    animation: none !important;
  }
}
`

function inputAnimation({ key, phase, timing }) {
  // React remounts the marker for every frame, but the card's pseudo-element
  // may survive a same-phase update. A new animation name restarts its pulse.
  const name = `dsh-session-auto-switch-input-${key}`
  const before = phase === 'before'
  const duration = before ? timing.riseMs : timing.fadeMs
  const easing = before ? 'ease-out' : timing.fadeEasing
  const peak = 'var(--cue-peak)'
  return `
[data-composer-card]:has(${INPUT_MARKER}[data-cue-frame="${key}"])::before {
  animation: ${name} ${duration}ms ${easing} both;
}
@keyframes ${name} {
  from { opacity: ${before ? 0 : peak}; }
  to { opacity: ${before ? peak : 0}; }
}
`
}

/** Publish exactly one visual phase and timer. Preview expiry asks the coordinator to re-evaluate. */
export function createCueTimeline(platform, onPreviewElapsed) {
  const frames = createSnapshotStore(null)
  let timer
  let elapsedPreview = null
  let sequence = 0

  function cancelTimer() {
    if (timer !== undefined) platform.clearTimeout(timer)
    timer = undefined
    elapsedPreview = null
  }

  function publish(selection, phase, mode, timing) {
    cancelTimer()
    // A new preview of the same destination must restart the CSS animation as well as the timer.
    const frame = { ...selection, phase, mode, timing, key: ++sequence }
    const duration = phase === 'before' ? timing.riseMs + timing.holdMs : timing.fadeMs
    timer = platform.setTimeout(() => {
      if (frames.getSnapshot() !== frame) return
      timer = undefined
      if (phase === 'before') {
        elapsedPreview = frame
        onPreviewElapsed()
      } else {
        frames.set(null)
      }
    }, duration)
    frames.set(frame)
  }

  return {
    frames,
    clear() {
      cancelTimer()
      frames.set(null)
    },
    previewElapsed: frame => frame === elapsedPreview,
    preview: (selection, mode, timing) => publish(selection, 'before', mode, timing),
    fade: (selection, mode, timing) => publish(selection, 'after', mode, timing),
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
        h('style', null, isInput ? CUE_STYLES + inputAnimation(active) : CUE_STYLES),
        h('span', {
          key: active.key,
          hidden: isInput,
          className: 'dsh-session-auto-switch-cue',
          'data-seat': seat,
          'data-phase': active.phase,
          'data-cue-frame': isInput ? active.key : undefined,
          style: isInput ? undefined : {
            '--cue-rise-duration': `${active.timing.riseMs}ms`,
            '--cue-fade-duration': `${active.timing.fadeMs}ms`,
            '--cue-fade-easing': active.timing.fadeEasing,
          },
          'aria-hidden': true,
        }),
      )
    }
  }

  return { InputCue: forSeat('input'), SidebarCue: forSeat('sidebar') }
}
