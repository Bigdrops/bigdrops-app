/**
 * Fresh session token and bounded 401 retry for Bolu client calls.
 *
 * Mocks the Supabase session store and fetch. Covers the shared single-flight
 * refresh, the skip-retry case when refresh fails, and the absence of a
 * network auto-retry (backend turnId dedup is best-effort, per instance).
 */

import { describe, expect, it, mock, beforeEach, afterAll } from 'bun:test'

let sessionTokens: (string | null)[] = []
let lastToken: string | null = null
let refreshCalls = 0
let refreshResult: { token: string | null; error?: boolean } = { token: 'refreshed' }
let refreshGate: Promise<void> | null = null
let fetchCalls: Array<{ url: string; init: RequestInit }> = []
let fetchImpl: (url: string, init: RequestInit) => Promise<Response> = async () => sseResponse('ok')
let warnLines: string[] = []

function nextSession() {
  const token = sessionTokens.length ? sessionTokens.shift()! : lastToken
  lastToken = token
  return { data: { session: token ? { access_token: token } : null } }
}

mock.module('@/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => nextSession(),
      refreshSession: async () => {
        if (refreshGate) await refreshGate
        refreshCalls += 1
        if (refreshResult.error) {
          return { data: { session: null }, error: new Error('refresh failed') }
        }
        return { data: { session: { access_token: refreshResult.token } }, error: null }
      },
    },
  },
}))

function sseResponse(text: string): Response {
  const payload =
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n` +
    `data: ${JSON.stringify({ bolu_completion: { status: 'complete', reason: 'finish_signal', finishReason: 'stop', protocol: 'openai' } })}\n\n` +
    'data: [DONE]\n\n'
  return new Response(payload, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function authHeader(init: RequestInit): string {
  return (init.headers as Record<string, string>).Authorization
}

function requestBody(init: RequestInit): any {
  return JSON.parse(String(init.body))
}

const originalFetch = globalThis.fetch
const originalWarn = console.warn

beforeEach(() => {
  sessionTokens = []
  lastToken = null
  refreshCalls = 0
  refreshResult = { token: 'refreshed' }
  refreshGate = null
  fetchCalls = []
  fetchImpl = async () => sseResponse('ok')
  warnLines = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls.push({ url: String(input), init: init ?? {} })
    return fetchImpl(String(input), init ?? {})
  }) as typeof fetch
  console.warn = ((...args: unknown[]) => {
    warnLines.push(args.map(String).join(' '))
  }) as typeof console.warn
})

afterAll(() => {
  globalThis.fetch = originalFetch
  console.warn = originalWarn
})

async function loadTransport() {
  return import('../../lib/ai-assistant/bolu-transport')
}

describe('Bolu fresh token and bounded 401 retry', () => {
  it('401 triggers one refresh and one retry with the same turn id, then returns the reply', async () => {
    sessionTokens = ['tok-a']
    refreshResult = { token: 'tok-b' }
    let attempts = 0
    fetchImpl = async () => {
      attempts += 1
      return attempts === 1 ? jsonResponse({ error: 'expired' }, 401) : sseResponse('Fresh reply')
    }

    const { sendBoluProviderRequest } = await loadTransport()
    const result = await sendBoluProviderRequest({
      messages: [{ role: 'user', content: 'Prepare a quotation' }] as any,
      conversationId: 'conv-turn-401',
    })

    expect(result.text).toBe('Fresh reply')
    expect(refreshCalls).toBe(1)
    expect(fetchCalls).toHaveLength(2)
    expect(requestBody(fetchCalls[0].init)).toEqual(requestBody(fetchCalls[1].init))
    expect(typeof requestBody(fetchCalls[0].init).turnId).toBe('string')
    expect(requestBody(fetchCalls[1].init).turnId).toBe(requestBody(fetchCalls[0].init).turnId)
    expect(requestBody(fetchCalls[1].init).conversationId).toBe('conv-turn-401')
    expect(authHeader(fetchCalls[0].init)).toBe('Bearer tok-a')
    expect(authHeader(fetchCalls[1].init)).toBe('Bearer tok-b')
    expect(warnLines.some((line) => line.includes('reason=401') && line.includes('result=succeeded'))).toBe(true)
  })

  it('concurrent 401 responses share a single refreshSession() call', async () => {
    sessionTokens = ['tok-a', 'tok-b']
    refreshResult = { token: 'fresh' }
    let releaseRefresh: () => void = () => {}
    refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })
    let attempts = 0
    fetchImpl = async () => {
      attempts += 1
      return attempts <= 2 ? jsonResponse({ error: 'expired' }, 401) : sseResponse('ok')
    }

    const { sendBoluProviderRequest } = await loadTransport()
    const paramsA = {
      messages: [{ role: 'user', content: 'Turn A' }] as any,
      conversationId: 'conv-concurrent-a',
    }
    const paramsB = {
      messages: [{ role: 'user', content: 'Turn B' }] as any,
      conversationId: 'conv-concurrent-b',
    }
    const pendingA = sendBoluProviderRequest(paramsA)
    const pendingB = sendBoluProviderRequest(paramsB)

    await new Promise((resolve) => setTimeout(resolve, 0))
    releaseRefresh()
    await Promise.all([pendingA, pendingB])

    expect(refreshCalls).toBe(1)
    expect(fetchCalls).toHaveLength(4)
    const retried = fetchCalls.slice(2)
    expect(retried.map((call) => authHeader(call.init))).toEqual(['Bearer fresh', 'Bearer fresh'])
    expect(requestBody(retried[0].init)).toEqual(requestBody(fetchCalls[0].init))
    expect(requestBody(retried[1].init)).toEqual(requestBody(fetchCalls[1].init))
  })

  it('skips the 401 retry when refreshSession() fails', async () => {
    sessionTokens = ['tok-a']
    refreshResult = { token: null, error: true }
    fetchImpl = async () => jsonResponse({ error: 'expired' }, 401)

    const { sendBoluProviderRequest } = await loadTransport()
    const call = sendBoluProviderRequest({
      messages: [{ role: 'user', content: 'Prepare a quotation' }] as any,
      conversationId: 'conv-refresh-fail',
    })

    await expect(call).rejects.toThrow('expired')
    expect(refreshCalls).toBe(1)
    expect(fetchCalls).toHaveLength(1)
    expect(warnLines.some((line) => line.includes('reason=401'))).toBe(false)
  })

  it('does not auto-retry a network drop, so a document mutation cannot be replayed', async () => {
    sessionTokens = ['tok-a']
    fetchImpl = async () => {
      throw new TypeError('Failed to fetch')
    }

    const { sendBoluProviderRequest } = await loadTransport()
    const call = sendBoluProviderRequest({
      messages: [{ role: 'user', content: 'Create an invoice' }] as any,
      conversationId: 'conv-network',
    })

    await expect(call).rejects.toThrow('Failed to fetch')
    expect(fetchCalls).toHaveLength(1)
    expect(refreshCalls).toBe(0)
    const body = requestBody(fetchCalls[0].init)
    expect(body.messages.filter((m: any) => m.role === 'user')).toHaveLength(1)
    expect(body.messages.filter((m: any) => m.content === 'Create an invoice')).toHaveLength(1)
    expect(warnLines).toHaveLength(0)
  })

  it('reads a fresh token on each call instead of an earlier cached value', async () => {
    sessionTokens = ['tok-1', 'tok-2']
    const { sendBoluProviderRequest } = await loadTransport()
    const params = {
      messages: [{ role: 'user', content: 'Hello' }] as any,
      conversationId: 'conv-call-time',
    }

    await sendBoluProviderRequest(params)
    await sendBoluProviderRequest(params)

    expect(fetchCalls).toHaveLength(2)
    expect(fetchCalls.map((call) => authHeader(call.init))).toEqual(['Bearer tok-1', 'Bearer tok-2'])
    expect(requestBody(fetchCalls[0].init).turnId).not.toBe(requestBody(fetchCalls[1].init).turnId)
  })

  it('provider-config retries once on 401 with a refreshed shared token', async () => {
    sessionTokens = ['cfg-a']
    refreshResult = { token: 'cfg-b' }
    let attempts = 0
    fetchImpl = async () => {
      attempts += 1
      if (attempts === 1) return jsonResponse({ error: 'expired' }, 401)
      return jsonResponse({
        connections: [],
        routing: { primaryConnectionId: null, fallbackEnabled: false, fallbackConnectionIds: [] },
        schemaReady: true,
        runtime: { source: 'unconfigured', primaryConnectionId: null, provider: null, model: null },
        inApp: { configured: false },
        activeSource: 'none',
        envFallback: { configured: false },
      }, 200)
    }

    const { boluProviderApi } = await import('../../pages/settings/bolu-provider/api')
    const status = await boluProviderApi.getStatus()

    expect(status.connections).toEqual([])
    expect(fetchCalls).toHaveLength(2)
    expect(refreshCalls).toBe(1)
    expect(authHeader(fetchCalls[0].init)).toBe('Bearer cfg-a')
    expect(authHeader(fetchCalls[1].init)).toBe('Bearer cfg-b')
    expect(warnLines.some((line) => line.includes('provider-config retry reason=401'))).toBe(true)
  })
})
