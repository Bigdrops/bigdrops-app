/**
 * AiUsagePanel — AI consumption totals and the per-user leaderboard.
 *
 * Platform administrators only. The panel is collapsed by default and fetches
 * nothing until it is opened, so it costs no request and no render time in the
 * normal settings view.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, ChevronDown, Loader2, Trophy } from 'lucide-react'

import { supabase } from '@/supabase'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Skeleton } from '@/components/ui/skeleton'
import { getEndpointUrl } from './api'
import { classifyAppError } from '@/lib/errors/classifyAppError'
import { loadWithWakeUp } from './loadWithWakeUp'

type LeaderboardRow = {
  user_id: string
  user_label: string
  requests: number
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  cost_usd: number | null
  unknown_cost_rows: number
  tenants: number
  last_seen: string
}

type ProviderRow = {
  provider_id: string
  model_id: string
  requests: number
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  cost_usd: number | null
  timed_requests: number
  avg_ttft_ms: number | null
  avg_tokens_per_second: number | null
  tokens_per_second: number | null
}

type DayRow = {
  day: string
  requests: number
  total_tokens: number
  cost_usd: number | null
}

type UsageTotals = {
  requests: number
  promptTokens: number
  completionTokens: number
  totalTokens: number
  costUsd: number
  unknownCostRows: number
  estimatedRows: number
  unavailableRows: number
  failedRequests: number
  distinctUsers: number
  timedRequests: number
  avgTtftMs: number | null
  weightedTokensPerSecond: number | null
}

type UsageSummary = {
  totals: UsageTotals
  leaderboard: LeaderboardRow[]
  byDay: DayRow[]
  byProvider: ProviderRow[]
}

const WINDOW_DAYS = 30

export function AiUsagePanel() {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [wakeStatus, setWakeStatus] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<UsageSummary | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError(null)
    setWakeStatus('')
    try {
      const payload = await loadWithWakeUp(async (signal) => {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session?.access_token) throw classifyAppError({ status: 401 })
        const res = await fetch(`${getEndpointUrl('/api/ai-usage')}?days=${WINDOW_DAYS}&limit=25`, {
          credentials: 'include',
          headers: { Authorization: `Bearer ${session.access_token}` },
          signal,
        })
        const body = await res.json().catch(() => null) as
          { ok?: boolean; summary?: UsageSummary; error?: string } | null
        if (!res.ok) throw { status: res.status, message: body?.error ?? '' }
        return body
      }, {
        signal: controller.signal,
        online: typeof navigator === 'undefined' ? undefined : navigator.onLine,
        onAttempt: (attempt, total) => setWakeStatus(`Connecting to server… (${attempt}/${total})`),
      })
      if (controller.signal.aborted) return
      if (!payload?.ok || !payload.summary) {
        setError(payload?.error || 'AI usage is not available yet.')
        return
      }
      setSummary(payload.summary)
    } catch (err) {
      const classified = classifyAppError(err)
      if (classified.code !== 'cancelled' && !controller.signal.aborted) setError(classified.message)
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
        setWakeStatus('')
      }
    }
  }, [])

  useEffect(() => {
    if (open && !summary && !loading) void load()
  }, [open, summary, loading, load])

  useEffect(() => () => abortRef.current?.abort(), [])

  const totals = summary?.totals
  const hasData = (totals?.requests ?? 0) > 0

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next && !summary && !loading) void load()
      }}
      className="rounded-xl border border-bd-border bg-bd-surface p-4"
    >
      <CollapsibleTrigger className="flex w-full items-center justify-between text-left">
        <div className="flex items-center gap-2">
          <Trophy size={15} className="text-bd-primary" />
          <h3 className="text-xs font-bold uppercase tracking-wider text-bd-text">AI Usage &amp; Leaderboard</h3>
          {hasData && (
            <span className="text-[10px] text-bd-text-muted">
              {totals?.requests} req · {formatTokens(totals?.totalTokens ?? 0)} tok · {totals?.distinctUsers} users
            </span>
          )}
        </div>
        <ChevronDown size={14} className={open ? 'rotate-180 transition-transform' : 'transition-transform'} />
      </CollapsibleTrigger>

      <CollapsibleContent className="mt-3 space-y-3 border-t border-bd-border pt-3">
        {loading && (
          <div className="space-y-1.5" aria-busy="true">
            <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{wakeStatus}</div>
            {wakeStatus ? <p className="text-[10px] text-bd-text-muted">{wakeStatus}</p> : null}
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-2/3" />
          </div>
        )}

        {!loading && error && (
          <p className="text-[11px] text-bd-text-muted">{error}</p>
        )}

        {!loading && !error && summary && !hasData && (
          <p className="text-[11px] text-bd-text-muted">
            No AI requests recorded in the last {WINDOW_DAYS} days.
          </p>
        )}

        {!loading && !error && summary && hasData && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Requests" value={String(totals?.requests ?? 0)} />
              <Stat label="Tokens" value={formatTokens(totals?.totalTokens ?? 0)} />
              <Stat label="Cost (USD)" value={formatCost(totals?.costUsd ?? 0, totals?.unknownCostRows ?? 0)} />
              <Stat label="Failed" value={String(totals?.failedRequests ?? 0)} />
            </div>

            {summary.byDay.length > 0 && (
              <div className="rounded-lg border border-bd-border/60 bg-bd-surface-muted p-2.5">
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-bd-text-muted">
                  Daily consumption
                </p>
                <div className="flex h-16 items-end gap-1">
                  {summary.byDay.slice(-30).map((day) => {
                    const max = Math.max(...summary.byDay.map((d) => d.total_tokens), 1)
                    const height = Math.max(2, Math.round((day.total_tokens / max) * 100))
                    return (
                      <div
                        key={day.day}
                        className="flex-1 rounded-sm bg-bd-primary/60"
                        style={{ height: `${height}%` }}
                        title={`${day.day}: ${day.requests} req, ${formatTokens(day.total_tokens)} tok`}
                      />
                    )
                  })}
                </div>
              </div>
            )}

            <div>
              <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-bd-text-muted">
                Leaderboard by user
              </p>
              <div className="max-h-64 overflow-y-auto space-y-1">
                {summary.leaderboard.map((row, index) => (
                  <div
                    key={row.user_id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 rounded-md border border-bd-border/50 bg-bd-surface-muted px-2.5 py-1.5 min-w-0"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="w-4 shrink-0 text-[10px] font-bold text-bd-text-muted">{index + 1}</span>
                      <span className="truncate text-[11px] font-semibold text-bd-text" title={row.user_label}>
                        {row.user_label}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-[10px] text-bd-text-muted shrink-0 pl-6 sm:pl-0">
                      <span>{row.requests} req</span>
                      <span className="font-mono">{formatTokens(row.total_tokens)} tok</span>
                      <span className="font-mono">{formatCost(row.cost_usd ?? 0, row.unknown_cost_rows)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {summary.byProvider.length > 0 && (
              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-bd-text-muted">
                  By provider and model
                </p>
                <div className="max-h-40 space-y-1 overflow-y-auto">
                  {summary.byProvider.map((row) => (
                    <div
                      key={`${row.provider_id}:${row.model_id}`}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 rounded-md border border-bd-border/50 bg-bd-surface-muted px-2.5 py-1.5 text-[10px] min-w-0"
                    >
                      <span className="truncate font-mono text-bd-text" title={`${row.provider_id}/${row.model_id}`}>
                        {row.provider_id}/{row.model_id}
                      </span>
                      <span className="flex flex-wrap shrink-0 gap-3 text-bd-text-muted">
                        <span>{row.requests} req</span>
                        <span className="font-mono">{formatTokens(row.total_tokens)} tok</span>
                        <span className="font-mono" title="Average time to first token">
                          TTFT {row.avg_ttft_ms !== null ? `${row.avg_ttft_ms}ms` : '—'}
                        </span>
                        <span className="font-mono" title="Tokens per second, weighted over the generation window">
                          {row.tokens_per_second !== null
                            ? `${row.tokens_per_second} tok/s`
                            : '— tok/s'}
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
                <p className="mt-1 text-[10px] text-bd-text-muted">
                  TTFT is the wait for the first token. tok/s is weighted over the generation window, so short
                  answers do not distort it. A provider with no timed request shows no rate.
                </p>
              </div>
            )}

            <p className="flex items-center gap-1 text-[10px] text-bd-text-muted">
              <Activity size={10} aria-hidden="true" />
              {totals?.estimatedRows ?? 0} estimated · {totals?.unavailableRows ?? 0} uncounted · {totals?.unknownCostRows ?? 0}{' '}
              at unknown price
              {totals?.weightedTokensPerSecond != null && (
                <> · fleet {totals.weightedTokensPerSecond} tok/s</>
              )}
              {totals?.avgTtftMs != null && <> · avg TTFT {totals.avgTtftMs}ms</>}
            </p>
          </>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-bd-border/60 bg-bd-surface-muted px-2.5 py-2">
      <p className="text-[10px] uppercase tracking-wider text-bd-text-muted">{label}</p>
      <p className="font-mono text-sm font-semibold text-bd-text">{value}</p>
    </div>
  )
}

export function formatTokens(value: number): string {
  if (!Number.isFinite(value)) return '0'
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(Math.round(value))
}

export function formatCost(value: number | null, unknownRows: number): string {
  if (value === null || value === undefined) return '—'
  if (unknownRows > 0) return `$${value.toFixed(4)}+`
  return `$${value.toFixed(4)}`
}
