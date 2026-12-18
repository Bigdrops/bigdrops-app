/**
 * Bolu chat runtime (server-only).
 *
 * Configuration precedence:
 *   1. Administrator-activated primary connection (app_ai_provider_routing) with explicitly approved fallbacks
 *   2. Legacy singleton credential (app_ai_provider_config)
 *   3. Server environment variables (BOLU_PROVIDER_*)
 *   4. Deterministic mock mode — only when BOLU_PROVIDER_MODE=mock is explicit
 *
 * Pre-first-token failover:
 *   Failure before any content is delivered to the client records diagnostics and advances only to
 *   the administrator-activated primary or its explicitly approved fallbacks. Post-first-token
 *   generations are locked in and never replayed.
 *
 * Security: All decrypted credentials remain exclusively within serverless memory.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getRequestHeader } from '../src/lib/ai-assistant/bolu-auth.js'
import {
  getBoluProviderConfig,
  validateBoluProviderRequest,
  type BoluProviderMessage,
} from '../src/lib/ai-assistant/bolu-provider.js'
import { DETERMINISTIC_FIXTURES, type MockScenario } from '../src/lib/ai-assistant/bolu-mock-provider.js'
import {
  streamAdapterChat,
  type AdapterConfig,
  type AdapterMessage,
  type ProviderDiagnostics,
} from '../src/lib/ai-assistant/provider-adapters.js'
import {
  encodeBoluCompletionEvent,
  isBoluTimeoutError,
  parseBoluCompletionSseLine,
  type BoluStreamCompletion,
} from '../src/lib/ai-assistant/bolu-stream-completion.js'
import { buildBoluSystemPrompt, isBoluDocumentOperationTurn } from '../src/lib/ai-assistant/bolu-prompt.js'
import { classifyAppError } from '../src/lib/errors/classifyAppError.js'
import {
  claimEligibleConnection,
  claimExactConnection,
  recordAiFailure,
  recordAiRequestStart,
  recordAiSuccess,
} from '../src/lib/ai-assistant/routing/bolu-account-pool.js'
import { discoverEligibleAlternatives } from '../src/lib/ai-assistant/routing/bolu-alternative-discovery.js'
import { resolveRoutingPolicy } from '../src/lib/ai-assistant/routing/bolu-policy-router.js'
import { classifyProviderError } from '../src/lib/ai-assistant/routing/bolu-error-classifier.js'
import {
  computeCostUsd,
  computeStreamMetrics,
  createUsageScanner,
  estimateTokens,
  recordUsage,
  type StreamMetrics,
  type TokenSource,
  type UsageCounts,
} from '../src/lib/ai-assistant/bolu-usage-ledger.js'

const TRANSIENT_FAILOVER_CATEGORIES = new Set([
  'rate_limit',
  'provider_unavailable',
  'network',
  'timeout',
  'authentication',
  'quota_exhausted',
])


const CHAT_MAX_TOKENS = 1000
const CHAT_TEMPERATURE = 0.1
/** Overall budget for the 6-attempt Auto pool failover, including backoff. */
const AUTO_FAILOVER_TOTAL_TIMEOUT_MS = 90_000

type AdapterSuccessResult = Extract<Awaited<ReturnType<typeof streamAdapterChat>>, { ok: true }>

export const PHANTOM_DRAFT_RETRY_INSTRUCTION = [
  'Your previous reply claimed a document was drafted, created, or ready, but it did not include a "bolu_operation" JSON envelope, so no draft exists. Do not repeat that claim in prose.',
  'Return the "bolu_operation" envelope now as a ```json code block with operationType "create-document" for the user\'s request.',
  'Put any unpriced scope or equipment heading (for example "60kva genset exhaust system repair") in "title" and "notes"; never block on its price and never create a unit_price: null line.',
  'Put transport or logistics charges in "extra_charges" with "withTax": false.',
  'Include 2 or 3 short, document-specific "followUpChips" inside "bolu_operation".',
].join(' ')

export const PHANTOM_DRAFT_FALLBACK_TEXT =
  'I could not prepare the draft yet. Please try again, or tell me the client and the priced items so I can prepare the draft for your review.'

function syntheticSseResponse(text: string): Response {
  const encoder = new TextEncoder()
  const completionFrame = encodeBoluCompletionEvent({
    status: 'complete',
    reason: 'finish_signal',
    finishReason: 'stop',
  })
  const delta = `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\n`
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`${delta}${completionFrame}data: [DONE]\n\n`))
      controller.close()
    },
  })
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
    },
  })
}

/** Extracts assistant delta text from normalized OpenAI-style SSE. */
export function extractStreamTextFromSse(sse: string): string {
  let text = ''
  for (const line of sse.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) continue
    const payload = trimmed.slice(5).trim()
    if (!payload || payload === '[DONE]') continue
    try {
      const event = JSON.parse(payload) as Record<string, unknown>
      const choices = Array.isArray(event.choices) ? (event.choices as Array<Record<string, unknown>>) : []
      for (const choice of choices) {
        const delta = choice?.delta as Record<string, unknown> | undefined
        if (typeof delta?.content === 'string') text += delta.content
      }
    } catch {
      // Ignore non-delta frames and telemetry lines.
    }
  }
  return text
}

async function readAdapterSseText(response: Response): Promise<string> {
  return extractStreamTextFromSse(await response.text())
}

/** True when the user asked for a document or supplied priced items with a client. */
export function isBoluDocumentDraftRequest(messages: AdapterMessage[]): boolean {
  const userTexts = messages
    .filter((message) => message.role === 'user')
    .map((message) => String(message.content ?? ''))
  if (userTexts.length === 0) return false
  const recent = userTexts.slice(-4).join('\n')
  const hasDocument = /\b(invoice|invoices|quotation|quotations|quote|bill)\b/i.test(recent)
  if (!hasDocument) return false
  if (/\b(write|create|draft|prepare|make|issue|raise|bill)\b/i.test(recent)) return true
  const pricedLines = userTexts
    .slice(-2)
    .join('\n')
    .split(/\r?\n/)
    .filter((line) => /\b\d[\d,]*(?:\.\d+)?\s*k\b/i.test(line) || /(?:₦|ngn|naira)\s*\d|\b\d[\d,]*(?:\.\d+)?\s*(?:ngn|naira)\b/i.test(line)).length
  return pricedLines >= 2
}

/** True when prose claims a draft exists but no bolu_operation envelope is present. */
export function claimsDocumentDraftWithoutOperation(text: string): boolean {
  const clean = String(text ?? '')
  if (!clean.trim()) return false
  if (/["']bolu_operation["']/.test(clean)) return false
  const deniesDraft = /\b(?:no|not|nothing|nowhere|never)\b[^.\n]{0,60}\b(?:invoice|quotation|quote|draft|document|created|drafted)\b/i.test(clean)
  const affirmativeClaim =
    /\b(?:invoice|quotation|quote|bill|document|draft)\b[^.\n]{0,100}\b(?:is|has been|was)\s+(?:drafted|created|prepared|ready)\b/i.test(clean) ||
    /\b(?:drafted|created|prepared)\s+(?:with|for)\b/i.test(clean) ||
    /\b(?:drafted|created|prepared)\s+(?:an?|the|your|this)\s+(?:invoice|quotation|quote|bill|draft|document)\b/i.test(clean)
  if (deniesDraft && !/\b(?:is|has been)\s+(?:drafted|created|ready)\b/i.test(clean)) return false
  return affirmativeClaim || /\b(?:invoice|quotation|quote|bill)\b[^.\n]{0,100}\bis\s+ready\b/i.test(clean)
}

/**
 * Guards document turns against phantom prose drafts. If the model claims a
 * draft without emitting bolu_operation, retry once with an explicit repair
 * instruction. If the retry still omits bolu_operation, return an honest
 * fallback instead of the false claim.
 */
export async function guardPhantomDraftStream(input: {
  first: AdapterSuccessResult
  messages: AdapterMessage[]
  retry: (messages: AdapterMessage[]) => Promise<Awaited<ReturnType<typeof streamAdapterChat>>>
}): Promise<AdapterSuccessResult> {
  if (!isBoluDocumentDraftRequest(input.messages)) return input.first

  let firstText = ''
  try {
    firstText = await readAdapterSseText(input.first.response.clone())
  } catch {
    return input.first
  }
  if (!claimsDocumentDraftWithoutOperation(firstText)) return input.first

  const retryMessages: AdapterMessage[] = [
    ...input.messages,
    { role: 'assistant', content: firstText },
    { role: 'user', content: PHANTOM_DRAFT_RETRY_INSTRUCTION },
  ]

  let retryResult: Awaited<ReturnType<typeof streamAdapterChat>>
  try {
    retryResult = await input.retry(retryMessages)
  } catch {
    return { ...input.first, response: syntheticSseResponse(PHANTOM_DRAFT_FALLBACK_TEXT) }
  }
  if ('diagnostics' in retryResult) {
    return { ...input.first, response: syntheticSseResponse(PHANTOM_DRAFT_FALLBACK_TEXT) }
  }

  let retryText = ''
  try {
    retryText = await readAdapterSseText(retryResult.response.clone())
  } catch {
    retryText = ''
  }
  if (/"bolu_operation"/.test(retryText)) return retryResult
  return { ...retryResult, response: syntheticSseResponse(PHANTOM_DRAFT_FALLBACK_TEXT) }
}

function jsonError(message: string, status: number, code?: string) {
  return Response.json(code ? { error: message, code } : { error: message }, { status })
}

/**
 * Best-effort turn deduplication for THIS server instance only. The map lives in
 * process memory with a TTL and a size cap; it is not persisted and is not shared
 * across Vercel/Cloudzyro instances, so it is not cross-instance idempotency.
 */
const TURN_DEDUP_TTL_MS = 5 * 60 * 1000
const TURN_DEDUP_MAX_ENTRIES = 500
const seenTurnIds = new Map<string, number>()

export function claimBoluTurnId(turnId: string | null, now = Date.now()): boolean {
  if (!turnId) return true
  for (const [id, seenAt] of seenTurnIds) {
    if (now - seenAt >= TURN_DEDUP_TTL_MS) seenTurnIds.delete(id)
  }
  if (seenTurnIds.has(turnId)) return false
  if (seenTurnIds.size >= TURN_DEDUP_MAX_ENTRIES) {
    const oldest = seenTurnIds.keys().next().value
    if (oldest !== undefined) seenTurnIds.delete(oldest)
  }
  seenTurnIds.set(turnId, now)
  return true
}

async function resolveUser(request: Request) {
  const authorization = getRequestHeader(request, 'authorization')
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY
  if (!token || !url || !anonKey) return null
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data.user) return null
  return data.user
}

function getAdminClient(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) return null
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

function diagnosticsToError(diagnostics: ProviderDiagnostics): Response {
  switch (diagnostics.category) {
    case 'provider_auth':
      return jsonError(
        'Bolu provider authentication failed. A platform administrator must verify the connection credential in Settings.',
        502,
        diagnostics.category,
      )
    case 'provider_rate_limit': {
      const wait = diagnostics.retryAfterSeconds ? ` Retry in about ${diagnostics.retryAfterSeconds}s.` : ''
      return jsonError(`Bolu is rate-limited by the AI provider.${wait}`, 429, diagnostics.category)
    }
    case 'provider_not_found':
      return jsonError(
        'The configured Bolu model or endpoint was not found. A platform administrator must review the connection.',
        502,
        diagnostics.category,
      )
    case 'provider_bad_request':
      return jsonError(`The AI provider rejected the request: ${diagnostics.message}`, 502, diagnostics.category)
    case 'timeout':
      return jsonError('The AI provider request timed out. Please try again.', 504, diagnostics.category)
    case 'network':
      return jsonError('Bolu could not reach the AI provider. Please try again.', 502, diagnostics.category)
    default:
      return jsonError('Bolu is temporarily unavailable from the provider. Please try again.', 502, diagnostics.category)
  }
}

/**
 * Validates a client-supplied tenant id against the caller's workspace
 * membership. An unverified tenant is dropped rather than trusted.
 */
async function resolveVerifiedTenantId(
  adminClient: SupabaseClient,
  tenantId: string | null,
  userId: string,
): Promise<string | null> {
  if (!tenantId) return null
  try {
    const { data: entity } = await adminClient
      .from('entities')
      .select('id, workspace_id')
      .eq('id', tenantId)
      .maybeSingle()
    if (!entity) return null
    const { data: isMember } = await adminClient.rpc('is_workspace_member', {
      p_workspace_id: entity.workspace_id,
      p_user_id: userId,
    })
    return isMember ? tenantId : null
  } catch {
    return null
  }
}

/**
 * Writes one AI consumption row for the caller.
 *
 * Never throws and never delays the response: the caller awaits it only after
 * the upstream stream has already ended.
 */
async function logBoluUsage(params: {
  adminClient: SupabaseClient
  userId: string
  userEmail: string | null
  tenantId: string | null
  conversationId: string | null
  providerId: string
  modelId: string
  connectionId: string | null
  isPaidTier?: boolean
  usage: UsageCounts | null
  outputText: string
  promptChars: number
  success: boolean
  latencyMs: number
  ttftMs?: number | null
  generationMs?: number | null
  tokensPerSecond?: number | null
}): Promise<void> {
  const counts: UsageCounts = params.usage ?? {
    promptTokens: estimateTokens('x'.repeat(params.promptChars)),
    completionTokens: params.outputText ? estimateTokens(params.outputText) : 0,
    totalTokens: null,
    source: 'estimated' as TokenSource,
  }
  const promptTokens = counts.promptTokens ?? 0
  const completionTokens = counts.completionTokens ?? 0
  const totalTokens = counts.totalTokens ?? promptTokens + completionTokens

  const cost = computeCostUsd({
    isPaidTier: params.isPaidTier,
    providerId: params.providerId,
    modelId: params.modelId,
    promptTokens,
    completionTokens,
  })

  const tenantId = await resolveVerifiedTenantId(params.adminClient, params.tenantId, params.userId)

  await recordUsage(params.adminClient, {
    tenantId,
    userId: params.userId,
    userEmail: params.userEmail,
    conversationId: params.conversationId,
    providerId: params.providerId,
    modelId: params.modelId,
    connectionId: params.connectionId,
    isPaidTier: params.isPaidTier,
    counts: { ...counts, totalTokens },
    costUsd: cost.costUsd,
    costCurrency: cost.costCurrency,
    success: params.success,
    latencyMs: params.latencyMs,
    ttftMs: params.ttftMs ?? null,
    generationMs: params.generationMs ?? null,
    tokensPerSecond: params.tokensPerSecond ?? null,
  })
}

/**
 * Wraps an upstream ReadableStream to enforce the post-first-token lock-in contract
 * and trigger telemetry success callback upon completion.
 *
 * The same pass scans the stream for provider-reported token usage. The scan is
 * a string search on bytes already in flight and adds no upstream round trip.
 */
export function wrapStreamForFirstTokenBoundary(
  upstreamStream: ReadableStream<Uint8Array>,
  onSuccess: () => Promise<void> | void,
  onComplete?: (
    usage: UsageCounts | null,
    outputText: string,
    metrics: StreamMetrics,
  ) => Promise<void> | void,
  requestStartedAt: number | null = null,
  options: { idleTimeoutMs?: number } = {},
): ReadableStream<Uint8Array> {
  const reader = upstreamStream.getReader()
  const scanner = createUsageScanner()
  const decoder = new TextDecoder()
  const idleTimeoutMs = options.idleTimeoutMs ?? 25000
  let firstChunkReceived = false
  let isClosed = false
  let lineBuffer = ''
  let upstreamCompletion: BoluStreamCompletion | null = null
  let sawUpstreamDone = false
  let truncatedByTimeout = false

  /** Reads the scanner once and derives the speed metrics from it. */
  const collect = (): { counts: UsageCounts | null; outputText: string; metrics: StreamMetrics } => {
    const outputText = scanner.text()
    const counts = scanner.result()
    const timing = scanner.timing()
    const generatedText = scanner.generatedText()
    return {
      counts,
      outputText,
      metrics: computeStreamMetrics({
        requestStartedAtMs: requestStartedAt,
        firstContentAtMs: timing.firstContentAtMs,
        lastContentAtMs: timing.lastContentAtMs,
        completionTokens: counts?.completionTokens ?? (generatedText ? estimateTokens(generatedText) : null),
      }),
    }
  }

  const completionForEnd = (): BoluStreamCompletion => {
    if (truncatedByTimeout) {
      return { status: 'incomplete', reason: 'wrapper_timeout', finishReason: null }
    }
    if (upstreamCompletion) return upstreamCompletion
    if (sawUpstreamDone) {
      return { status: 'incomplete', reason: 'unverified_finish', finishReason: null }
    }
    return { status: 'incomplete', reason: 'premature_eof', finishReason: null }
  }

  const finalizeStream = async (
    controller: ReadableStreamDefaultController<Uint8Array>,
    completion: BoluStreamCompletion,
  ) => {
    if (isClosed) return
    isClosed = true
    try {
      if (firstChunkReceived) {
        await Promise.resolve(onSuccess()).catch((err) => {
          console.error('[bolu-chat] onSuccess callback failed:', err)
        })
      }
      scanner.flush()
      const { counts, outputText, metrics } = collect()
      onComplete?.(counts, outputText, metrics)

      // Send authoritative timing, then the normalized completion state, then [DONE].
      try {
        const encoder = new TextEncoder()
        const metricsPayload = JSON.stringify({
          metrics: {
            completedAt: new Date().toISOString(),
            durationMs: metrics.generationMs,
            ttftMs: metrics.ttftMs,
          },
        })
        controller.enqueue(encoder.encode(`data: ${metricsPayload}\n\n`))
        controller.enqueue(encoder.encode(encodeBoluCompletionEvent(completion)))
        controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      } catch {}
    } finally {
      try {
        controller.close()
      } catch {}
    }
  }

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder()
      const handleLine = (line: string): boolean => {
        const trimmed = line.trim()
        if (!trimmed) {
          try {
            controller.enqueue(encoder.encode('\n'))
          } catch {}
          return false
        }
        const completion = parseBoluCompletionSseLine(line)
        if (completion) {
          upstreamCompletion = completion
          return false
        }
        if (trimmed === 'data: [DONE]' || trimmed === '[DONE]') {
          sawUpstreamDone = true
          return true
        }
        // Forward only content/event frames. The wrapper emits its own final
        // completion record and [DONE] after it decides the real outcome.
        try {
          controller.enqueue(encoder.encode(line + '\n'))
        } catch {}
        return false
      }

      try {
        for (;;) {
          // Read next chunk with an idle timeout after the first content chunk.
          let timeoutId: any
          const chunkPromise = reader.read()
          const timeoutPromise = new Promise<{ done: true; value: undefined; timedOut?: boolean }>((resolve) => {
            timeoutId = setTimeout(() => {
              if (firstChunkReceived) {
                resolve({ done: true, value: undefined, timedOut: true })
              }
            }, idleTimeoutMs)
          })

          const race = (await Promise.race([chunkPromise, timeoutPromise])) as {
            done: boolean
            value: Uint8Array | undefined
            timedOut?: boolean
          }
          clearTimeout(timeoutId)

          if (race.timedOut) {
            truncatedByTimeout = true
            try {
              await reader.cancel()
            } catch {}
          }

          if (race.done) {
            await finalizeStream(controller, completionForEnd())
            break
          }

          const value = race.value
          if (value && value.length > 0) {
            firstChunkReceived = true
            const text = decoder.decode(value, { stream: true })
            scanner.push(text)
            lineBuffer += text
            const lines = lineBuffer.split('\n')
            lineBuffer = lines.pop() ?? ''
            let sawDone = false
            for (const line of lines) {
              if (handleLine(line)) {
                sawDone = true
                break
              }
            }
            if (sawDone) {
              await finalizeStream(controller, completionForEnd())
              break
            }
          }
        }
      } catch (err) {
        console.error('[bolu-chat] Upstream stream read error:', err)
        try {
          scanner.flush()
          if (onComplete) {
            const { counts, outputText, metrics } = collect()
            await Promise.resolve(onComplete(counts, outputText, metrics)).catch(() => {})
          }
        } finally {
          const completion: BoluStreamCompletion = isBoluTimeoutError(err)
            ? { status: 'incomplete', reason: 'upstream_timeout', finishReason: null }
            : { status: 'failed', reason: 'provider_error', finishReason: null }
          if (!isClosed) {
            isClosed = true
            try {
              controller.enqueue(encoder.encode(encodeBoluCompletionEvent(completion)))
              controller.enqueue(encoder.encode('data: [DONE]\n\n'))
            } catch {}
            try {
              controller.close()
            } catch {}
          }
        }
      } finally {
        try {
          reader.releaseLock()
        } catch {}
      }
    },
    async cancel() {
      isClosed = true
      try {
        await reader.cancel()
      } catch {}
    },
  })
}

function mockResponse(messages: BoluProviderMessage[]): Response {
  const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content.toLowerCase() ?? ''
  let scenario: MockScenario = 'authorized-record-retrieval'
  if (lastUserMsg.includes('invalid') || lastUserMsg.includes('malformed')) {
    scenario = 'invalid-operation-payload'
  } else if (lastUserMsg.includes('change') || lastUserMsg.includes('modify') || lastUserMsg.includes('update notes')) {
    scenario = 'valid-modification-proposal'
  } else if (lastUserMsg.includes('create invoice') && (lastUserMsg.includes('cement') || lastUserMsg.includes('dangote'))) {
    scenario = 'valid-creation-proposal'
  } else if (lastUserMsg.includes('create') && lastUserMsg.includes('invoice')) {
    scenario = 'missing-required-fields'
  } else if (lastUserMsg.includes('unauthorized')) {
    scenario = 'unauthorized-record'
  }

  const fixture = DETERMINISTIC_FIXTURES[scenario]
  const text = fixture ? fixture.text : 'Bolu mock mode response.'
  const completionFrame = encodeBoluCompletionEvent({
    status: 'complete',
    reason: 'finish_signal',
    finishReason: 'stop',
  })
  const sseBody = `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\n${completionFrame}data: [DONE]\n\n`
  return new Response(sseBody, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Bolu-Source': 'mock',
    },
  })
}

export async function POST(request: Request): Promise<Response> {
  if (request.method !== 'POST') return jsonError('Method not allowed.', 405)
  const user = await resolveUser(request)
  if (!user) return jsonError('Sign in to use Bolu.', 401)

  let payload: {
    messages?: unknown
    contextFacts?: unknown
    turnId?: unknown
    connectionId?: unknown
    modelId?: unknown
    tenantId?: unknown
    conversationId?: unknown
  }
  try {
    payload = await request.json()
  } catch {
    return jsonError('Invalid request body.', 400)
  }

  const turnId =
    typeof payload.turnId === 'string' && payload.turnId.trim() ? payload.turnId.trim().slice(0, 120) : null
  if (!claimBoluTurnId(turnId)) {
    return jsonError(
      'This turn has already been submitted. Wait for its reply before sending it again.',
      409,
      'DUPLICATE_TURN',
    )
  }

  const explicitConnectionId =
    typeof payload.connectionId === 'string' && payload.connectionId.trim() ? payload.connectionId.trim() : null
  const explicitModelId =
    typeof payload.modelId === 'string' && payload.modelId.trim() ? payload.modelId.trim() : null
  // Untrusted attribution hints. The tenant is re-verified against workspace
  // membership before it is written to the ledger.
  const requestedTenantId =
    typeof payload.tenantId === 'string' && payload.tenantId.trim() ? payload.tenantId.trim() : null
  const requestedConversationId =
    typeof payload.conversationId === 'string' && payload.conversationId.trim() ? payload.conversationId.trim() : null

  const validation = validateBoluProviderRequest({
    userId: user.id,
    messages: Array.isArray(payload.messages) ? (payload.messages as BoluProviderMessage[]) : [],
    contextFacts: typeof payload.contextFacts === 'string' ? payload.contextFacts : '',
  })
  if (!validation.ok) {
    const failure = validation as { ok: false; error: string; code: string }
    return jsonError(failure.error, 400, failure.code)
  }

  // System prompt respects approved BOUXRE product direction:
  // - Application owns tenant scope, permissions, validation, calculations, numbering, persistence
  // - Financial calculations are locked to the application; the model must never compute them
  // - Gate 1 (proposal review) and Gate 2 (save confirmation) remain in effect
  // The conversational core is always supplied; the document payload contract only
  // when the turn is actually a document operation.
  const documentOperation = isBoluDocumentOperationTurn(validation.messages)
  const systemPrompt = buildBoluSystemPrompt({
    contextFacts: validation.contextFacts,
    documentOperation,
    runtimeDate: new Date().toISOString().slice(0, 10),
  })

  const messages: AdapterMessage[] = [
    { role: 'system', content: systemPrompt },
    ...validation.messages,
  ]
  const promptChars = messages.reduce((total, message) => total + message.content.length, 0)

  // Priority 1: Multi-Account Connection Pool via Atomic Routing Engine
  const adminClient = getAdminClient()
  if (adminClient) {
    try {
      const excludedConnectionIds: string[] = []
      const excludedProviders: Set<string> = new Set()
      let lastDiagnostics: ProviderDiagnostics | null = null

      // MANUAL MODE: User explicitly selected a specific connection and model in the UI
      if (explicitConnectionId && explicitConnectionId !== 'auto') {
        const exactClaimed = await claimExactConnection(adminClient, explicitConnectionId, explicitModelId)
        if (!exactClaimed) {
          // Pinned connection is unavailable, disabled, quarantined, or in active cooldown.
          // Discover eligible alternatives and return structured 409 unavailable response immediately.
          const alternatives = await discoverEligibleAlternatives(adminClient, explicitConnectionId, explicitModelId, 4)
          return Response.json(
            {
              error: 'The selected AI model is currently unavailable.',
              code: 'MODEL_UNAVAILABLE',
              failedConnectionId: explicitConnectionId,
              failedModelId: explicitModelId,
              reason: 'The selected AI connection is unavailable, cooling down, or quarantined.',
              alternatives,
            },
            { status: 409, headers: { 'Content-Type': 'application/json' } },
          )
        }

        const adapterConfig: AdapterConfig = {
          providerId: exactClaimed.providerId,
          protocol: exactClaimed.protocol === 'anthropic' ? 'anthropic' : 'openai',
          authScheme: exactClaimed.protocol === 'anthropic' ? 'x-api-key' : 'bearer',
          baseUrl: exactClaimed.baseUrl || undefined,
          apiKey: exactClaimed.apiKey,
          model: exactClaimed.selectedModel,
          timeoutMs: exactClaimed.timeoutMs || 30000,
        }

        await recordAiRequestStart(adminClient, exactClaimed.connectionId, adapterConfig.model)

        // Attempt 1 on pinned connection
        let controller = new AbortController()
        let timeoutId = setTimeout(() => controller.abort(), adapterConfig.timeoutMs)
        let result = await streamAdapterChat(adapterConfig, messages, {
          maxTokens: CHAT_MAX_TOKENS,
          temperature: CHAT_TEMPERATURE,
          signal: controller.signal,
        })
        clearTimeout(timeoutId)

        // If transient failure, perform 1 deliberate retry on the pinned connection
        if ('diagnostics' in result) {
          const classified = classifyProviderError(
            {
              status: result.diagnostics.status,
              retryAfterHeader: result.diagnostics.retryAfterSeconds ? String(result.diagnostics.retryAfterSeconds) : null,
              error: new Error(result.diagnostics.message),
            },
            { providerId: adapterConfig.providerId, targetModel: adapterConfig.model },
          )

          if (classified.retryable && TRANSIENT_FAILOVER_CATEGORIES.has(classified.category)) {
            const backoffMs = Math.min(classified.retryAfterSeconds ? classified.retryAfterSeconds * 1000 : 500, 1500)
            await new Promise((resolve) => setTimeout(resolve, backoffMs))

            controller = new AbortController()
            timeoutId = setTimeout(() => controller.abort(), adapterConfig.timeoutMs)
            result = await streamAdapterChat(adapterConfig, messages, {
              maxTokens: CHAT_MAX_TOKENS,
              temperature: CHAT_TEMPERATURE,
              signal: controller.signal,
            })
            clearTimeout(timeoutId)
          }
        }

        // If still failed after retry (or non-retryable error)
        if ('diagnostics' in result) {
          const classified = classifyProviderError(
            {
              status: result.diagnostics.status,
              retryAfterHeader: result.diagnostics.retryAfterSeconds ? String(result.diagnostics.retryAfterSeconds) : null,
              error: new Error(result.diagnostics.message),
            },
            { providerId: adapterConfig.providerId, targetModel: adapterConfig.model },
          )

          await recordAiFailure(adminClient, {
            connectionId: exactClaimed.connectionId,
            modelId: adapterConfig.model,
            failureCategory: classified.category,
            failureScope: classified.scope,
            httpStatus: classified.httpStatus,
            cooldownSeconds: classified.retryAfterSeconds,
            reasonSummary: classified.safeSummary,
          })

          void logBoluUsage({
            adminClient,
            userId: user.id,
            userEmail: user.email ?? null,
            tenantId: requestedTenantId,
            conversationId: requestedConversationId,
            providerId: adapterConfig.providerId,
            modelId: adapterConfig.model,
            connectionId: exactClaimed.connectionId,
            isPaidTier: exactClaimed.isPaidTier,
            usage: null,
            outputText: '',
            promptChars,
            success: false,
            latencyMs: result.diagnostics.latencyMs,
          })

          // Non-retryable user input error (e.g. 400 Bad Request) returns standard diagnostic
          if (classified.category === 'invalid_request') {
            return diagnosticsToError(result.diagnostics)
          }

          // Discover 3-5 eligible alternatives for the frontend negotiation countdown
          const alternatives = await discoverEligibleAlternatives(
            adminClient,
            exactClaimed.connectionId,
            adapterConfig.model,
            4,
          )

          return Response.json(
            {
              error: `The selected AI model "${adapterConfig.model}" is currently unavailable.`,
              code: 'MODEL_UNAVAILABLE',
              failedConnectionId: exactClaimed.connectionId,
              failedModelId: adapterConfig.model,
              reason: classified.safeSummary,
              alternatives,
            },
            { status: 409, headers: { 'Content-Type': 'application/json' } },
          )
        }

        // Successful stream on pinned manual connection
        const guardedResult = await guardPhantomDraftStream({
          first: result,
          messages,
          retry: async (retryMessages) => {
            const retryController = new AbortController()
            const retryTimeoutId = setTimeout(() => retryController.abort(), adapterConfig.timeoutMs)
            try {
              return await streamAdapterChat(adapterConfig, retryMessages, {
                maxTokens: CHAT_MAX_TOKENS,
                temperature: CHAT_TEMPERATURE,
                signal: retryController.signal,
              })
            } finally {
              clearTimeout(retryTimeoutId)
            }
          },
        })
        const headers = new Headers(guardedResult.response.headers)
        headers.set('X-Bolu-Source', 'connection')
        headers.set('X-Bolu-Connection-Id', exactClaimed.connectionId)
        headers.set('X-Bolu-Model', adapterConfig.model)

        const startedAt = Date.now()

        const bodyStream = guardedResult.response.body
          ? wrapStreamForFirstTokenBoundary(
              guardedResult.response.body,
              () => {
                recordAiSuccess(adminClient, exactClaimed.connectionId, adapterConfig.model).catch((err) => {
                  console.error('[bolu-chat] recordAiSuccess error:', err)
                })
              },
              (usage, outputText, metrics) => {
                void logBoluUsage({
                  adminClient,
                  userId: user.id,
                  userEmail: user.email ?? null,
                  tenantId: requestedTenantId,
                  conversationId: requestedConversationId,
                  providerId: adapterConfig.providerId,
                  modelId: adapterConfig.model,
                  connectionId: exactClaimed.connectionId,
                  isPaidTier: exactClaimed.isPaidTier,
                  usage,
                  outputText,
                  promptChars,
                  success: true,
                  latencyMs: Date.now() - startedAt,
                  ttftMs: metrics.ttftMs,
                  generationMs: metrics.generationMs,
                  tokensPerSecond: metrics.tokensPerSecond,
                })
              },
              guardedResult.requestStartedAt,
            )
          : null

        return new Response(bodyStream, { status: 200, headers })
      }

      const policyDecision = resolveRoutingPolicy({
        userId: user.id,
        taskType: 'invoice-chat',
        preferredModel: explicitModelId || undefined,
        allowPaid: true,
        allowCustom: true,
      })

      if (!policyDecision.ok) {
        return jsonError(policyDecision.error || 'Routing policy denied request.', 403, 'policy_denied')
      }

      const maxAttempts = Math.min(policyDecision.maxAttempts || 6, 6)
      const failoverDeadline = Date.now() + AUTO_FAILOVER_TOTAL_TIMEOUT_MS

      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (Date.now() >= failoverDeadline) break
        const allowed = policyDecision.allowedProviders.filter((p) => !excludedProviders.has(p))
        if (allowed.length === 0) break

        let claimed = await claimEligibleConnection(
          adminClient,
          {
            allowedProviders: allowed,
            targetModel: policyDecision.targetModel,
            allowPaid: policyDecision.allowPaid,
          },
          excludedConnectionIds,
        )

        // If no connection matched targetModel on attempt 0 (e.g. pool connections serve other models),
        // retry once without restricting to targetModel so healthy pool connections (OpenRouter, custom endpoints, etc.)
        // serve using their own configured default model.
        if (!claimed && attempt === 0 && policyDecision.targetModel) {
          claimed = await claimEligibleConnection(
            adminClient,
            {
              allowedProviders: allowed,
              targetModel: '*',
              allowPaid: policyDecision.allowPaid,
            },
            excludedConnectionIds,
          )
        }

        if (!claimed) break

        const resolvedModel =
          claimed.selectedModel && claimed.selectedModel !== '*'
            ? claimed.selectedModel
            : claimed.defaultModel

        const adapterConfig: AdapterConfig = {
          providerId: claimed.providerId,
          protocol: claimed.protocol === 'anthropic' ? 'anthropic' : 'openai',
          authScheme: claimed.protocol === 'anthropic' ? 'x-api-key' : 'bearer',
          baseUrl: claimed.baseUrl || undefined,
          apiKey: claimed.apiKey,
          model: resolvedModel || claimed.defaultModel,
          timeoutMs: claimed.timeoutMs
            ? Math.max(1000, Math.min(claimed.timeoutMs, failoverDeadline - Date.now()))
            : Math.min(30000, failoverDeadline - Date.now()),
        }

        await recordAiRequestStart(adminClient, claimed.connectionId, adapterConfig.model)

        let controller = new AbortController()
        let timeoutId = setTimeout(() => controller.abort(), adapterConfig.timeoutMs)

        let result: Awaited<ReturnType<typeof streamAdapterChat>>
        try {
          result = await streamAdapterChat(adapterConfig, messages, {
            maxTokens: CHAT_MAX_TOKENS,
            temperature: CHAT_TEMPERATURE,
            signal: controller.signal,
          })
        } finally {
          clearTimeout(timeoutId)
        }

        // Auto mode: retry transient failures on current connection once before switching to next candidate
        if ('diagnostics' in result) {
          const classified = classifyProviderError(
            {
              status: result.diagnostics.status,
              retryAfterHeader: result.diagnostics.retryAfterSeconds
                ? String(result.diagnostics.retryAfterSeconds)
                : null,
              error: new Error(result.diagnostics.message),
            },
            { providerId: adapterConfig.providerId, targetModel: adapterConfig.model },
          )

          if (classified.retryable && TRANSIENT_FAILOVER_CATEGORIES.has(classified.category)) {
            const backoffMs =
              Math.min(classified.retryAfterSeconds ? classified.retryAfterSeconds * 1000 : 500, 1500) +
              Math.floor(Math.random() * 150)
            await new Promise((resolve) => setTimeout(resolve, backoffMs))
            if (Date.now() >= failoverDeadline) break

            controller = new AbortController()
            timeoutId = setTimeout(() => controller.abort(), adapterConfig.timeoutMs)
            try {
              result = await streamAdapterChat(adapterConfig, messages, {
                maxTokens: CHAT_MAX_TOKENS,
                temperature: CHAT_TEMPERATURE,
                signal: controller.signal,
              })
            } finally {
              clearTimeout(timeoutId)
            }
          }
        }

        if ('diagnostics' in result) {
          lastDiagnostics = result.diagnostics
          const classified = classifyProviderError(
            {
              status: result.diagnostics.status,
              retryAfterHeader: result.diagnostics.retryAfterSeconds
                ? String(result.diagnostics.retryAfterSeconds)
                : null,
              error: new Error(result.diagnostics.message),
            },
            { providerId: adapterConfig.providerId, targetModel: adapterConfig.model },
          )

          await recordAiFailure(adminClient, {
            connectionId: claimed.connectionId,
            modelId: adapterConfig.model,
            failureCategory: classified.category,
            failureScope: classified.scope,
            httpStatus: classified.httpStatus,
            cooldownSeconds: classified.retryAfterSeconds,
            reasonSummary: classified.safeSummary,
          })

          // A failed attempt still consumes provider allowance.
          void logBoluUsage({
            adminClient,
            userId: user.id,
            userEmail: user.email ?? null,
            tenantId: requestedTenantId,
            conversationId: requestedConversationId,
            providerId: adapterConfig.providerId,
            modelId: adapterConfig.model,
            connectionId: claimed.connectionId,
            isPaidTier: claimed.isPaidTier,
            usage: null,
            outputText: '',
            promptChars,
            success: false,
            latencyMs: result.diagnostics.latencyMs,
          })

          excludedConnectionIds.push(claimed.connectionId)
          if (classified.scope === 'provider') {
            excludedProviders.add(adapterConfig.providerId)
          }

          if (classified.retryable && TRANSIENT_FAILOVER_CATEGORIES.has(classified.category)) {
            continue
          }
          break
        }

        const guardedResult = await guardPhantomDraftStream({
          first: result,
          messages,
          retry: async (retryMessages) => {
            const retryController = new AbortController()
            const retryTimeoutId = setTimeout(() => retryController.abort(), adapterConfig.timeoutMs)
            try {
              return await streamAdapterChat(adapterConfig, retryMessages, {
                maxTokens: CHAT_MAX_TOKENS,
                temperature: CHAT_TEMPERATURE,
                signal: retryController.signal,
              })
            } finally {
              clearTimeout(retryTimeoutId)
            }
          },
        })
        const headers = new Headers(guardedResult.response.headers)
        headers.set('X-Bolu-Source', 'connection')
        headers.set('X-Bolu-Connection-Id', claimed.connectionId)
        headers.set('X-Bolu-Model', adapterConfig.model)
        if (attempt > 0) {
          headers.set('X-Bolu-Fallback', 'true')
        }

        const startedAt = Date.now()

        const bodyStream = guardedResult.response.body
          ? wrapStreamForFirstTokenBoundary(
              guardedResult.response.body,
              () => {
                recordAiSuccess(adminClient, claimed.connectionId, adapterConfig.model).catch((err) => {
                  console.error('[bolu-chat] recordAiSuccess error:', err)
                })
              },
              (usage, outputText, metrics) => {
                void logBoluUsage({
                  adminClient,
                  userId: user.id,
                  userEmail: user.email ?? null,
                  tenantId: requestedTenantId,
                  conversationId: requestedConversationId,
                  providerId: adapterConfig.providerId,
                  modelId: adapterConfig.model,
                  connectionId: claimed.connectionId,
                  isPaidTier: claimed.isPaidTier,
                  usage,
                  outputText,
                  promptChars,
                  success: true,
                  latencyMs: Date.now() - startedAt,
                  ttftMs: metrics.ttftMs,
                  generationMs: metrics.generationMs,
                  tokensPerSecond: metrics.tokensPerSecond,
                })
              },
              guardedResult.requestStartedAt,
            )
          : null

        return new Response(bodyStream, { status: 200, headers })
      }

      if (lastDiagnostics) {
        return diagnosticsToError(lastDiagnostics)
      }

      return jsonError(
        'No eligible Bolu AI provider connection is currently available in the active pool. A platform administrator must configure or enable connections in Settings, or wait for cooldowns to expire.',
        503,
        'provider_pool_exhausted',
      )
    } catch (err) {
      const classified = classifyAppError(err)
      console.error('[bolu-chat] Runtime execution failed:', err instanceof Error ? err.message : err)
      return jsonError(classified.message, classified.retryable ? 503 : 500, classified.code)
    }
  }

  // Non-production test & mock mode ONLY
  const isProduction = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production'
  const envConfig = getBoluProviderConfig(process.env)

  if (envConfig.mode === 'mock') {
    if (isProduction) {
      return jsonError('Mock mode is disabled in production environments.', 503, 'unconfigured')
    }
    return mockResponse(validation.messages)
  }

  return jsonError(
    'Bolu provider infrastructure is not configured. Server environment is missing Supabase service configuration.',
    503,
    'unconfigured',
  )
}
