import * as React from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, Building2, Package } from 'lucide-react'

import { cn } from '@/lib/utils'
import { formatNaira } from '@/lib/formatters/money'
import type { StatusTone } from '@/lib/statusTheme'
import type { PeekDocument, PeekLineItem } from './types'
import type { PeekItemsState } from './use-document-peek'
import './document-peek.css'

const TONE_CLASS: Record<StatusTone, string> = {
  success:
    'bg-[hsl(var(--bd-status-success-bg))] text-[hsl(var(--bd-status-success-text))] border-[hsl(var(--bd-status-success-border))]',
  warning:
    'bg-[hsl(var(--bd-status-warning-bg))] text-[hsl(var(--bd-status-warning-text))] border-[hsl(var(--bd-status-warning-border))]',
  danger:
    'bg-[hsl(var(--bd-status-danger-bg))] text-[hsl(var(--bd-status-danger-text))] border-[hsl(var(--bd-status-danger-border))]',
  info: 'bg-[hsl(var(--bd-status-info-bg))] text-[hsl(var(--bd-status-info-text))] border-[hsl(var(--bd-status-info-border))]',
  neutral:
    'bg-[hsl(var(--bd-surface-muted))] text-[hsl(var(--bd-text-muted))] border-[hsl(var(--bd-border-strong))]',
}

const MAX_ITEMS = 5

/**
 * Design B — production document peek sheet.
 *
 * Bottom sheet on a phone, right-docked panel from 640 px up. Shows five line
 * items plus a "+N more" count, the client line, the grand total, and an
 * explicit Open action. The trigger is the hold gesture from
 * `useDocumentPeek`; a normal tap still opens the document.
 */
export function DocumentPeekSheet({
  document: doc,
  items,
  itemsState,
  onOpen,
  onDismiss,
}: {
  document: PeekDocument | null
  items: PeekLineItem[]
  itemsState: PeekItemsState
  onOpen: () => void
  onDismiss: () => void
}) {
  const dialogRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    if (!doc) return
    dialogRef.current?.focus()
  }, [doc])

  if (!doc || typeof document === 'undefined') return null

  const shown = items.slice(0, MAX_ITEMS)
  const remaining = items.length - shown.length
  // RFQs, waybills and letters carry no money; they show quantities only.
  const showAmounts = doc.showAmounts !== false

  return createPortal(
    <>
      <div className="bd-peek-scrim" onClick={onDismiss} aria-hidden="true" />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`${doc.kind} ${doc.number} preview`}
        tabIndex={-1}
        data-peek-surface="sheet"
        className="bd-peek-sheet bg-bd-overlay-bg text-bd-overlay-text outline-none"
      >
        <div className="bd-peek-handle" aria-hidden="true" />

        <div className="shrink-0 px-4 pb-3 pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[10px] font-[800] uppercase tracking-[0.16em] text-[hsl(var(--bd-text-muted))]">
              {doc.kind} · {doc.number}
            </span>
            <span
              className={cn(
                'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[9px] font-[800] uppercase tracking-[0.08em]',
                TONE_CLASS[doc.tone],
              )}
            >
              {doc.status}
            </span>
          </div>

          {doc.title ? (
            <div className="mt-1 break-words text-[15px] font-extrabold leading-snug tracking-[-0.01em]">
              {doc.title}
            </div>
          ) : null}

          {/* A long client name wraps to its own line instead of pushing the
              amount past the sheet edge on a narrow phone. */}
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="inline-flex min-w-0 max-w-full items-center gap-1 text-[11px] font-medium text-[hsl(var(--bd-text-muted))]">
              <Building2 className="size-3 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{doc.client || 'No client'}</span>
            </span>
            {showAmounts && (
              <span className="shrink-0 text-[22px] font-extrabold leading-none tabular-nums">
                {formatNaira(doc.amount)}
              </span>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto border-t border-[hsl(var(--bd-border-strong))] px-4">
          <div className="flex items-center gap-1.5 py-2 text-[10px] font-extrabold uppercase tracking-[0.12em] text-[hsl(var(--bd-text-muted))]">
            <Package className="size-3" aria-hidden />
            {itemsState === 'ready' ? `${items.length} line ${items.length === 1 ? 'item' : 'items'}` : 'Line items'}
          </div>

          {itemsState === 'loading' && (
            <div className="space-y-2 pb-3" aria-hidden="true">
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex items-center justify-between gap-3 py-1.5">
                  <div className="h-3 w-2/3 animate-pulse rounded-full bg-[hsl(var(--bd-surface-muted))]" />
                  <div className="h-3 w-14 animate-pulse rounded-full bg-[hsl(var(--bd-surface-muted))]" />
                </div>
              ))}
            </div>
          )}

          {itemsState === 'error' && (
            <p className="pb-3 text-[11px] leading-relaxed text-[hsl(var(--bd-text-muted))]">
              Could not load the line items. Open the document to see them.
            </p>
          )}

          {itemsState === 'ready' && items.length === 0 && (
            <p className="pb-3 text-[11px] leading-relaxed text-[hsl(var(--bd-text-muted))]">
              This document has no line items.
            </p>
          )}

          {itemsState === 'ready' && shown.length > 0 && (
            <ul className="divide-y divide-[hsl(var(--bd-border-strong)/0.6)] pb-2">
              {shown.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="break-words text-[12px] font-semibold">{item.description}</div>
                    <div className="mt-0.5 text-[10.5px] font-medium tabular-nums text-[hsl(var(--bd-text-muted))]">
                      {showAmounts
                        ? `${item.quantity ?? 1} × ${formatNaira(item.unitPrice ?? 0)}`
                        : `Qty ${item.quantity ?? 1}${item.unit ? ` · ${item.unit}` : ''}`}
                    </div>
                  </div>
                  {showAmounts && (
                    <span className="shrink-0 text-[11.5px] font-bold tabular-nums">
                      {formatNaira(item.amount ?? 0)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {itemsState === 'ready' && remaining > 0 && (
            <div className="pb-3 text-[10.5px] font-bold text-[hsl(var(--bd-text-muted))]">
              +{remaining} more {remaining === 1 ? 'item' : 'items'}
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-[hsl(var(--bd-border-strong))] bg-bd-overlay-bg px-4 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] pt-3">
          {showAmounts && (
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[hsl(var(--bd-text-muted))]">
                Grand total
              </span>
              <span className="text-[16px] font-extrabold tabular-nums">{formatNaira(doc.amount)}</span>
            </div>
          )}

          <div className={cn('flex items-center gap-2', showAmounts && 'mt-2.5')}>
            <button
              type="button"
              onClick={onOpen}
              className="inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[var(--bd-radius-lg)] bg-[hsl(var(--bd-button-primary-bg))] px-4 text-[13px] font-extrabold text-[hsl(var(--bd-button-primary-text))] outline-none transition-transform active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-[hsl(var(--bd-focus-ring))] focus-visible:ring-offset-2"
            >
              <span className="truncate">Open {doc.kind.toLowerCase()}</span>
              <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="inline-flex h-11 items-center justify-center rounded-[var(--bd-radius-lg)] border border-[hsl(var(--bd-border-strong))] px-3 text-[12px] font-bold text-[hsl(var(--bd-text-muted))] outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--bd-focus-ring))]"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  )
}
