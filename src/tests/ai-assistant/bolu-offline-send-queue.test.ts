import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  configureSendQueueScope,
  enqueueSend,
  getSendQueueSnapshot,
  isBrowserOnline,
  markSendFailed,
  markSendSending,
  removeSend,
  retrySend,
  subscribeSendQueue,
} from '@/lib/ai-assistant/bolu-send-queue'

let scopeCounter = 0
function freshScope(): void {
  scopeCounter += 1
  configureSendQueueScope(`test-${scopeCounter}`)
}

describe('Bolu offline send queue', () => {
  it('keeps the message text when a send fails, and clears it only after success', () => {
    freshScope()
    const item = enqueueSend({ text: 'Create an invoice for Ada', conversationId: 'conv-1' })
    assert.equal(item.status, 'queued')
    assert.equal(item.text, 'Create an invoice for Ada')

    markSendSending(item.id)
    markSendFailed(item.id, 'Network error')
    const failed = getSendQueueSnapshot().find((entry) => entry.id === item.id)
    assert.ok(failed)
    assert.equal(failed?.status, 'failed')
    assert.equal(failed?.error, 'Network error')
    assert.equal(failed?.text, 'Create an invoice for Ada')

    retrySend(item.id)
    assert.equal(getSendQueueSnapshot()[0]?.status, 'queued')
    assert.equal(getSendQueueSnapshot()[0]?.error, null)

    removeSend(item.id)
    assert.deepEqual(getSendQueueSnapshot(), [])
  })

  it('returns a stable snapshot until the queue actually changes', () => {
    freshScope()
    const before = getSendQueueSnapshot()
    assert.equal(getSendQueueSnapshot(), before)

    const item = enqueueSend({ text: 'Hello', conversationId: null })
    const afterEnqueue = getSendQueueSnapshot()
    assert.notEqual(afterEnqueue, before)
    assert.equal(getSendQueueSnapshot(), afterEnqueue)

    // A no-op patch must not create a new snapshot.
    retrySend('missing-id')
    assert.equal(getSendQueueSnapshot(), afterEnqueue)

    markSendSending(item.id)
    assert.notEqual(getSendQueueSnapshot(), afterEnqueue)
  })

  it('notifies subscribers on change and stops after unsubscribe', () => {
    freshScope()
    let calls = 0
    const unsubscribe = subscribeSendQueue(() => {
      calls += 1
    })

    const item = enqueueSend({ text: 'Ping', conversationId: null })
    assert.equal(calls, 1)
    markSendFailed(item.id, 'Offline')
    assert.equal(calls, 2)

    unsubscribe()
    removeSend(item.id)
    assert.equal(calls, 2)
  })

  it('persists items per scope and re-queues an interrupted send after reload', () => {
    const store = new Map<string, string>()
    ;(globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
        removeItem: (key: string) => store.delete(key),
      },
    }

    try {
      configureSendQueueScope('persist-a')
      const item = enqueueSend({ text: 'Unsent draft', conversationId: 'conv-9' })
      markSendSending(item.id)

      configureSendQueueScope('persist-b')
      assert.deepEqual(getSendQueueSnapshot(), [])

      configureSendQueueScope('persist-a')
      const restored = getSendQueueSnapshot()
      assert.equal(restored.length, 1)
      assert.equal(restored[0]?.text, 'Unsent draft')
      assert.equal(restored[0]?.conversationId, 'conv-9')
      assert.equal(restored[0]?.status, 'queued', 'an interrupted send is retried, not dropped')
    } finally {
      delete (globalThis as { window?: unknown }).window
    }
  })

  it('treats unknown environments as online', () => {
    assert.equal(typeof isBrowserOnline(), 'boolean')
    assert.equal(isBrowserOnline(), true)
  })
})

describe('Bolu offline wiring', () => {
  const root = process.cwd()

  it('useBoluThread queues offline sends and flushes them on reconnect', () => {
    const source = readFileSync(
      join(root, 'src/lib/ai-assistant/hooks/useBoluThread.ts'),
      'utf8',
    )

    assert.ok(source.includes('configureSendQueueScope('), 'queue is scoped to the active entity')
    assert.ok(source.includes('enqueueSend('), 'offline sends are queued')
    assert.ok(source.includes('markSendFailed('), 'failed sends are kept for retry')
    assert.ok(source.includes('removeSend('), 'an item is removed only after acceptance')
    assert.ok(source.includes('!isOnline'), 'flush waits for the connection')
  })

  it('BoluOfflineBanner announces status and keeps accessible retry controls', () => {
    const source = readFileSync(
      join(root, 'src/components/ai-assistant/chat/BoluOfflineBanner.tsx'),
      'utf8',
    )

    assert.ok(source.includes('role="status"'))
    assert.ok(source.includes('aria-live="polite"'))
    assert.ok(source.includes('aria-atomic="true"'))
    assert.ok(source.includes('min-h-11'), 'retry and dismiss meet the 44px touch target')
    assert.ok(source.includes('min-w-11'))
    assert.ok(source.includes('motion-reduce:'), 'reduced motion is respected')
    assert.ok(source.includes('Retry sending:'), 'retry control is labelled')
    assert.ok(source.includes('Dismiss failed message:'), 'dismiss control is labelled')
  })
})
