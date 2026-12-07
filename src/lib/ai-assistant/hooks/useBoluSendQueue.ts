/**
 * useBoluSendQueue.ts
 *
 * React bindings for the Bolu offline send queue: live connection status plus
 * the queued/failed items the composer banner renders.
 */

import { useSyncExternalStore } from 'react'
import {
  countPendingSends,
  deriveConnectionStatus,
  getSendQueueSnapshot,
  isBrowserOnline,
  removeSend,
  retrySend,
  subscribeOnlineStatus,
  subscribeSendQueue,
  type BoluConnectionStatus,
  type QueuedSend,
} from '../bolu-send-queue'

export interface BoluSendQueueState {
  isOnline: boolean
  /** online, offline, or reconnecting while saved messages are still pending. */
  status: BoluConnectionStatus
  items: QueuedSend[]
  queuedCount: number
  failedCount: number
  retry: (id: string) => void
  dismiss: (id: string) => void
}

export function useBoluOnlineStatus(): boolean {
  return useSyncExternalStore(subscribeOnlineStatus, isBrowserOnline, () => true)
}

export function useBoluSendQueue(): BoluSendQueueState {
  const items = useSyncExternalStore(subscribeSendQueue, getSendQueueSnapshot, getSendQueueSnapshot)
  const isOnline = useBoluOnlineStatus()
  const queuedCount = countPendingSends(items)

  return {
    isOnline,
    status: deriveConnectionStatus(isOnline, queuedCount),
    items,
    queuedCount,
    failedCount: items.filter((item) => item.status === 'failed').length,
    retry: retrySend,
    dismiss: removeSend,
  }
}
