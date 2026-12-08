import * as React from 'react'
import { ArrowRight, X } from 'lucide-react'

import { cn } from '@/lib/utils'
import { PEEK_TONE_CLASS, formatNaira, type PeekDocument } from './peek-data'

/**
 * Design A — anchored peek card.
 *
 * DESIGN PROTOTYPE ONLY. Follows the anatomy, measurements, and typography in
 * `18-document-peek-card.md` §5: 320 px max width, 16 px radius, surface
 * background, 1 px line, 0 8px 32px shadow, 14 px padding, three line items
 * plus a "+N more" row, and the grand total in the primary colour.
 *
 * Surface and density follow the approved libraries: the ReUI hover-card
 * surface idiom (`bigdrops-free`), and the Water-melon compact item rhythm.
 */
export function PeekAnchoredCard({
  document,
  onOpen,
  onDismiss,
}: {
  document: PeekDocument
  onOpen: () => void
  onDismiss: () => void
}) {
  const shown = document.items.slice(0, 3)
  const remaining = document.items.length - shown.length

  return (
    <div
      role="dialog"
      aria-label={`${document.kind} ${document.number} preview`}
      data-peek-surface="anchored"
      className={cn(
        'peek-anchored-card w-[320px] max-w-[calc(100%-24px)] overflow-hidden rounded-[16px]',
        'border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] p-3.5',
        'text-[hsl(var(--bd-text))] shadow-[0_8px_32px_rgba(15,23,42,0.12)]',
      )}
      onClick={(event) => {
        event.stopPropagation()
        onOpen()
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[13px] font-[700] leading-none tabular-nums">{document.number}</div>
          <div className="mt-1.5 break-words text-[12px] font-[600]">{document.title}</div>
          <div className="mt-0.5 break-words text-[11px] font-[500] text-[hsl(var(--bd-text-muted))]">
            {document.client}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-2 py-0.5 text-[9px] font-[800] uppercase tracking-[0.08em]',
              PEEK_TONE_CLASS[document.tone],
            )}
          >
            {document.status}
          </span>
          {/* A close affordance on the readable corner, where the eye already is,
              instead of a control buried at the foot of the card. */}
          <button
            type="button"
            className="-me-1 grid size-6 shrink-0 place-items-center rounded-full text-[hsl(var(--bd-text-muted))] outline-none transition-colors hover:bg-[hsl(var(--bd-surface-muted))] focus-visible:ring-2 focus-visible:ring-[hsl(var(--bd-focus-ring))]"
            aria-label="Close preview"
            onClick={(event) => {
              event.stopPropagation()
              onDismiss()
            }}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>
      </div>

      <ul className="mt-3 space-y-1.5">
        {shown.map((item) => (
          <li key={item.id} className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-[11px] font-[500]">{item.description}</span>
            <span className="shrink-0 text-[11px] font-[600] tabular-nums">{formatNaira(item.amount)}</span>
          </li>
        ))}
      </ul>

      {remaining > 0 && (
        <div className="mt-1.5 text-[10px] font-[600] text-[hsl(var(--bd-text-muted))]">
          +{remaining} more {remaining === 1 ? 'item' : 'items'}
        </div>
      )}

      <div className="mt-3 flex items-baseline justify-between gap-2 border-t border-[hsl(var(--bd-border-strong))] pt-2.5">
        <span className="text-[11px] font-[800] uppercase tracking-[0.1em] text-[hsl(var(--bd-text-muted))]">
          Grand total
        </span>
        <span className="text-[13px] font-[800] tabular-nums text-[hsl(var(--bd-button-primary-bg))]">
          {formatNaira(document.amount)}
        </span>
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 text-[10px] font-[600] text-[hsl(var(--bd-text-muted))]">
          Tap to open
          <ArrowRight className="size-3" aria-hidden />
        </span>
        <span className="text-[10px] font-[600] text-[hsl(var(--bd-text-muted))]">
          {shown.length} of {document.items.length} items
        </span>
      </div>
    </div>
  )
}
