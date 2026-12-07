/**
 * Fixed log entries for the System Logs surface. The real registry reads
 * localStorage and is a moving target; this mock keeps screenshots stable.
 */
export interface ErrorRegistryEntry {
  id: string
  timestamp: number
  route: string
  title: string
  diagnostic: string
}

const ACTIVE_ENTRIES: ErrorRegistryEntry[] = [
  {
    id: 'ERR-7F2A91',
    timestamp: Date.UTC(2026, 10, 20, 9, 12, 45),
    route: '/invoices',
    title: 'Invoice save failed: network timeout',
    diagnostic:
      'TypeError: Failed to fetch\n  at saveInvoice (src/lib/invoiceService.ts:214:11)\n  at async handleSubmit (src/pages/InvoiceForm.tsx:88:5)',
  },
  {
    id: 'ERR-3C81D0',
    timestamp: Date.UTC(2026, 10, 20, 8, 47, 2),
    route: '/settings?section=bolu-provider',
    title: 'Provider connection test returned 401',
    diagnostic:
      'Error: Unauthorized - the provider rejected the API key.\n  at testConnection (src/pages/settings/bolu-provider/api.ts:120:9)',
  },
  {
    id: 'ERR-9B44E6',
    timestamp: Date.UTC(2026, 10, 19, 17, 3, 18),
    route: '/quotations/Q-1042',
    title: 'PDF render engine could not resolve a font',
    diagnostic:
      'Error: Font "Inter" is not embedded.\n  at renderPdf (src/components/pdf/core/renderer.ts:73:13)',
  },
]

const ARCHIVED_ENTRIES: ErrorRegistryEntry[] = [
  {
    id: 'ERR-1A20C4',
    timestamp: Date.UTC(2026, 10, 18, 11, 21, 9),
    route: '/dashboard',
    title: 'Dashboard metric query timed out',
    diagnostic: 'Error: statement timeout\n  at fetchDashboardMetrics (src/lib/dashboard.ts:58:7)',
  },
]

export const errorRegistry = {
  subscribe: (listener: (entries: ErrorRegistryEntry[]) => void) => {
    listener(ACTIVE_ENTRIES)
    return () => {}
  },
  subscribeArchive: (listener: (entries: ErrorRegistryEntry[]) => void) => {
    listener(ARCHIVED_ENTRIES)
    return () => {}
  },
  archive: (ids: string[]) => ids.length,
  restore: (ids: string[]) => ids.length,
  deleteArchived: () => ARCHIVED_ENTRIES.length,
}
