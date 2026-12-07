import { Search, X } from 'lucide-react'

const QUICK_RANGES = [
  { label: 'Today', days: 1 },
  { label: 'Last 7 days', days: 7 },
  { label: 'Last 30 days', days: 30 },
]

interface SystemLogFiltersProps {
  query: string
  fromDate: string
  toDate: string
  filtersActive: boolean
  view: 'active' | 'archived'
  shownCount: number
  totalCount: number
  selectedCount: number
  onQueryChange: (value: string) => void
  onFromDateChange: (value: string) => void
  onToDateChange: (value: string) => void
  onClear: () => void
  onQuickRange: (days: number) => void
}

export default function SystemLogFilters({
  query,
  fromDate,
  toDate,
  filtersActive,
  view,
  shownCount,
  totalCount,
  selectedCount,
  onQueryChange,
  onFromDateChange,
  onToDateChange,
  onClear,
  onQuickRange,
}: SystemLogFiltersProps) {
  return (
    <div className="space-y-2.5 rounded-xl border border-bd-border bg-bd-surface p-3">
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-bd-text-muted" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Search logs by error title, diagnostic message, or route..."
          className="w-full rounded-xl border border-bd-border bg-bd-surface py-2.5 pl-10 pr-4 text-xs text-bd-text placeholder:text-bd-text-muted/60 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
        />
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-[130px] flex-1 flex-col gap-1 sm:max-w-[240px]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-bd-text-muted">
            From
          </span>
          <input
            type="date"
            value={fromDate}
            max={toDate || undefined}
            onChange={(e) => onFromDateChange(e.target.value)}
            className="w-full rounded-lg border border-bd-border bg-bd-surface px-2 py-1.5 text-xs text-bd-text focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </label>
        <label className="flex min-w-[130px] flex-1 flex-col gap-1 sm:max-w-[240px]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-bd-text-muted">
            To
          </span>
          <input
            type="date"
            value={toDate}
            min={fromDate || undefined}
            onChange={(e) => onToDateChange(e.target.value)}
            className="w-full rounded-lg border border-bd-border bg-bd-surface px-2 py-1.5 text-xs text-bd-text focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </label>
        {filtersActive && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-bd-border px-2.5 py-1.5 text-[11px] font-semibold text-bd-text-muted transition hover:bg-muted hover:text-bd-text"
          >
            <X className="size-3" />
            Clear
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10px] font-bold uppercase tracking-wider text-bd-text-muted">
          Quick range
        </span>
        {QUICK_RANGES.map((range) => (
          <button
            key={range.days}
            type="button"
            onClick={() => onQuickRange(range.days)}
            className="inline-flex min-h-[44px] items-center rounded-md border border-bd-border px-2.5 py-1.5 text-[11px] font-semibold text-bd-text-muted transition hover:bg-muted hover:text-bd-text"
          >
            {range.label}
          </button>
        ))}
      </div>

      <p className="text-[11px] text-bd-text-muted">
        Showing {shownCount} of {totalCount} {view} log{totalCount === 1 ? '' : 's'}
        {filtersActive ? ' (filtered)' : ''}
        {selectedCount > 0 ? ` · ${selectedCount} selected` : ''}
      </p>
    </div>
  )
}
