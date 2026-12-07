import { deriveSeverity, isErrorSeverity, type ErrorSeverity } from './errorSeverity'

export interface ErrorRegistryEntry {
  id: string
  timestamp: number
  route: string
  title: string
  diagnostic: string
  /** Optional so older callers and persisted entries stay valid; hydration fills it. */
  severity?: ErrorSeverity
}

const MAX_ENTRIES = 200
const MAX_ARCHIVED = 200
const STORAGE_KEY = 'bd-error-registry'
const ARCHIVE_KEY = 'bd-error-registry-archive'

let entries: ErrorRegistryEntry[] = []
let archived: ErrorRegistryEntry[] = []
let hydrated = false
let archiveHydrated = false
type ErrorListener = (entries: ErrorRegistryEntry[]) => void
const listeners = new Set<ErrorListener>()
const archiveListeners = new Set<ErrorListener>()

function readStored(key: string, limit: number): ErrorRegistryEntry[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.slice(0, limit).map((value: ErrorRegistryEntry) => {
      if (isErrorSeverity(value?.severity)) return value
      return {
        ...value,
        severity: deriveSeverity(value?.title ?? '', value?.diagnostic ?? ''),
      }
    })
  } catch {
    /* ignore corrupt data */
    return []
  }
}

function hydrate(): void {
  if (hydrated) return
  entries = readStored(STORAGE_KEY, MAX_ENTRIES)
  hydrated = true
}

function hydrateArchive(): void {
  if (archiveHydrated) return
  archived = readStored(ARCHIVE_KEY, MAX_ARCHIVED)
  archiveHydrated = true
}

function persist(): void {
  try {
    if (entries.length === 0) {
      localStorage.removeItem(STORAGE_KEY)
    } else {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
    }
  } catch {
    /* storage full — silently drop */
  }
}

function persistArchive(): void {
  try {
    if (archived.length === 0) {
      localStorage.removeItem(ARCHIVE_KEY)
    } else {
      localStorage.setItem(ARCHIVE_KEY, JSON.stringify(archived))
    }
  } catch {
    /* storage full — silently drop */
  }
}

function notifyListeners(): void {
  const current = [...entries]
  listeners.forEach((fn) => fn(current))
}

function notifyArchiveListeners(): void {
  const current = [...archived]
  archiveListeners.forEach((fn) => fn(current))
}

function generateId(): string {
  return `err_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function normalizeIds(ids: string | string[]): string[] {
  return Array.isArray(ids) ? ids : [ids]
}

function byNewest(a: ErrorRegistryEntry, b: ErrorRegistryEntry): number {
  return b.timestamp - a.timestamp
}

export const errorRegistry = {
  add(title: string, diagnostic: string): string {
    hydrate()
    const currentRoute = typeof window !== 'undefined' ? window.location.pathname : '/'
    const entry: ErrorRegistryEntry = {
      id: generateId(),
      timestamp: Date.now(),
      route: currentRoute,
      title,
      diagnostic,
      severity: deriveSeverity(title, diagnostic),
    }
    entries.unshift(entry)
    if (entries.length > MAX_ENTRIES) {
      entries = entries.slice(0, MAX_ENTRIES)
    }
    persist()
    notifyListeners()
    return entry.id
  },

  getAll(): ErrorRegistryEntry[] {
    hydrate()
    return [...entries]
  },

  getById(id: string): ErrorRegistryEntry | undefined {
    hydrate()
    return entries.find((e) => e.id === id)
  },

  /** Destructive wipe of the active ring buffer. Prefer `archive` from the UI. */
  clear(): void {
    entries = []
    persist()
    notifyListeners()
  },

  /** Move active entries into the recoverable archive instead of deleting them. */
  archive(ids: string | string[]): number {
    hydrate()
    hydrateArchive()
    const idsToMove = normalizeIds(ids)
    const moving = entries.filter((e) => idsToMove.includes(e.id))
    if (moving.length === 0) return 0
    entries = entries.filter((e) => !idsToMove.includes(e.id))
    archived = [...moving, ...archived.filter((e) => !idsToMove.includes(e.id))]
      .sort(byNewest)
      .slice(0, MAX_ARCHIVED)
    persist()
    persistArchive()
    notifyListeners()
    notifyArchiveListeners()
    return moving.length
  },

  /** Put archived entries back into the active ring buffer. */
  restore(ids: string | string[]): number {
    hydrate()
    hydrateArchive()
    const idsToRestore = normalizeIds(ids)
    const restoring = archived.filter((e) => idsToRestore.includes(e.id))
    if (restoring.length === 0) return 0
    archived = archived.filter((e) => !idsToRestore.includes(e.id))
    entries = [...restoring, ...entries.filter((e) => !idsToRestore.includes(e.id))]
      .sort(byNewest)
      .slice(0, MAX_ENTRIES)
    persist()
    persistArchive()
    notifyListeners()
    notifyArchiveListeners()
    return restoring.length
  },

  /** Permanently delete archived entries. Irreversible. */
  deleteArchived(ids?: string | string[]): number {
    hydrateArchive()
    if (!ids) {
      const count = archived.length
      archived = []
      persistArchive()
      notifyArchiveListeners()
      return count
    }
    const idsToDelete = normalizeIds(ids)
    const before = archived.length
    archived = archived.filter((e) => !idsToDelete.includes(e.id))
    const removed = before - archived.length
    if (removed > 0) {
      persistArchive()
      notifyArchiveListeners()
    }
    return removed
  },

  getArchived(): ErrorRegistryEntry[] {
    hydrateArchive()
    return [...archived]
  },

  subscribe(listener: ErrorListener): () => void {
    hydrate()
    listeners.add(listener)
    listener([...entries])
    return () => {
      listeners.delete(listener)
    }
  },

  subscribeArchive(listener: ErrorListener): () => void {
    hydrateArchive()
    archiveListeners.add(listener)
    listener([...archived])
    return () => {
      archiveListeners.delete(listener)
    }
  },
}
