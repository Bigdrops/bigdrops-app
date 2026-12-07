import type { CSSProperties } from 'react'
import { AlertCircle, Archive, ArchiveRestore, CheckCircle2, Copy } from 'lucide-react'
import type { ErrorRegistryEntry } from '@/lib/errorRegistry'
import { getEntrySeverity } from '@/lib/errorSeverity'
import { SeverityBadge } from '@/components/ui/severity-badge'

// Off-screen cards skip layout/paint; `auto` remembers their measured height
// and 6rem approximates a collapsed card so the scrollbar stays stable.
const deferredCardStyle: CSSProperties = {
  contentVisibility: 'auto',
  containIntrinsicSize: 'auto 6rem',
}

const formatTimestamp = (ts: number) =>
  new Date(ts).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

interface SystemLogCardProps {
  entry: ErrorRegistryEntry
  view: 'active' | 'archived'
  isExpanded: boolean
  isCopied: boolean
  deferred: boolean
  onCopy: () => void
  onArchiveToggle: () => void
  onToggleDetails: () => void
}

export default function SystemLogCard({
  entry,
  view,
  isExpanded,
  isCopied,
  deferred,
  onCopy,
  onArchiveToggle,
  onToggleDetails,
}: SystemLogCardProps) {
  return (
    <div
      style={deferred ? deferredCardStyle : undefined}
      className="overflow-hidden rounded-xl border border-bd-border bg-bd-surface transition hover:border-bd-border/80"
    >
      <div className="flex items-start justify-between gap-3 p-3.5 sm:p-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-bd-status-danger-bg text-bd-status-danger-text">
            <AlertCircle className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] font-bold text-bd-text-muted bg-muted/60 px-1.5 py-0.5 rounded">
                {entry.id}
              </span>
              <span className="text-[11px] font-semibold text-bd-text-muted">
                {entry.route}
              </span>
              <span className="text-[10px] text-bd-text-muted/70">
                {formatTimestamp(entry.timestamp)}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h4 className="text-xs font-bold text-bd-text">{entry.title}</h4>
              <SeverityBadge severity={getEntrySeverity(entry)} />
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onCopy}
            title="Copy error details"
            aria-label="Copy error details"
            className="rounded-lg p-1.5 text-bd-text-muted hover:bg-muted hover:text-bd-text transition active:scale-95"
          >
            {isCopied ? <CheckCircle2 className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
          </button>
          <button
            type="button"
            onClick={onArchiveToggle}
            title={view === 'active' ? 'Archive this log' : 'Restore this log'}
            aria-label={view === 'active' ? 'Archive this log' : 'Restore this log'}
            className="rounded-lg p-1.5 text-bd-text-muted hover:bg-muted hover:text-bd-text transition active:scale-95"
          >
            {view === 'active' ? <Archive className="size-3.5" /> : <ArchiveRestore className="size-3.5" />}
          </button>
          <button
            type="button"
            onClick={onToggleDetails}
            className="rounded-lg px-2 py-1 text-[11px] font-semibold text-primary hover:bg-primary/10 transition"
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
