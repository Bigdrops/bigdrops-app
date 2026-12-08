import * as React from 'react'
import { ArrowUpRight, Building2, Package } from 'lucide-react'

import { cn } from '@/lib/utils'
import { PEEK_TONE_CLASS, formatNaira, type PeekDocument } from './peek-data'

/**
 * Design B — peek sheet.
 *
 * DESIGN PROTOTYPE ONLY. A bottom sheet rather than an anchored card, so the
 * preview can carry five line items, the client line, and the total on a
 * thumb-reachable surface without covering the pressed row.
 *
 * Composed from the approved libraries: the ReUI drawer anatomy
 * (`bigdrops-free` — bottom sheet, grab handle, `max-h`, top radius, top
 * border), Water-melon's compact item rows and surface hierarchy, and the
 * Kinetics glide easing on entrance.
 */
export function PeekBottomSheet({
  document,
  onOpen,
  onDismiss,
}: {
  document: PeekDocument
  onOpen: () => void
  onDismiss: () => void
}) {
  const shown = document.items.slice(0, 5)
  const remaining = document.items.length - shown.length

  return (
    <>
      <div
        className="peek-scrim absolute inset-0 z-20 bg-[hsl(var(--bd-overlay-scrim))]"
        onClick={onDismiss}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${document.kind} ${document.number} preview`}
        data-peek-surface="sheet"
        className="peek-sheet"
      >
        <div className="peek-sheet-handle" aria-hidden="true" />

        <div className="shrink-0 px-4 pb-3 pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-[800] uppercase tracking-[0.16em] text-[hsl(var(--bd-text-muted))]">
              {document.kind} · {document.number}
            </span>
            <span
              className={cn(
                'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[9px] font-[800] uppercase tracking-[0.08em]',
                PEEK_TONE_CLASS[document.tone],
              )}
            >
              {document.status}
            </span>
          </div>

          <div className="mt-1 break-words text-[15px] font-[800] leading-snug tracking-[-0.01em]">
            {document.title}
          </div>

          {/* A long client name wraps to its own line instead of pushing the
              amount past the sheet edge on a 320 px phone. */}
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="inline-flex min-w-0 max-w-full items-center gap-1 text-[11px] font-[500] text-[hsl(var(--bd-text-muted))]">
              <Building2 className="size-3 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{document.client}</span>
            </span>
            <span className="shrink-0 text-[22px] font-[800] leading-none tabular-nums">
              {formatNaira(document.amount)}
            </span>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto border-t border-[hsl(var(--bd-border-strong))] px-4">
          <div className="flex items-center gap-1.5 py-2 text-[10px] font-[800] uppercase tracking-[0.12em] text-[hsl(var(--bd-text-muted))]">
            <Package className="size-3" aria-hidden />
            {document.items.length} line items
          </div>

          <ul className="divide-y divide-[hsl(var(--bd-border-strong)/0.6)] pb-2">
            {shown.map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="break-words text-[12px] font-[600]">{item.description}</div>
                  <div className="mt-0.5 text-[10.5px] font-[500] tabular-nums text-[hsl(var(--bd-text-muted))]">
                    {item.quantity} × {formatNaira(item.unitPrice)}
                  </div>
                </div>
                <span className="shrink-0 text-[11.5px] font-[700] tabular-nums">{formatNaira(item.amount)}</span>
              </li>
            ))}
          </ul>

          {remaining > 0 && (
            <div className="pb-3 text-[10.5px] font-[700] text-[hsl(var(--bd-text-muted))]">
              +{remaining} more {remaining === 1 ? 'item' : 'items'}
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] px-4 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] pt-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[10px] font-[800] uppercase tracking-[0.14em] text-[hsl(var(--bd-text-muted))]">
              Grand total
            </span>
            <span className="text-[16px] font-[800] tabular-nums">{formatNaira(document.amount)}</span>
          </div>

          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              onClick={onOpen}
              className="inline-flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[var(--bd-radius-lg)] bg-[hsl(var(--bd-button-primary-bg))] px-4 text-[13px] font-[800] text-[hsl(var(--bd-button-primary-text))] outline-none transition-transform active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-[hsl(var(--bd-focus-ring))] focus-visible:ring-offset-2"
            >
              <span className="truncate">Open {document.kind.toLowerCase()}</span>
              <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
            </button>
            <button
              type="button"
              onClick={onDismiss}
              className="inline-flex h-11 items-center justify-center rounded-[var(--bd-radius-lg)] border border-[hsl(var(--bd-border-strong))] px-3 text-[12px] font-[700] text-[hsl(var(--bd-text-muted))] outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--bd-focus-ring))]"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
