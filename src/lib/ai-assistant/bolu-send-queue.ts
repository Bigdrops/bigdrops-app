/**
 * bolu-send-queue.ts
 *
 * Durable, framework-free queue for Bolu messages that were composed while
 * offline or whose send failed. An item keeps its text until a send is
 * confirmed accepted, so a failure never loses the user's message.
 *
 * The store is scoped per business entity: switching accounts loads that
 * scope's queue instead of exposing another account's drafts.
 */

export type QueuedSendStatus = 'queued' | 'sending' | 'failed'

export interface QueuedSend {
  id: string
  text: string
  conversationId: string | null
  status: QueuedSendStatus
  error: string | null
  createdAt: number
}

type Listener = () => void

const STORAGE_PREFIX = 'bolu-send-queue:v1'

const listeners = new Set<Listener>()
let items: QueuedSend[] = []
let storageKey: string | null = null
let idCounter = 0

function emit(): void {
  for (const listener of [...listeners]) listener()
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function isQueuedSend(value: unknown): value is QueuedSend {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    typeof item.id === 'string' &&
    typeof item.text === 'string' &&
    (item.conversationId === null || typeof item.conversationId === 'string') &&
    (item.status === 'queued' || item.status === 'sending' || item.status === 'failed') &&
    (item.error === null || typeof item.error === 'string') &&
    typeof item.createdAt === 'number'
  )
}

function readStored(key: string): QueuedSend[] {
  const store = storage()
  if (!store) return []
  try {
    const raw = store.getItem(key)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    // A reload interrupts an in-flight send: treat it as queued again.
    return parsed
      .filter(isQueuedSend)
      .map((item) => (item.status === 'sending' ? { ...item, status: 'queued' } : item))
  } catch {
    return []
  }
}

function persist(): void {
  if (!storageKey) return
  const store = storage()
  if (!store) return
  try {
    store.setItem(storageKey, JSON.stringify(items))
  } catch {
    // Quota or private mode: the in-memory copy stays usable.
  }
}

function update(next: QueuedSend[]): void {
  items = next
  persist()
  emit()
}

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  idCounter += 1
  return `queued-${Date.now()}-${idCounter}`
}

/**
 * Switches the queue to a scope (normally the active business entity) and
 * loads its persisted items. The previous scope is saved first.
 */
export function configureSendQueueScope(scope: string): void {
  const nextKey = `${STORAGE_PREFIX}:${scope}`
  if (nextKey === storageKey) return
  persist()
  storageKey = nextKey
  items = readStored(nextKey)
  emit()
}

export function subscribeSendQueue(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Stable snapshot for useSyncExternalStore: the array changes only on mutation. */
export function getSendQueueSnapshot(): QueuedSend[] {
  return items
}

export function enqueueSend(input: { text: string; conversationId: string | null }): QueuedSend {
  const item: QueuedSend = {
    id: createId(),
    text: input.text,
    conversationId: input.conversationId,
    status: 'queued',
    error: null,
    createdAt: Date.now(),
  }
  update([...items, item])
  return item
}

function patch(id: string, changes: Partial<Pick<QueuedSend, 'status' | 'error'>>): void {
  let changed = false
  const next = items.map((item) => {
    if (item.id !== id) return item
    changed = true
    return { ...item, ...changes }
  })
  if (changed) update(next)
}

export function markSendSending(id: string): void {
  patch(id, { status: 'sending', error: null })
}

export function markSendFailed(id: string, error: string): void {
  patch(id, { status: 'failed', error })
}

export function retrySend(id: string): void {
  patch(id, { status: 'queued', error: null })
}

export function removeSend(id: string): void {
  if (!items.some((item) => item.id === id)) return
  update(items.filter((item) => item.id !== id))
}

/** Unknown environments (tests, SSR, older WebViews) are treated as online. */
export function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

/** Items still waiting to be accepted; failed ones need a manual retry first. */
export function countPendingSends(list: readonly QueuedSend[]): number {
  return list.filter((item) => item.status !== 'failed').length
}

export type BoluConnectionStatus = 'online' | 'offline' | 'reconnecting'

/**
 * `navigator.onLine` only reports a network interface, not a reachable server.
 * After a reconnect the honest state is "reconnecting" until every saved
 * message has actually left the queue.
 */
export function deriveConnectionStatus(
  isOnline: boolean,
  pendingCount: number,
): BoluConnectionStatus {
  if (!isOnline) return 'offline'
  return pendingCount > 0 ? 'reconnecting' : 'online'
}

export function subscribeOnlineStatus(listener: Listener): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}
