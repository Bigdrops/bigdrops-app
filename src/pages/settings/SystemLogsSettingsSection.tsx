import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Copy,
  Download,
  Mail,
  MessageCircle,
  Trash2,
  Search,
  CheckCircle2,
  Terminal,
  Archive,
  ArchiveRestore,
  Share,
  FileSpreadsheet,
} from 'lucide-react'
import { errorRegistry, type ErrorRegistryEntry } from '@/lib/errorRegistry'
import { feedback } from '@/lib/feedback'
import { useSystemLogUrlState } from '@/hooks/useSystemLogUrlState'
import SystemLogCard from './SystemLogCard'
import SystemLogPager from './SystemLogPager'
import {
  clampPage,
  getPageCount,
  getPageItems,
} from './systemLogPagination'

const DEVELOPER_EMAIL = 'jaiyewisdom@gmail.com'
const DEVELOPER_WHATSAPP = 'https://wa.me/2348150240192'
const UNDO_TOAST_DURATION = 6000

// RFC 4180 quoting, with a leading apostrophe for values a spreadsheet would
// otherwise evaluate as a formula (CSV injection).
const csvCell = (value: string) => {
  const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return `"${guarded.replace(/"/g, '""')}"`
}

export default function SystemLogsSettingsSection() {
  const [logs, setLogs] = useState<ErrorRegistryEntry[]>([])
  const [archivedLogs, setArchivedLogs] = useState<ErrorRegistryEntry[]>([])
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const feedTopRef = useRef<HTMLDivElement>(null)
  // View + search live in the URL so reload, Back/Forward and shared links
  // restore them; `?section=system-logs` from Settings routing is preserved.
  const { view, query, setView, setQuery } = useSystemLogUrlState()

  useEffect(() => {
    const unsubscribeActive = errorRegistry.subscribe((entries) => setLogs(entries))
    const unsubscribeArchive = errorRegistry.subscribeArchive((entries) => setArchivedLogs(entries))
    return () => {
      unsubscribeActive()
      unsubscribeArchive()
    }
  }, [])

  const currentLogs = view === 'active' ? logs : archivedLogs

  const filteredLogs = useMemo(() => {
    if (!query.trim()) return currentLogs
    const q = query.toLowerCase()
    return currentLogs.filter(
      (entry) =>
        entry.title.toLowerCase().includes(q) ||
        entry.diagnostic.toLowerCase().includes(q) ||
        entry.route.toLowerCase().includes(q) ||
        entry.id.toLowerCase().includes(q),
    )
  }, [currentLogs, query])

  const pageCount = getPageCount(filteredLogs.length)
  const currentPage = clampPage(page, filteredLogs.length)
  const pageLogs = getPageItems(filteredLogs, currentPage)

  // Clamp when archiving/restoring shrinks the list, and reset on view or
  // search changes (including Back/Forward, since both live in the URL).
  useEffect(() => {
    setPage((previous) => clampPage(previous, filteredLogs.length))
  }, [filteredLogs.length])
  useEffect(() => {
    setPage(1)
  }, [view, query])

  const goToPage = (next: number) => {
    const target = clampPage(next, filteredLogs.length)
    if (target === currentPage) return
    setPage(target)
    setExpandedId(null)
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    feedTopRef.current?.scrollIntoView({ behavior, block: 'start' })
  }

  const buildExportPayload = () => ({
    exportedAt: new Date().toISOString(),
    platform: typeof navigator !== 'undefined' ? navigator.userAgent : 'Unknown',
    totalErrors: currentLogs.length,
    logs: currentLogs,
  })

  const handleCopyAll = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(buildExportPayload(), null, 2))
      feedback.success('Diagnostic logs copied to clipboard')
    } catch {
      feedback.error('Could not copy logs to clipboard')
    }
  }

  const handleCopyEntry = async (entry: ErrorRegistryEntry) => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(entry, null, 2))
      setCopiedId(entry.id)
      feedback.success(`Copied entry ${entry.id}`)
      setTimeout(() => setCopiedId(null), 2000)
    } catch {
      feedback.error('Could not copy log entry')
    }
  }

  const handleDownload = () => {
    try {
      const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(buildExportPayload(), null, 2))
      const downloadAnchor = document.createElement('a')
      const dateStr = new Date().toISOString().slice(0, 10)
      downloadAnchor.setAttribute('href', dataStr)
      downloadAnchor.setAttribute('download', `bouxre-diagnostic-logs-${dateStr}.json`)
      document.body.appendChild(downloadAnchor)
      downloadAnchor.click()
      downloadAnchor.remove()
      feedback.success('Log file downloaded')
    } catch {
      feedback.error('Failed to download log file')
    }
  }

  const buildDiagnosticSummary = () => {
    const recent = currentLogs.slice(0, 5)
    let summary = `BOUXRE Diagnostic Report (${new Date().toLocaleString()})\n`
    summary += `Total logged events: ${currentLogs.length}\n`
    summary += `Platform: ${typeof navigator !== 'undefined' ? navigator.userAgent : 'N/A'}\n\n`
    summary += 'Recent Events:\n'
    recent.forEach((item, idx) => {
      summary += `${idx + 1}. [${item.id}] ${item.title}\n`
      summary += `   Route: ${item.route}\n`
      summary += `   Time: ${new Date(item.timestamp).toISOString()}\n`
      if (item.diagnostic) {
        summary += `   Diagnostic: ${item.diagnostic.slice(0, 250)}...\n`
      }
      summary += '\n'
    })
    return summary
  }

  const handleEmailSupport = () => {
    const subject = encodeURIComponent(`BOUXRE Diagnostic Report [${new Date().toISOString().slice(0, 10)}]`)
    const body = encodeURIComponent(buildDiagnosticSummary())
    window.location.href = `mailto:${DEVELOPER_EMAIL}?subject=${subject}&body=${body}`
  }

  const handleWhatsAppSupport = () => {
    const text = encodeURIComponent(
      `Hello BOUXRE Support, here is my diagnostic report:\n\n${buildDiagnosticSummary()}`,
    )
    window.open(`${DEVELOPER_WHATSAPP}?text=${text}`, '_blank')
  }

  const handleCSVExport = () => {
    if (currentLogs.length === 0) {
      feedback.error('Nothing to export - no logs recorded')
      return
    }
    try {
      const headers = ['ID', 'Title', 'Route', 'Timestamp', 'Diagnostic']
      const rows = currentLogs.map((entry) => [
        entry.id,
        entry.title,
        entry.route,
        new Date(entry.timestamp).toISOString(),
        entry.diagnostic ? entry.diagnostic.slice(0, 200) : '',
      ])
      const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
      // BOM so Excel opens the UTF-8 file without mangling accents.
      const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.setAttribute('href', url)
      anchor.setAttribute('download', 'bouxre-diagnostic-logs-' + new Date().toISOString().slice(0, 10) + '.csv')
      document.body.appendChild(anchor)
      anchor.click()
      document.body.removeChild(anchor)
      URL.revokeObjectURL(url)
      feedback.success('Exported ' + currentLogs.length + ' logs as CSV')
    } catch {
      feedback.error('Failed to export logs as CSV')
    }
  }

  const handleShareLogs = async () => {
    if (currentLogs.length === 0) {
      feedback.error('Nothing to share - no logs recorded')
      return
    }
    const json = JSON.stringify(buildExportPayload(), null, 2)
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'BOUXRE Diagnostic Logs',
          text: json,
        })
      } else {
        await navigator.clipboard.writeText(json)
        feedback.success('Logs copied to clipboard for sharing')
      }
    } catch (error) {
      // The user dismissing the native share sheet is not a failure.
      if (error instanceof DOMException && error.name === 'AbortError') return
      feedback.error('Failed to share logs')
    }
  }

  const archiveEntries = (ids: string[]) => {
    const moved = errorRegistry.archive(ids)
    if (moved > 0) {
      feedback.success(
        'Archived ' + moved + ' log' + (moved === 1 ? '' : 's'),
        {
          duration: UNDO_TOAST_DURATION,
          action: {
            label: 'Undo',
            onClick: () => {
              restoreEntries(ids)
            },
          },
          icon: <ArchiveRestore className='size-3.5' />,
        }
      )
    }
  }

  const restoreEntries = (ids: string[]) => {
    const restored = errorRegistry.restore(ids)
    if (restored > 0) {
      feedback.success(
        'Restored ' + restored + ' log' + (restored === 1 ? '' : 's') + ' to the active list',
        {
          duration: UNDO_TOAST_DURATION,
          action: {
            label: 'Undo',
            onClick: () => {
              archiveEntries(ids)
            },
          },
          icon: <Archive className='size-3.5' />,
        }
      )
    }
  }

  const deleteArchivedEntries = () => {
    const count = archivedLogs.length
    if (count === 0) return
    const confirmed = window.confirm(
      'Permanently delete ' + count + ' archived log' + (count === 1 ? '' : 's') + '? This cannot be undone.'
    )
    if (!confirmed) return
    const removed = errorRegistry.deleteArchived()
    feedback.success('Permanently deleted ' + removed + ' log' + (removed === 1 ? '' : 's'))
  }

  return (
    <div className="space-y-6">
      {/* Header & Metric Strip */}
      <div className="flex flex-col gap-4 rounded-xl border border-bd-border bg-bd-surface p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Terminal className="size-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-bd-text">System Diagnostic Logs</h2>
            <p className="text-xs text-bd-text-muted">
              {view === 'active'
                ? logs.length === 0
                  ? 'No errors recorded. Your system is running smoothly.'
                  : `${logs.length} error event${logs.length === 1 ? '' : 's'} recorded in this browser session.`
                : archivedLogs.length === 0
                  ? 'No archived logs.'
                  : `${archivedLogs.length} archived log${archivedLogs.length === 1 ? '' : 's'} kept in this browser.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCopyAll}
            disabled={currentLogs.length === 0}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-bd-border bg-bd-surface px-3 py-1.5 text-xs font-semibold text-bd-text shadow-sm transition hover:bg-muted active:scale-95 disabled:pointer-events-none disabled:opacity-40"
          >
            <Copy className="size-3.5" />
            Copy All
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={currentLogs.length === 0}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-bd-border bg-bd-surface px-3 py-1.5 text-xs font-semibold text-bd-text shadow-sm transition hover:bg-muted active:scale-95 disabled:pointer-events-none disabled:opacity-40"
          >
            <Download className="size-3.5" />
            Download
          </button>
          {view === 'active' ? (
            <button
              type="button"
              onClick={() => archiveEntries(logs.map((entry) => entry.id))}
              disabled={logs.length === 0}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-bd-border bg-bd-surface px-3 py-1.5 text-xs font-semibold text-bd-text shadow-sm transition hover:bg-muted active:scale-95 disabled:pointer-events-none disabled:opacity-40"
            >
              <Archive className="size-3.5" />
              Archive All
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => restoreEntries(archivedLogs.map((entry) => entry.id))}
                disabled={archivedLogs.length === 0}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-bd-border bg-bd-surface px-3 py-1.5 text-xs font-semibold text-bd-text shadow-sm transition hover:bg-muted active:scale-95 disabled:pointer-events-none disabled:opacity-40"
              >
                <ArchiveRestore className="size-3.5" />
                Restore All
              </button>
              <button
                type="button"
                onClick={deleteArchivedEntries}
                disabled={archivedLogs.length === 0}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-1.5 text-xs font-semibold text-destructive transition hover:bg-destructive/20 active:scale-95 disabled:pointer-events-none disabled:opacity-40"
              >
                <Trash2 className="size-3.5" />
                Delete All
              </button>
            </>
          )}
        </div>
      </div>

      {/* Developer Export Quick Actions */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <button
          type="button"
          onClick={handleEmailSupport}
          disabled={currentLogs.length === 0}
          className="flex items-center justify-between gap-3 rounded-xl border border-bd-border bg-bd-surface p-4 text-left transition hover:border-primary/50 hover:bg-muted/40 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-40"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-bd-status-info-bg text-bd-status-info-text">
              <Mail className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-bd-text">Email Support Report</div>
              <div className="truncate text-[11px] text-bd-text-muted">{DEVELOPER_EMAIL}</div>
            </div>
          </div>
          <span className="shrink-0 text-xs font-semibold text-primary">Send &rarr;</span>
        </button>

        <button
          type="button"
          onClick={handleWhatsAppSupport}
          disabled={currentLogs.length === 0}
          className="flex items-center justify-between gap-3 rounded-xl border border-bd-border bg-bd-surface p-4 text-left transition hover:border-emerald-500/50 hover:bg-muted/40 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-40"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-bd-status-success-bg text-bd-status-success-text">
              <MessageCircle className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-bd-text">WhatsApp Developer Support</div>
              <div className="truncate text-[11px] text-bd-text-muted">+234 815 024 0192</div>
            </div>
          </div>
          <span className="shrink-0 text-xs font-semibold text-bd-status-success-text">Chat &rarr;</span>
        </button>

        <button
          type="button"
          onClick={handleCSVExport}
          disabled={currentLogs.length === 0}
          className="flex items-center justify-between gap-3 rounded-xl border border-bd-border bg-bd-surface p-4 text-left transition hover:border-primary/50 hover:bg-muted/40 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-40"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
              <FileSpreadsheet className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-bd-text">Export as CSV</div>
              <div className="truncate text-[11px] text-bd-text-muted">Spreadsheet-ready</div>
            </div>
          </div>
          <span className="shrink-0 text-xs font-semibold text-primary">Export &rarr;</span>
        </button>

        <button
          type="button"
          onClick={handleShareLogs}
          disabled={currentLogs.length === 0}
          className="flex items-center justify-between gap-3 rounded-xl border border-bd-border bg-bd-surface p-4 text-left transition hover:border-primary/50 hover:bg-muted/40 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-40"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-bd-status-warning-bg text-bd-status-warning-text">
              <Share className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-bd-text">Share Logs</div>
              <div className="truncate text-[11px] text-bd-text-muted">Share sheet or clipboard</div>
            </div>
          </div>
          <span className="shrink-0 text-xs font-semibold text-primary">Share &rarr;</span>
        </button>
      </div>

      {/* View Toggle */}
      <div
        role="group"
        aria-label="Log view"
        className="inline-flex w-full rounded-lg border border-bd-border bg-muted/40 p-1 sm:w-auto"
      >
        {(['active', 'archived'] as const).map((option) => {
          const selected = view === option
          const count = option === 'active' ? logs.length : archivedLogs.length
          return (
            <button
              key={option}
              type="button"
              aria-pressed={selected}
              onClick={() => {
                setView(option)
                setExpandedId(null)
              }}
              className={`inline-flex min-h-[44px] flex-1 items-center justify-center rounded-md px-3 py-1.5 text-xs font-semibold capitalize transition sm:flex-none ${
                selected
                  ? 'bg-bd-surface text-bd-text shadow-sm'
                  : 'text-bd-text-muted hover:text-bd-text'
              }`}
            >
              {option} ({count})
            </button>
          )
        })}
      </div>

      {/* Search Bar */}
      {currentLogs.length > 0 && (
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-bd-text-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search logs by error title, diagnostic message, or route..."
            className="w-full rounded-xl border border-bd-border bg-bd-surface py-2.5 pl-10 pr-4 text-xs text-bd-text placeholder:text-bd-text-muted/60 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
      )}

      {/* Log Feed */}
      {filteredLogs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-bd-border p-8 text-center">
          <CheckCircle2 className="mx-auto size-8 text-emerald-500/70" />
          <p className="mt-2 text-xs font-semibold text-bd-text">
            {currentLogs.length === 0
              ? view === 'active'
                ? 'No diagnostic issues logged'
                : 'No archived logs'
              : 'No logs match your search'}
          </p>
          <p className="mt-1 text-[11px] text-bd-text-muted">
            {currentLogs.length === 0
              ? view === 'active'
                ? 'When validation errors or network failures happen, detailed traces will appear here.'
                : 'Archived logs stay here until you restore or permanently delete them.'
              : 'Try clearing your search query to see all logged records.'}
          </p>
        </div>
      ) : (
        <>
          <div ref={feedTopRef} className="scroll-mt-4 space-y-3">
            {pageLogs.map((entry, index) => (
              <SystemLogCard
                key={entry.id}
                entry={entry}
                view={view}
                isExpanded={expandedId === entry.id}
                isCopied={copiedId === entry.id}
                deferred={index >= 4}
                onCopy={() => handleCopyEntry(entry)}
                onArchiveToggle={() =>
                  view === 'active' ? archiveEntries([entry.id]) : restoreEntries([entry.id])
                }
                onToggleDetails={() => setExpandedId(expandedId === entry.id ? null : entry.id)}
              />
            ))}
          </div>

          {pageCount > 1 && (
            <SystemLogPager
              page={currentPage}
              pageCount={pageCount}
              totalItems={filteredLogs.length}
              view={view}
              onPageChange={goToPage}
            />
          )}
        </>
      )}
    </div>
  )
}
