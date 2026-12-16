/**
 * Defect 2 regression: incomplete or unverified streams must never be saved as
 * completed responses. Uses deterministic mock streams and a controlled small
 * wrapper idle timeout; no arbitrary real waiting periods.
 */

import { afterAll, beforeEach, expect, it as test, mock } from 'bun:test'

const originalFetch = globalThis.fetch
const originalWarn = console.warn

type CapturedInsert = Record<string, any>
const insertedRows: CapturedInsert[] = []

// Supabase mock: transport reads the session token; generation persists rows.
mock.module('@/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { access_token: 'test-token' } } }),
      refreshSession: async () => ({ data: { session: { access_token: 'test-token' } }, error: null }),
    },
    from: (table: string) => {
      if (table === 'bolu_messages') {
        return {
          insert: (row: Record<string, any>) => ({
            select: () => ({
              single: async () => {
                insertedRows.push(row)
                return {
                  data: {
                    id: `msg-${insertedRows.length}`,
                    conversation_id: row.conversation_id,
                    tenant_id: row.tenant_id,
                    sender_id: null,
                    role: row.role,
                    content: row.content,
                    status: row.status,
                    proposal_payload: row.proposal_payload ?? null,
                    records_payload: row.records_payload ?? null,
                    metadata: row.metadata ?? {},
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                  },
                  error: null,
                }
              },
            }),
          }),
          update: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
              error: null,
            }),
          }),
        }
      }
      if (table === 'bolu_conversations') {
        return { update: () => ({ eq: () => ({ error: null }) }) }
      }
      throw new Error(`unexpected table ${table}`)
    },
  },
}))

beforeEach(() => {
  insertedRows.length = 0
  console.warn = (() => {}) as typeof console.warn
})

afterAll(() => {
  globalThis.fetch = originalFetch
  console.warn = originalWarn
})

const encoder = new TextEncoder()

function streamFromChunks(chunks: string[], options: { failAfter?: unknown } = {}): ReadableStream<Uint8Array> {
  let index = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (options.failAfter && index >= (options.failAfter as number)) {
        controller.error(new Error('upstream read failed'))
        return
      }
      if (options.failAfter === undefined) {
        // normal streaming below
      }
      if (index >= chunks.length) {
        controller.close()
        return
      }
      controller.enqueue(encoder.encode(chunks[index++]))
    },
  })
}

function sseResponse(body: ReadableStream<Uint8Array>, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
  })
}

function deltaChunk(text: string, finishReason: string | null = null): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: finishReason }] })}\n\n`
}

function completionLine(completion: Record<string, unknown>): string {
  return `data: ${JSON.stringify({ bolu_completion: completion })}\n\n`
}

function readParsedSse(text: string) {
  return import('../../lib/ai-assistant/protocol').then(({ createSseParserState, feedSseChunk, flushSseBuffer }) => {
    const state = createSseParserState()
    const deltas: string[] = []
    feedSseChunk(state, text, (delta: string) => deltas.push(delta))
    flushSseBuffer(state, (delta: string) => deltas.push(delta))
    return { state: state as any, deltas }
  })
}

async function loadTransport() {
  return import('../../lib/ai-assistant/bolu-transport')
}

// ─────────────────────────────────────────────────────────────────────────────
// Provider adapter normalization
// ─────────────────────────────────────────────────────────────────────────────

test('clean OpenAI provider finish is normalized to complete', async () => {
  const { streamAdapterChat } = await import('../../lib/ai-assistant/provider-adapters')
  globalThis.fetch = (async () =>
    sseResponse(
      streamFromChunks([
        deltaChunk('Final answer.'),
        deltaChunk('', 'stop'),
        'data: [DONE]\n\n',
      ]),
    )) as typeof fetch

  const result = await streamAdapterChat(
    {
      providerId: 'openai',
      protocol: 'openai',
      authScheme: 'bearer',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'test-key',
      model: 'test-model',
      timeoutMs: 1000,
    },
    [{ role: 'user', content: 'Hi' }],
    { maxTokens: 100 },
  )
  expect('ok' in result && result.ok).toBe(true)
  if (!('ok' in result) || !result.ok) return
  const text = await result.response.text()
  const parsed = await readParsedSse(text)
  expect(parsed.state.text).toBe('Final answer.')
  expect(parsed.state.completion?.status).toBe('complete')
  expect(parsed.state.completion?.finishReason).toBe('stop')
})

test('stream ending after partial text without a finish signal is incomplete', async () => {
  const { streamAdapterChat } = await import('../../lib/ai-assistant/provider-adapters')
  globalThis.fetch = (async () =>
    sseResponse(streamFromChunks([deltaChunk('**Air and')]))) as typeof fetch

  const result = await streamAdapterChat(
    {
      providerId: 'openai',
      protocol: 'openai',
      authScheme: 'bearer',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'test-key',
      model: 'test-model',
      timeoutMs: 1000,
    },
    [{ role: 'user', content: 'Hi' }],
    { maxTokens: 100 },
  )
  expect('ok' in result && result.ok).toBe(true)
  if (!('ok' in result) || !result.ok) return
  const parsed = await readParsedSse(await result.response.text())
  expect(parsed.state.text).toBe('**Air and')
  expect(parsed.state.completion?.status).toBe('incomplete')
  expect(parsed.state.completion?.reason).toBe('premature_eof')
})

test('[DONE] without a provider finish signal is incomplete', async () => {
  const { streamAdapterChat } = await import('../../lib/ai-assistant/provider-adapters')
  globalThis.fetch = (async () =>
    sseResponse(streamFromChunks([deltaChunk('Partial answer'), 'data: [DONE]\n\n']))) as typeof fetch

  const result = await streamAdapterChat(
    {
      providerId: 'openai',
      protocol: 'openai',
      authScheme: 'bearer',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'test-key',
      model: 'test-model',
      timeoutMs: 1000,
    },
    [{ role: 'user', content: 'Hi' }],
    { maxTokens: 100 },
  )
  expect('ok' in result && result.ok).toBe(true)
  if (!('ok' in result) || !result.ok) return
  const parsed = await readParsedSse(await result.response.text())
  expect(parsed.state.completion?.status).toBe('incomplete')
})

test('Anthropic transform ending without a verified stop reason is incomplete', async () => {
  const { streamAdapterChat } = await import('../../lib/ai-assistant/provider-adapters')
  const anthropicSse = [
    'event: content_block_delta',
    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Partial"}}',
    '',
    'event: message_stop',
    'data: {"type":"message_stop"}',
    '',
  ].join('\n')
  globalThis.fetch = (async () => sseResponse(streamFromChunks([anthropicSse]))) as typeof fetch

  const result = await streamAdapterChat(
    {
      providerId: 'anthropic',
      protocol: 'anthropic',
      authScheme: 'x-api-key',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'test-key',
      model: 'test-model',
      timeoutMs: 1000,
    },
    [{ role: 'user', content: 'Hi' }],
    { maxTokens: 100 },
  )
  expect('ok' in result && result.ok).toBe(true)
  if (!('ok' in result) || !result.ok) return
  const parsed = await readParsedSse(await result.response.text())
  expect(parsed.state.text).toBe('Partial')
  expect(parsed.state.completion?.status).toBe('incomplete')
  expect(parsed.state.completion?.reason).toBe('transform_ended_without_finish')
})

test('explicit provider stream error is not a successful completion', async () => {
  const { streamAdapterChat } = await import('../../lib/ai-assistant/provider-adapters')
  const errorSse = [
    'event: error',
    'data: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}',
    '',
  ].join('\n')
  globalThis.fetch = (async () =>
    sseResponse(
      streamFromChunks([
        'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Part"}}\n\n',
        errorSse,
      ]),
    )) as typeof fetch

  const result = await streamAdapterChat(
    {
      providerId: 'anthropic',
      protocol: 'anthropic',
      authScheme: 'x-api-key',
      baseUrl: 'https://api.anthropic.com/v1',
      apiKey: 'test-key',
      model: 'test-model',
      timeoutMs: 1000,
    },
    [{ role: 'user', content: 'Hi' }],
    { maxTokens: 100 },
  )
  expect('ok' in result && result.ok).toBe(true)
  if (!('ok' in result) || !result.ok) return
  const parsed = await readParsedSse(await result.response.text())
  expect(parsed.state.completion?.status).toBe('failed')
})

// ─────────────────────────────────────────────────────────────────────────────
// Server wrapper: timeouts and premature EOF cannot be disguised by [DONE]
// ─────────────────────────────────────────────────────────────────────────────

async function loadChatRoute() {
  return import('../../../api/bolu-chat') as Promise<any>
}

test('server wrapper timeout is incomplete even though the wrapper emits [DONE]', async () => {
  const route = await loadChatRoute()
  expect(typeof route.wrapStreamForFirstTokenBoundary).toBe('function')
  let cancelCalled = false
  const upstream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(deltaChunk('**Air and')))
    },
    cancel() {
      cancelCalled = true
    },
  })
  const wrapped = route.wrapStreamForFirstTokenBoundary(
    upstream,
    () => {},
    undefined,
    null,
    { idleTimeoutMs: 10 },
  ) as ReadableStream<Uint8Array>
  const reader = wrapped.getReader()
  const decoder = new TextDecoder()
  let output = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    output += decoder.decode(value, { stream: true })
  }
  await reader.cancel().catch(() => {})
  if (cancelCalled) {
    // cancellation cleanup is expected
  }
  const parsed = await readParsedSse(output)
  expect(output).toContain('data: [DONE]')
  expect(parsed.state.text).toBe('**Air and')
  expect(parsed.state.completion?.status).toBe('incomplete')
  expect(parsed.state.completion?.reason).toBe('wrapper_timeout')
})

test('server wrapper carries a clean upstream completion through', async () => {
  const route = await loadChatRoute()
  expect(typeof route.wrapStreamForFirstTokenBoundary).toBe('function')
  const upstream = streamFromChunks([
    deltaChunk('Complete answer.'),
    completionLine({ status: 'complete', reason: 'finish_signal', finishReason: 'stop' }),
    'data: [DONE]\n\n',
  ])
  const wrapped = route.wrapStreamForFirstTokenBoundary(upstream, () => {}) as ReadableStream<Uint8Array>
  const parsed = await readParsedSse(await new Response(wrapped).text())
  expect(parsed.state.text).toBe('Complete answer.')
  expect(parsed.state.completion?.status).toBe('complete')
})

test('server wrapper premature EOF without a completion marker is incomplete', async () => {
  const route = await loadChatRoute()
  expect(typeof route.wrapStreamForFirstTokenBoundary).toBe('function')
  const wrapped = route.wrapStreamForFirstTokenBoundary(
    streamFromChunks([deltaChunk('**Air and')]),
    () => {},
  ) as ReadableStream<Uint8Array>
  const parsed = await readParsedSse(await new Response(wrapped).text())
  expect(parsed.state.text).toBe('**Air and')
  expect(parsed.state.completion?.status).toBe('incomplete')
  expect(parsed.state.completion?.reason).toBe('premature_eof')
})

test('server wrapper classifies an upstream timeout as incomplete', async () => {
  const route = await loadChatRoute()
  expect(typeof route.wrapStreamForFirstTokenBoundary).toBe('function')
  const encoderInstance = new TextEncoder()
  let pulls = 0
  const upstream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1
      if (pulls === 1) {
        controller.enqueue(encoderInstance.encode(deltaChunk('Partial')))
        return
      }
      const timeoutError = new Error('The operation timed out')
      timeoutError.name = 'TimeoutError'
      controller.error(timeoutError)
    },
  })
  const wrapped = route.wrapStreamForFirstTokenBoundary(upstream, () => {}) as ReadableStream<Uint8Array>
  const parsed = await readParsedSse(await new Response(wrapped).text())
  expect(parsed.state.text).toBe('Partial')
  expect(parsed.state.completion?.status).toBe('incomplete')
  expect(parsed.state.completion?.reason).toBe('upstream_timeout')
})

// ─────────────────────────────────────────────────────────────────────────────
// Client transport: unverified or incomplete streams reject and keep partial text
// ─────────────────────────────────────────────────────────────────────────────

function clientSseResponse(events: string[]): Response {
  return sseResponse(streamFromChunks(events))
}

test('client transport accepts a clean completion', async () => {
  globalThis.fetch = (async () =>
    clientSseResponse([
      deltaChunk('Clean reply'),
      completionLine({ status: 'complete', reason: 'finish_signal', finishReason: 'stop' }),
      'data: [DONE]\n\n',
    ])) as typeof fetch
  const { sendBoluProviderRequest } = await loadTransport()
  const result = await sendBoluProviderRequest({
    messages: [{ role: 'user', content: 'Hi' }] as any,
  })
  expect(result.text).toBe('Clean reply')
  expect((result as any).completion?.status).toBe('complete')
})

test('client transport rejects an incomplete stream after partial text and reports partial deltas', async () => {
  globalThis.fetch = (async () =>
    clientSseResponse([
      deltaChunk('**Air and'),
      completionLine({ status: 'incomplete', reason: 'premature_eof' }),
      'data: [DONE]\n\n',
    ])) as typeof fetch
  const { sendBoluProviderRequest } = await loadTransport()
  const deltas: string[] = []
  let failure: unknown = null
  try {
    await sendBoluProviderRequest({
      messages: [{ role: 'user', content: 'Hi' }] as any,
      onDelta: (delta: string) => deltas.push(delta),
    })
  } catch (err) {
    failure = err
  }
  expect(deltas.join('')).toBe('**Air and')
  expect(failure).toBeInstanceOf(Error)
  expect(String((failure as Error).message)).toMatch(/incomplete|ended before|did not finish/i)
})

test('[DONE] alone is not accepted as a successful client completion', async () => {
  globalThis.fetch = (async () =>
    clientSseResponse([deltaChunk('**Air and'), 'data: [DONE]\n\n'])) as typeof fetch
  const { sendBoluProviderRequest } = await loadTransport()
  let failure: unknown = null
  try {
    await sendBoluProviderRequest({
      messages: [{ role: 'user', content: 'Hi' }] as any,
    })
  } catch (err) {
    failure = err
  }
  expect(failure).toBeInstanceOf(Error)
})

test('explicit provider failure marker is not treated as success', async () => {
  globalThis.fetch = (async () =>
    clientSseResponse([
      deltaChunk('Part'),
      completionLine({ status: 'failed', reason: 'provider_error' }),
      'data: [DONE]\n\n',
    ])) as typeof fetch
  const { sendBoluProviderRequest } = await loadTransport()
  let failure: unknown = null
  try {
    await sendBoluProviderRequest({
      messages: [{ role: 'user', content: 'Hi' }] as any,
    })
  } catch (err) {
    failure = err
  }
  expect(failure).toBeInstanceOf(Error)
})

// ─────────────────────────────────────────────────────────────────────────────
// Generation persistence: partial text is saved as failed/interrupted, never completed
// ─────────────────────────────────────────────────────────────────────────────

test('generation persists the **Air and partial stream as failed/interrupted, never completed', async () => {
  globalThis.fetch = (async () =>
    clientSseResponse([
      deltaChunk('**Air and'),
      completionLine({ status: 'incomplete', reason: 'premature_eof' }),
      'data: [DONE]\n\n',
    ])) as typeof fetch

  const { runBoluGeneration } = await import('../../lib/ai-assistant/bolu-generation')
  const state: any = {
    messages: [],
    setMessages(fn: any) {
      state.messages = typeof fn === 'function' ? fn(state.messages) : fn
    },
    setStreamingContent() {},
    setClerkState() {},
    setActiveProposal() {},
    setActiveProposalMessageId() {},
    setError() {},
    setIsStreaming() {},
  }
  const refs = {
    streamingBuffer: { current: '' },
    flushTimer: { current: null },
    abortController: { current: null },
  }
  const ok = await runBoluGeneration({
    targetConversationId: 'conv-incomplete',
    tenantId: 'tenant-1',
    history: [],
    userText: 'Explain air and water',
    facts: null,
    canRead: () => true,
    state,
    refs: refs as any,
  } as any)

  expect(ok).toBe(false)
  expect(insertedRows.length).toBe(1)
  expect(insertedRows[0].status).not.toBe('completed')
  expect(insertedRows[0].status).toBe('failed')
  expect(insertedRows[0].content).toBe('**Air and')
  expect(insertedRows[0].metadata?.isInterrupted).toBe(true)
  const assistant = state.messages.find((message: any) => message.role === 'assistant')
  expect(assistant?.status).toBe('failed')
})
