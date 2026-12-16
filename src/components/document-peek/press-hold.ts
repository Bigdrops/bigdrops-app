/**
 * Pure press-and-hold controller for the document peek sheet.
 *
 * One controller owns the hold timer, the 10 px scroll tolerance, and the
 * trailing-click suppression flag. Pointer and touch handlers both feed it.
 * Android WebView long-press selection can cancel pointer events, so the touch
 * path must work even when pointer events do not.
 */

export const PEEK_HOLD_MS = 500
export const PEEK_MOVE_TOLERANCE = 10

export type PressHoldController = {
  start(x: number, y: number): void
  move(x: number, y: number): void
  /** Finishes a press. Returns true when this press already fired the hold. */
  end(): boolean
  cancel(): void
  /** Arms trailing-click suppression, e.g. after a native long-press event. */
  markSuppressClick(): void
  /** Consumes the trailing click once. Returns true when it must be ignored. */
  consumeClick(): boolean
}

export function createPressHoldController(options: {
  onHold: () => void
  holdMs?: number
  tolerance?: number
}): PressHoldController {
  const holdMs = options.holdMs ?? PEEK_HOLD_MS
  const tolerance = options.tolerance ?? PEEK_MOVE_TOLERANCE

  let timer: ReturnType<typeof setTimeout> | null = null
  let origin: { x: number; y: number } | null = null
  let holdFired = false
  let suppressClick = false

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  return {
    start(x, y) {
      clearTimer()
      origin = { x, y }
      holdFired = false
      // A new press starts a new gesture. Any old suppression is spent or stale.
      suppressClick = false
      timer = setTimeout(() => {
        timer = null
        origin = null
        holdFired = true
        suppressClick = true
        options.onHold()
      }, holdMs)
    },
    move(x, y) {
      if (!origin) return
      if (Math.hypot(x - origin.x, y - origin.y) > tolerance) {
        clearTimer()
        origin = null
      }
    },
    end() {
      clearTimer()
      origin = null
      return holdFired
    },
    cancel() {
      clearTimer()
      origin = null
    },
    markSuppressClick() {
      suppressClick = true
    },
    consumeClick() {
      if (!suppressClick) return false
      suppressClick = false
      return true
    },
  }
}
