import { AlertCircle, Archive, ArchiveRestore, CheckCircle2, Copy } from 'lucide-react'
import type { ErrorRegistryEntry } from '@/lib/errorRegistry'

export const formatLogTimestamp = (ts: number) =>
  new Date(ts).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

interface SystemLogEntryCardProps {
  entry: ErrorRegistryEntry
  view: 'active' | 'archived'
  isSelected: boolean
  isExpanded: boolean
  isCopied: boolean
  onToggleSelect: () => void
  onCopy: () => void
  onViewToggle: () => void
  onToggleDetails: () => void
}

export default function SystemLogEntryCard({
  entry,
  view,
  isSelected,
  isExpanded,
  isCopied,
  onToggleSelect,
  onCopy,
  onViewToggle,
  onToggleDetails,
}: SystemLogEntryCardProps) {
  return (
    <div
      className={`overflow-hidden rounded-xl border bg-bd-surface transition ${
        isSelected ? 'border-primary/60 ring-1 ring-primary/20' : 'border-bd-border'
      }`}
    >
      <div className="flex flex-col gap-2 p-3.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3 sm:p-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <input
            type="checkbox"
            checked={isSelected}
            onChange={onToggleSelect}
            className="mt-1.5 size-4 shrink-0 accent-primary"
            aria-label={`Select log ${entry.id}`}
          />
          <div className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-bd-status-danger-bg text-bd-status-danger-text">
            <AlertCircle className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="max-w-full break-all rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] font-bold text-bd-text-muted">
                {entry.id}
              </span>
              <span className="text-[11px] font-semibold text-bd-text-muted">{entry.route}</span>
              <span className="text-[10px] text-bd-text-muted/70">
                {formatLogTimestamp(entry.timestamp)}
              </span>
            </div>
            <h4 className="mt-1 text-xs font-bold text-bd-text">{entry.title}</h4>
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-1.5 sm:justify-start">
          <button
            type="button"
            onClick={onCopy}
            title="Copy error details"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-2 text-bd-text-muted hover:bg-muted hover:text-bd-text transition active:scale-95"
          >
            {isCopied ? (
              <CheckCircle2 className="size-3.5 text-emerald-500" />
            ) : (
              <Copy className="size-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onViewToggle}
            title={view === 'active' ? 'Archive this log' : 'Restore this log'}
            aria-label={view === 'active' ? 'Archive this log' : 'Restore this log'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-2 text-bd-text-muted hover:bg-muted hover:text-bd-text transition active:scale-95"
          >
            {view === 'active' ? (
              <Archive className="size-3.5" />
            ) : (
              <ArchiveRestore className="size-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onToggleDetails}
            className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-primary hover:bg-primary/10 transition"
          >
            {isExpanded ? 'Hide' : 'Details'}
          </button>
        </div>
      </div>

      {isExpanded && entry.diagnostic && (
        <div className="border-t border-bd-border bg-muted/30 p-3 sm:p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-bd-text-muted">
              Diagnostic Trace
            </span>
          </div>
          <pre className="overflow-x-auto rounded-lg bg-black/80 p-3 font-mono text-[11px] leading-relaxed text-zinc-100">
            {entry.diagnostic}
          </pre>
        </div>
      )}
    </div>
  )
}
