import { ChevronLeft, ChevronRight } from 'lucide-react'
import { LOG_PAGE_SIZE } from './systemLogPagination'

interface SystemLogPaginationProps {
  page: number
  pageCount: number
  totalItems: number
  view: 'active' | 'archived'
  onPageChange: (page: number) => void
}

const controlClass =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border transition active:scale-95 disabled:pointer-events-none disabled:opacity-40'

export default function SystemLogPagination({
  page,
  pageCount,
  totalItems,
  view,
  onPageChange,
}: SystemLogPaginationProps) {
  const firstShown = totalItems === 0 ? 0 : (page - 1) * LOG_PAGE_SIZE + 1
  const lastShown = Math.min(page * LOG_PAGE_SIZE, totalItems)

  return (
    <nav
      aria-label="Log pages"
      className="flex flex-col gap-2 rounded-xl border border-bd-border bg-bd-surface p-2.5 sm:flex-row sm:items-center sm:justify-between"
    >
      <p aria-live="polite" className="px-1 text-[11px] text-bd-text-muted">
        Showing {firstShown}&ndash;{lastShown} of {totalItems} {view} log
        {totalItems === 1 ? '' : 's'} &middot; page {page} of {pageCount}
      </p>
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => onPageChange(page - 1)}
          disabled={page === 1}
          aria-label="Previous page"
          className={`${controlClass} border-bd-border text-bd-text-muted hover:bg-muted hover:text-bd-text`}
        >
          <ChevronLeft className="size-4" />
        </button>
        {Array.from({ length: pageCount }, (_, index) => index + 1).map((pageNumber) => {
          const isCurrent = pageNumber === page
          return (
            <button
              key={pageNumber}
              type="button"
              onClick={() => onPageChange(pageNumber)}
              aria-label={`Page ${pageNumber}`}
              aria-current={isCurrent ? 'page' : undefined}
              className={`${controlClass} text-xs font-semibold ${
                isCurrent
                  ? 'border-primary/40 bg-primary/10 text-primary'
                  : 'border-bd-border text-bd-text-muted hover:bg-muted hover:text-bd-text'
              }`}
            >
              {pageNumber}
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => onPageChange(page + 1)}
          disabled={page === pageCount}
          aria-label="Next page"
          className={`${controlClass} border-bd-border text-bd-text-muted hover:bg-muted hover:text-bd-text`}
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
    </nav>
  )
}
