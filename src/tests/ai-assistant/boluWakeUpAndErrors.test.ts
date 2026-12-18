import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'bun:test'

import { classifyAppError } from '@/lib/errors/classifyAppError'
import { loadWithWakeUp } from '@/pages/settings/bolu-provider/loadWithWakeUp'
import { resolveRoutingPolicy } from '@/lib/ai-assistant/routing/bolu-policy-router'

const fast = { delaysMs: [0, 0, 0, 0, 0], timeoutMs: 100, online: true }

describe('classifyAppError', () => {
  it('maps every category without blaming SQL for transport failures', () => {
    const cases: Array<[unknown, string]> = [
      [{ name: 'TypeError', message: 'Failed to fetch' }, 'offline'],
      [{ code: 'ENOTFOUND', message: 'getaddrinfo failed' }, 'offline'],
      [{ name: 'TimeoutError', message: 'The operation timed out' }, 'timeout'],
      [{ status: 504 }, 'timeout'],
      [{ code: 'PGRST003' }, 'timeout'],
      [{ status: 502 }, 'server_restarting'],
      [{ status: 503 }, 'server_restarting'],
      [{ code: 'PGRST000' }, 'server_restarting'],
      [{ code: 'PGRST001' }, 'server_restarting'],
      [{ code: 'PGRST002' }, 'server_restarting'],
      [{ code: '57P03' }, 'server_restarting'],
      [{ status: 429 }, 'rate_limited'],
      [{ code: '53300' }, 'rate_limited'],
      [{ status: 401 }, 'auth_expired'],
      [{ code: 'PGRST302' }, 'auth_expired'],
      [{ code: 'PGRST303' }, 'auth_expired'],
      [{ code: '25006' }, 'storage_limit'],
      [{ code: '53100' }, 'storage_limit'],
      [{ code: '23505', message: 'duplicate key value violates unique constraint' }, 'sql_error'],
      [{ message: 'relation public.foo does not exist' }, 'sql_error'],
      [{ name: 'AbortError', message: 'Cancelled.' }, 'cancelled'],
      [{ message: 'something odd happened' }, 'unknown'],
    ]
    for (const [input, expected] of cases) {
      expect(classifyAppError(input).code, JSON.stringify(input)).toBe(expected)
    }
    expect(classifyAppError({ message: 'Failed to fetch' }).message).not.toContain('SQL')
    expect(classifyAppError({ message: 'surprise' }).message).not.toContain('SQL')
  })
})

describe('loadWithWakeUp', () => {
  it('succeeds on attempt 4 and stays silent through 3 transient failures', async () => {
    const statuses = [503, 502, 504, 200]
    const requests: number[] = []
    const progress: number[] = []
    let requestCount = 0
    const result = await loadWithWakeUp(async () => {
      requestCount += 1
      requests.push(requestCount)
      const status = statuses[requestCount - 1]
      if (status !== 200) throw { status, message: 'waking' }
      return 'ready'
    }, {
      ...fast,
      onAttempt: (attempt) => progress.push(attempt),
    })
    expect(result).toBe('ready')
    expect(requests).toEqual([1, 2, 3, 4])
    expect(progress).toEqual([2, 3, 4])
  })

  it('fails after 6 transient attempts with an honest classification', async () => {
    let attempts = 0
    await expect(loadWithWakeUp(async () => {
      attempts += 1
      throw { status: 503, message: 'waking' }
    }, fast)).rejects.toMatchObject({ code: 'server_restarting' })
    expect(attempts).toBe(6)
  })

  it('fails fast on offline, auth and validation errors', async () => {
    for (const [input, expected, online] of [
      [{ message: 'Failed to fetch' }, 'offline', false],
      [{ status: 401 }, 'auth_expired', true],
      [{ status: 403 }, 'auth_expired', true],
      [{ status: 400 }, 'unknown', true],
    ] as const) {
      let attempts = 0
      await expect(loadWithWakeUp(async () => {
        attempts += 1
        throw input
      }, { ...fast, online })).rejects.toMatchObject({ code: expected })
      // Offline fails before any request is sent; auth/validation fail on the first.
      expect(attempts).toBe(expected === 'offline' ? 0 : 1)
    }
  })

  it('cancels cleanly and does not fire remaining attempts', async () => {
    const controller = new AbortController()
    let attempts = 0
    const pending = loadWithWakeUp(async () => {
      attempts += 1
      if (attempts === 1) throw { status: 503, message: 'waking' }
      controller.abort()
      return 'unreachable'
    }, { ...fast, signal: controller.signal, delaysMs: [10, 10, 10, 10, 10] })
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' })
    expect(attempts).toBeLessThanOrEqual(2)
  })
})

describe('Auto pool cap', () => {
  it('resolves 6 attempts and the chat route caps Auto at 6', () => {
    expect(resolveRoutingPolicy({ userId: 'u-1' }).maxAttempts).toBe(6)
    const chat = readFileSync(resolve('api/bolu-chat.ts'), 'utf8')
    expect(chat).toContain('Math.min(policyDecision.maxAttempts || 6, 6)')
    expect(chat).toContain('AUTO_FAILOVER_TOTAL_TIMEOUT_MS')
    expect(chat).not.toContain('Math.min(policyDecision.maxAttempts || 4, 4)')
    expect(chat).toContain('guardPhantomDraftStream')
  })
})
