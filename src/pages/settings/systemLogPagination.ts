// Pure paging helpers for the system log feed. The error registry caps each
// ring buffer at 200 entries, so a small fixed page size keeps the rendered
// DOM to one page of cards without a virtualization dependency.

export const LOG_PAGE_SIZE = 25

/** Number of pages needed for `totalItems`; an empty list still has page 1. */
export function getPageCount(totalItems: number, pageSize = LOG_PAGE_SIZE): number {
  if (!Number.isFinite(totalItems) || totalItems <= 0) return 1
  return Math.max(1, Math.ceil(totalItems / pageSize))
}

/** Clamp a 1-based page into the valid range for `totalItems`. */
export function clampPage(page: number, totalItems: number, pageSize = LOG_PAGE_SIZE): number {
  if (!Number.isFinite(page)) return 1
  return Math.min(Math.max(1, Math.trunc(page)), getPageCount(totalItems, pageSize))
}

/** Items on one page; clamps first so a stale page renders the last page, never an empty one. */
export function getPageItems<T>(items: T[], page: number, pageSize = LOG_PAGE_SIZE): T[] {
  const start = (clampPage(page, items.length, pageSize) - 1) * pageSize
  return items.slice(start, start + pageSize)
}
