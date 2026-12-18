import type { IndraTableRow } from '@/lib/ai-assistant/attachments/tableRows'
import {
  FALLBACK_REASON_LABELS,
  READER_BADGE_LABELS,
  type DocumentReader,
  type FallbackReason,
} from '@/lib/ai-assistant/attachments/readerRouter'

function updateRow(rows: IndraTableRow[], index: number, patch: Partial<IndraTableRow>): IndraTableRow[] {
  return rows.map((row, current) => (current === index ? { ...row, ...patch } : row))
}

export function BoluAttachmentConfirmation({
  rows,
  reader,
  fallbackReason,
  onChange,
  onConfirm,
  onCancel,
}: {
  rows: IndraTableRow[]
  reader?: DocumentReader
  fallbackReason?: FallbackReason
  onChange: (rows: IndraTableRow[]) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  if (rows.length === 0) return null

  return (
    <section className="ac-attach-confirm mx-3 mb-3 rounded-xl border border-[var(--ac-line)] bg-[var(--ac-surface)] p-3" aria-label="Confirm extracted rows">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-[var(--ac-ink)]">Confirm rows</h3>
          <p className="text-xs text-[var(--ac-muted)]">
            Check the printed table before it becomes a draft. Nothing is sent or saved yet.
          </p>
          {reader ? (
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center rounded-full border border-[var(--ac-line)] px-2 py-0.5 text-[10px] text-[var(--ac-muted)]">
                {READER_BADGE_LABELS[reader]}
              </span>
              {fallbackReason ? (
                <span className="inline-flex items-center rounded-full bg-[var(--ac-muted-surface)] px-2 py-0.5 text-[10px] text-[var(--ac-muted)]">
                  {FALLBACK_REASON_LABELS[fallbackReason]}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
        <button type="button" className="text-xs text-[var(--ac-muted)]" onClick={onCancel}>
          Discard
        </button>
      </div>

      <div className="max-h-72 overflow-auto">
        <table className="w-full min-w-[36rem] border-collapse text-xs">
          <thead>
            <tr className="text-left text-[var(--ac-muted)]">
              <th scope="col" className="px-1 py-1">#</th>
              <th scope="col" className="px-1 py-1">Description</th>
              <th scope="col" className="px-1 py-1">Qty</th>
              <th scope="col" className="px-1 py-1">Unit</th>
              <th scope="col" className="px-1 py-1">Unit price</th>
              <th scope="col" className="px-1 py-1"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr
                key={`${row.sl}-${index}`}
                data-needs-review={row.needsReview ? 'true' : 'false'}
                className={row.needsReview ? 'bg-[var(--ac-muted-surface)]' : undefined}
              >
                <td className="px-1 py-1 tabular-nums">{row.sl}</td>
                <td className="px-1 py-1">
                  <input
                    className="w-full min-w-0 rounded border border-[var(--ac-line)] bg-transparent px-1 text-xs"
                    value={row.description}
                    aria-label={`Description for row ${row.sl}`}
                    onChange={(event) => onChange(updateRow(rows, index, { description: event.target.value }))}
                  />
                  {row.rawCell ? (
                    <span className="block truncate text-[10px] text-[var(--ac-muted)]" title={row.rawCell}>
                      Original cell: {row.rawCell}
                    </span>
                  ) : null}
                </td>
                <td className="px-1 py-1">
                  <input
                    className="w-16 rounded border border-[var(--ac-line)] bg-transparent px-1 text-xs tabular-nums"
                    inputMode="decimal"
                    value={row.quantity ?? ''}
                    aria-label={`Quantity for row ${row.sl}`}
                    onChange={(event) => {
                      const raw = event.target.value
                      const quantity = raw === '' ? null : Number(raw)
                      onChange(updateRow(rows, index, {
                        quantity: quantity !== null && Number.isFinite(quantity) ? quantity : null,
                        needsReview: quantity === null || !Number.isFinite(quantity),
                      }))
                    }}
                  />
                </td>
                <td className="px-1 py-1">
                  <input
                    className="w-16 rounded border border-[var(--ac-line)] bg-transparent px-1 text-xs"
                    value={row.unit ?? ''}
                    aria-label={`Unit for row ${row.sl}`}
                    onChange={(event) => onChange(updateRow(rows, index, { unit: event.target.value || null }))}
                  />
                </td>
                <td className="px-1 py-1">
                  <input
                    className="w-20 rounded border border-[var(--ac-line)] bg-transparent px-1 text-xs tabular-nums"
                    inputMode="decimal"
                    value={row.unitPrice ?? ''}
                    aria-label={`Unit price for row ${row.sl}`}
                    onChange={(event) => {
                      const raw = event.target.value
                      const price = raw === '' ? null : Number(raw)
                      onChange(updateRow(rows, index, {
                        unitPrice: price !== null && Number.isFinite(price) ? price : null,
                        needsReview: price === null,
                      }))
                    }}
                  />
                </td>
                <td className="px-1 py-1">
                  <button
                    type="button"
                    className="text-[var(--ac-muted)]"
                    aria-label={`Remove row ${row.sl}`}
                    onClick={() => onChange(rows.filter((_, current) => current !== index))}
                  >
                    <span aria-hidden="true">×</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-xs text-[var(--ac-muted)]">
          {rows.filter((row) => row.needsReview).length} row(s) need review
        </span>
        <button
          type="button"
          className="rounded-lg bg-[var(--ac-accent)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-40"
          onClick={onConfirm}
          disabled={rows.length === 0}
        >
          Confirm rows
        </button>
      </div>
    </section>
  )
}
