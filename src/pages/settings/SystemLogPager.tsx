import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationEllipsis,
} from "@/components/ui/pagination"
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'

interface SystemLogPaginationProps {
  page: number
  pageCount: number
  totalItems: number
  view: 'active' | 'archived'
  onPageChange: (page: number) => void
}

const controlClass =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border transition active:scale-95 disabled:pointer-events-none disabled:opacity-40'

export function SystemLogPagination({
  page,
  pageCount,
  totalItems,
  view,
  onPageChange,
}: SystemLogPaginationProps) {
  const firstShown = totalItems === 0 ? 0 : (page - 1) * 25 + 1
  const lastShown = Math.min(page * 25, totalItems)

  return (
    <Pagination className="w-full max-w-xs">
      <PaginationContent className="justify-between gap-4">
        <div className="px-1 text-[11px] text-bd-text-muted">
          Showing {firstShown}&ndash;{lastShown} of {totalItems} {view} log
          {totalItems === 1 ? '' : 's'} &middot; page {page} of {pageCount}
        </div>
        <PaginationItem className="flex items-center gap-1">
          <PaginationLink
            href="#"
            size="icon"
            onClick={(e) => { e.preventDefault(); if (page > 1) onPageChange(page - 1) }}
            disabled={page === 1}
            aria-label="Go to previous page"
            className={controlClass + ' border-bd-border text-bd-text-muted'}
          >
            <ChevronLeftIcon className="size-4" />
          </PaginationLink>
          {Array.from({ length: pageCount }, (_, index) => index + 1).map((pageNumber) => {
            const isCurrent = pageNumber === page
            return (
              <PaginationLink
                key={pageNumber}
                href="#"
                onClick={(e) => { e.preventDefault(); onPageChange(pageNumber) }}
                isActive={isCurrent}
                aria-label={`Page ${pageNumber}`}
                className={cn(
                  controlClass,
                  'text-xs font-semibold',
                  isCurrent
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-bd-border text-bd-text-muted hover:bg-muted hover:text-bd-text'
                )}
              >
                {pageNumber}
              </PaginationLink>
            )
          })}
          {pageCount > 3 && <PaginationEllipsis />}
          <PaginationLink
            href="#"
            size="icon"
            onClick={(e) => { e.preventDefault(); if (page < pageCount) onPageChange(page + 1) }}
            disabled={page === pageCount}
            aria-label="Go to next page"
            className={controlClass + ' border-bd-border text-bd-text-muted'}
          >
            <ChevronRightIcon className="size-4" />
          </PaginationLink>
        </PaginationItem>
        <PaginationItem className="flex items-center gap-2">
          <span className="text-muted-foreground text-sm whitespace-nowrap">
            Go to page
          </span>
          <Input
            type="number"
            min={1}
            max={pageCount || 1}
            defaultValue={page}
            className="h-9 w-14 text-center"
            onChange={(e) => {
              const val = parseInt(e.target.value, 10)
              if (!isNaN(val) && val >= 1 && val <= (pageCount || 1)) {
                onPageChange(val)
              }
            }}
          />
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  )
}

export default SystemLogPagination
