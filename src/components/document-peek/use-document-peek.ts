import * as React from 'react'

import {
  hasDocumentLongPress,
  onDocumentLongPress,
  startDocumentLongPress,
  stopDocumentLongPress,
} from '@/lib/native/documentLongPress'
import type { PeekDocument, PeekLineItem } from './types'
import {
  createPressHoldController,
  PEEK_HOLD_MS,
  PEEK_MOVE_TOLERANCE,
  type PressHoldController,
} from './press-hold'
import { triggerPeekHaptic } from './peek-haptics'

/**
 * Hold-to-preview controller for the production document peek sheet.
 *
 * On Android the trigger is the native `LongPress` plugin (PRD 18): the
 * Android view layer owns the 500 ms timing and sends the row's
 * `data-document-id`. The plugin wins when it is available, and the old
 * pointer-hold fallback stays for web, desktop, and older APKs.
 *
 * Pointer fallback: hold 500 ms, cancel when the finger moves more than
 * 10 px, and cancel on pointer up, cancel or leave. Either trigger arms a
 * click suppression that lasts until the next press or click, so a hold of any
 * length cannot navigate and a normal tap still opens the document.
 *
 * Items load once per document and stay in a session cache. The list payload
 * does not carry line items, so the first open fetches them.
 */

export { PEEK_HOLD_MS, PEEK_MOVE_TOLERANCE }

/**
 * A soft keyboard shrinks the visual viewport by about a third of the screen.
 * A smaller drop (a URL bar, a rotation) must not dismiss the sheet.
 */
const KEYBOARD_DISMISS_PX = 150

const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]'

export type PeekItemsState = 'idle' | 'loading' | 'ready' | 'error'

/** True when the touched point sits on a control, not on the row surface. */
function isInteractivePoint(x: number, y: number) {
  if (typeof document === 'undefined') return false
  const element = document.elementFromPoint(x, y)
  return element instanceof Element && element.closest('button, a, [role="button"]') !== null
}

export function useDocumentPeek(loadItems: (document: PeekDocument) => Promise<PeekLineItem[]>) {
  const [peekDocument, setPeekDocument] = React.useState<PeekDocument | null>(null)
  const [items, setItems] = React.useState<PeekLineItem[]>([])
  const [itemsState, setItemsState] = React.useState<PeekItemsState>('idle')

  const loaderRef = React.useRef(loadItems)
  React.useEffect(() => {
    loaderRef.current = loadItems
  }, [loadItems])

  const cache = React.useRef(new Map<string, PeekLineItem[]>())
  // The native event carries only an id, so every bound row registers itself.
  const documents = React.useRef(new Map<string, PeekDocument>())
  const holdDocument = React.useRef<PeekDocument | null>(null)
  const openRef = React.useRef<(document: PeekDocument) => void>(() => {})
  const lastOpen = React.useRef<{ id: string; at: number } | null>(null)
  const requestId = React.useRef(0)

  const controllerRef = React.useRef<PressHoldController | null>(null)
  if (!controllerRef.current) {
    controllerRef.current = createPressHoldController({
      holdMs: PEEK_HOLD_MS,
      tolerance: PEEK_MOVE_TOLERANCE,
      onHold: () => {
        const document = holdDocument.current
        if (document) openRef.current(document)
      },
    })
  }
  const controller = controllerRef.current

  const cancel = React.useCallback(() => controller.cancel(), [controller])

  const dismiss = React.useCallback(() => {
    cancel()
    requestId.current += 1
    setPeekDocument(null)
    setItems([])
    setItemsState('idle')
  }, [cancel])

  React.useEffect(() => cancel, [cancel])

  const open = React.useCallback((document: PeekDocument) => {
    // Armed until the release click, or until the next press clears it.
    controller.markSuppressClick()

    // The native event and the pointer/touch hold can both fire around 500 ms
    // for one gesture. Open once for the same document within a short window.
    const now = Date.now()
    const last = lastOpen.current
    if (last && last.id === document.id && now - last.at < 800) return
    lastOpen.current = { id: document.id, at: now }

    // Open the sheet first. Haptics run afterwards and never block this state.
    setPeekDocument(document)
    void triggerPeekHaptic()

    const cached = cache.current.get(document.id)
    if (cached) {
      setItems(cached)
      setItemsState('ready')
      return
    }

    setItems([])
    setItemsState('loading')
    const id = ++requestId.current
    loaderRef.current(document)
      .then((rows) => {
        if (id !== requestId.current) return
        cache.current.set(document.id, rows)
        setItems(rows)
        setItemsState('ready')
      })
      .catch(() => {
        if (id !== requestId.current) return
        setItemsState('error')
      })
  }, [controller])

  openRef.current = open

  // Native trigger. The plugin is attached only while a list is on screen and
  // is detached again on unmount. When it attaches, the pointer timer stands
  // down so one hold cannot open the sheet twice.
  React.useEffect(() => {
    if (!hasDocumentLongPress()) return

    let cancelled = false
    let started = false
    let handle: Awaited<ReturnType<typeof onDocumentLongPress>> = null

    const setup = async () => {
      handle = await onDocumentLongPress((event) => {
        if (cancelled) return
        const document = documents.current.get(event.documentId)
        if (!document) return
        if (isInteractivePoint(event.x, event.y)) return
        open(document)
      })

      if (cancelled) {
        void handle?.remove()
        handle = null
        return
      }

      started = await startDocumentLongPress()
    }

    void setup()

    return () => {
      cancelled = true
      void handle?.remove()
      if (started) void stopDocumentLongPress()
    }
  }, [open])

  // Dismiss on Escape, on a scroll of the page behind the sheet, on the soft
  // keyboard opening, and on a viewport change. Scrolling the sheet's own item
  // list must not dismiss it.
  React.useEffect(() => {
    if (!peekDocument) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss()
    }
    const onScroll = (event: Event) => {
      const target = event.target
      if (target instanceof Element && target.closest('[data-peek-surface]')) return
      dismiss()
    }

    // Keyboard signal 1: the visual viewport shrinks while the layout viewport
    // stays the same size. A few Android WebViews pan the page instead of
    // resizing, so the baseline is read again on every open.
    const viewport = window.visualViewport
    const baselineHeight = viewport?.height ?? 0
    const onViewportResize = () => {
      if (!viewport || baselineHeight <= 0) return
      if (baselineHeight - viewport.height > KEYBOARD_DISMISS_PX) dismiss()
    }

    // Keyboard signal 2: focus lands on a text field. The sheet has no text
    // field of its own, so any editable focus means the keyboard is opening.
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest(EDITABLE_SELECTOR)) dismiss()
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('focusin', onFocusIn)
    viewport?.addEventListener('resize', onViewportResize)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('focusin', onFocusIn)
      viewport?.removeEventListener('resize', onViewportResize)
    }
  }, [peekDocument, dismiss])

  const bind = React.useCallback(
    (document: PeekDocument, items?: PeekLineItem[]) => {
      // Register the row so a native event can resolve its document by id.
      documents.current.set(document.id, document)
      // Lists that already hold the line items in memory (waybills keep them
      // in the row's JSONB) can hand them over here, so the peek never has to
      // fetch them again.
      if (items) cache.current.set(document.id, items)

      const begin = (x: number, y: number) => {
        // Keep the JS hold alive even when the native LongPress plugin is
        // attached. If the native bridge fails on a device, this path still
        // opens the preview sheet.
        holdDocument.current = document
        controller.start(x, y)
      }

      return {
        onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
          if (event.pointerType === 'mouse' && event.button !== 0) return
          begin(event.clientX, event.clientY)
        },
        onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
          controller.move(event.clientX, event.clientY)
        },
        onPointerUp: () => {
          controller.end()
        },
        onPointerCancel: cancel,
        onPointerLeave: cancel,
        onTouchStart: (event: React.TouchEvent<HTMLElement>) => {
          if (event.touches.length !== 1) return
          const touch = event.touches[0]
          begin(touch.clientX, touch.clientY)
        },
        onTouchMove: (event: React.TouchEvent<HTMLElement>) => {
          const touch = event.touches[0]
          if (!touch) return
          controller.move(touch.clientX, touch.clientY)
        },
        onTouchEnd: (event: React.TouchEvent<HTMLElement>) => {
          const held = controller.end()
          if (!held) return
          // Suppress the synthetic click Android WebView fires on release.
          event.preventDefault()
          event.stopPropagation()
        },
        onTouchCancel: cancel,
        onClickCapture: (event: React.MouseEvent<HTMLElement>) => {
          if (!controller.consumeClick()) return
          event.preventDefault()
          event.stopPropagation()
        },
        onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
          // Android fires a context menu after a long hold; the peek owns it.
          event.preventDefault()
          event.stopPropagation()
        },
        style: {
          WebkitUserSelect: 'none',
          userSelect: 'none',
          WebkitTouchCallout: 'none',
        } as React.CSSProperties,
      }
    },
    [cancel, controller],
  )

  return { document: peekDocument, items, itemsState, open, dismiss, bind }
}
