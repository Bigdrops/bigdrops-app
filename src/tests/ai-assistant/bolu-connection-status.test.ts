import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  configureSendQueueScope,
  countPendingSends,
  deriveConnectionStatus,
  enqueueSend,
  getSendQueueSnapshot,
  markSendFailed,
} from '@/lib/ai-assistant/bolu-send-queue'

describe('Bolu connection status', () => {
  it('reports offline whenever the browser is offline, pending or not', () => {
    assert.equal(deriveConnectionStatus(false, 0), 'offline')
    assert.equal(deriveConnectionStatus(false, 4), 'offline')
  })

  it('reports reconnecting after a reconnect while saved messages are pending', () => {
    assert.equal(deriveConnectionStatus(true, 1), 'reconnecting')
  })

  it('reports online only when the connection is up and nothing is pending', () => {
    assert.equal(deriveConnectionStatus(true, 0), 'online')
  })

  it('does not count failed messages as pending: they need a manual retry', () => {
    configureSendQueueScope('connection-status-count')
    const failed = enqueueSend({ text: 'First', conversationId: null })
    enqueueSend({ text: 'Second', conversationId: null })
    markSendFailed(failed.id, 'Network error')

    assert.equal(countPendingSends(getSendQueueSnapshot()), 1)
    assert.equal(deriveConnectionStatus(true, countPendingSends(getSendQueueSnapshot())), 'reconnecting')
  })
})
