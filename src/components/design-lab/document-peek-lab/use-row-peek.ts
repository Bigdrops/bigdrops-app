import * as React from 'react'

/**
 * Long-press row peek — DESIGN LAB PROTOTYPE ONLY.
 *
 * This is the evaluation harness gesture for the peek designs, not the
 * production trigger. The production path is specified in
 * `docs/prd/Adaptive Mobile-First UIUX Facelift PRD/18-document-peek-card.md`
 * and uses a native Android gesture bridge; nothing here is wired into a
 * production list page.
 *
 * Gesture: hold 460 ms, cancel on more than 12 px of movement, on
 * `pointercancel` (which is what a real scroll fires), or on pointer leave.
 */

export const PEEK_HOLD_MS = 460
export const PEEK_MOVE_TOLERANCE = 12

export interface PeekAnchor {
  top: number
  left: number
}

/** Rough height of the 320 px anchored card (three items, total, footer).
 * Used only to decide whether the card fits below the held row before it is
 * rendered; the card itself sizes to its content. */
export const PEEK_CARD_ESTIMATE = 232

/** A single short pulse on native hardware; a silent no-op on web. */
export async function peekHaptic() {
  try {
    const { Capacitor } = await import('@capacitor/core')
    if (!Capacitor.isNativePlatform()) return
    const { Haptics, ImpactStyle } = await import('@capacitor/haptics')
    await Haptics.impact({ style: ImpactStyle.Light })
  } catch {
    // Haptics are a flourish, never a requirement for the peek.
  }
}

export function useRowPeek(containerRef: React.RefObject<HTMLElement | null>) {
  const [openId, setOpenId] = React.useState<string | null>(null)
  const [anchor, setAnchor] = React.useState<PeekAnchor | null>(null)
  const timer = React.useRef<number | null>(null)
  const origin = React.useRef<{ x: number; y: number } | null>(null)
  // A long hold still fires a click on release; that click must not navigate.
  const suppressClick = React.useRef(false)

  const cancel = React.useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    origin.current = null
  }, [])

  const dismiss = React.useCallback(() => {
    cancel()
    setOpenId(null)
    setAnchor(null)
  }, [cancel])

  React.useEffect(() => cancel, [cancel])

  const measure = React.useCallback(
    (element: HTMLElement) => {
      const container = containerRef.current
      if (!container) return
      const row = element.getBoundingClientRect()
      const bounds = container.getBoundingClientRect()
      const cardWidth = Math.min(320, bounds.width - 24)
      const cardHeight = Math.min(PEEK_CARD_ESTIMATE, Math.max(120, bounds.height - 16))

      // Open below the held row when it fits; otherwise flip above it. A card
      // that always lands below the last visible row is a card nobody sees.
      const spaceBelow = bounds.bottom - row.bottom
      const spaceAbove = row.top - bounds.top
      const below = spaceBelow >= cardHeight + 16 || spaceBelow >= spaceAbove

      const rawTop = below
        ? row.bottom - bounds.top + container.scrollTop + 8
        : row.top - bounds.top + container.scrollTop - cardHeight - 8

      setAnchor({
        top: Math.max(8, Math.min(rawTop, bounds.height - cardHeight - 8)),
        left: Math.min(
          Math.max(12, row.left - bounds.left),
          Math.max(12, bounds.width - cardWidth - 12),
        ),
      })
    },
    [containerRef],
  )

  const show = React.useCallback(
    (id: string, element: HTMLElement | null) => {
      suppressClick.current = true
      setOpenId(id)
      if (element) measure(element)
      void peekHaptic()
    },
    [measure],
  )

  const bind = (id: string) => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      cancel()
      origin.current = { x: event.clientX, y: event.clientY }
      const element = event.currentTarget
      timer.current = window.setTimeout(() => {
        timer.current = null
        show(id, element)
      }, PEEK_HOLD_MS)
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      if (!origin.current) return
      const dx = event.clientX - origin.current.x
      const dy = event.clientY - origin.current.y
      if (Math.hypot(dx, dy) > PEEK_MOVE_TOLERANCE) cancel()
    },
    onClickCapture: (event: React.MouseEvent<HTMLElement>) => {
      if (!suppressClick.current) return
      suppressClick.current = false
      event.preventDefault()
      event.stopPropagation()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (event: React.MouseEvent) => {
      // Android fires a context menu after a long hold; the peek owns it.
      event.preventDefault()
    },
  })

  /** Review-chrome helper: peek a row without holding the pointer. */
  const peekRow = React.useCallback(
    (id: string) => {
      const element = containerRef.current?.querySelector<HTMLElement>(`[data-peek-id="${id}"]`)
      show(id, element ?? null)
    },
    [containerRef, show],
  )

  return { openId, anchor, bind, dismiss, peekRow }
}
