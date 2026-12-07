import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

export type SystemLogView = 'active' | 'archived'

export interface SystemLogUrlState {
  view: SystemLogView
  query: string
  setView: (view: SystemLogView) => void
  setQuery: (query: string) => void
}

const VIEW_PARAM = 'view'
const QUERY_PARAM = 'query'

export function parseSystemLogUrlState(params: URLSearchParams): { view: SystemLogView; query: string } {
  return {
    view: params.get(VIEW_PARAM) === 'archived' ? 'archived' : 'active',
    query: params.get(QUERY_PARAM) ?? '',
  }
}

/**
 * Copy of `params` with the log view state applied. Defaults are deleted
 * rather than written so links stay clean, and every unrelated param
 * (notably `section=system-logs` from Settings routing) is preserved.
 */
export function applySystemLogUrlState(
  params: URLSearchParams,
  patch: { view?: SystemLogView; query?: string },
): URLSearchParams {
  const next = new URLSearchParams(params)
  if (patch.view !== undefined) {
    if (patch.view === 'active') next.delete(VIEW_PARAM)
    else next.set(VIEW_PARAM, patch.view)
  }
  if (patch.query !== undefined) {
    if (patch.query) next.set(QUERY_PARAM, patch.query)
    else next.delete(QUERY_PARAM)
  }
  return next
}

export function useSystemLogUrlState(): SystemLogUrlState {
  const [searchParams, setSearchParams] = useSearchParams()
  const { view, query } = parseSystemLogUrlState(searchParams)

  const update = useCallback(
    (patch: { view?: SystemLogView; query?: string }) => {
      if (applySystemLogUrlState(searchParams, patch).toString() === searchParams.toString()) return
      // Query edits replace the history entry (typing must not fill Back);
      // view changes push so Back/Forward restore the previous view.
      setSearchParams((prev) => applySystemLogUrlState(prev, patch), {
        replace: patch.query !== undefined,
      })
    },
    [searchParams, setSearchParams],
  )

  return {
    view,
    query,
    setView: useCallback((next: SystemLogView) => update({ view: next }), [update]),
    setQuery: useCallback((next: string) => update({ query: next }), [update]),
  }
}
