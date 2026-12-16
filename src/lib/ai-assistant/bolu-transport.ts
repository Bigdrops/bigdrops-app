import type { BoluProviderMessage } from './bolu-provider'
import { createSseParserState, feedSseChunk, flushSseBuffer } from './protocol'
import type { CandidateAlternative } from './routing/bolu-alternative-discovery'
import { BoluIncompleteResponseError, ModelUnavailableError } from './bolu-transport-errors'
import { getBoluAccessToken, refreshBoluSessionOnce } from './bolu-session-refresh'

export interface BoluTimingMetrics {
  completedAt: string
  durationMs: number
  ttftMs?: number | null
  isServerTelemetry: boolean
  source: 'server' | 'client_fallback'
}

export { ModelUnavailableError }

export async function sendBoluProviderRequest(params: {
  messages: BoluProviderMessage[]
  contextFacts?: string
  connectionId?: string | null
  modelId?: string | null
  tenantId?: string | null
  conversationId?: string | null
  signal?: AbortSignal
  onDelta?: (delta: string) => void
  onResponseHeaders?: (headers: { connectionId: string | null; model: string | null; isFallback: boolean }) => void
}): Promise<{
  text: string
  resolvedConnectionId: string | null
  resolvedModel: string | null
  isFallback: boolean
  completion?: import('./bolu-stream-completion').BoluStreamCompletion
  metrics?: BoluTimingMetrics
}> {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const apiBase = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '')
  const url = `${apiBase}/api/bolu-chat`

  // The body is built once. A 401 retry reuses it, so the same turn id and its
  // single user message are sent again instead of a new one being appended.
  // Backend turnId dedup is best-effort and per instance, so a network drop is
  // still never auto-retried: a replay could duplicate a document mutation.
  // The manual Retry button handles that case in the UI with a fresh turn id.
  const turnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  const body = JSON.stringify({
    turnId,
    messages: params.messages,
    contextFacts: params.contextFacts ?? '',
    connectionId: params.connectionId ?? undefined,
    modelId: params.modelId ?? undefined,
    tenantId: params.tenantId ?? undefined,
    conversationId: params.conversationId ?? undefined,
  })
  const buildInit = (accessToken: string): RequestInit => ({
    method: 'POST',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body,
    signal: params.signal,
  })

  // Token is read at call time. getSession() refreshes an expired session.
  const accessToken = await getBoluAccessToken()
  if (!accessToken) throw new Error('Sign in to use Bolu.')

  let response = await fetch(url, buildInit(accessToken))

  if (response.status === 401) {
    const refreshedToken = await refreshBoluSessionOnce()
    if (refreshedToken) {
      response = await fetch(url, buildInit(refreshedToken))
      console.warn(`[Bolu] retry reason=401 result=${response.ok ? 'succeeded' : 'failed'}`)
    }
    // A null token means the refresh failed. Fall through to the existing
    // non-ok error below rather than resend the expired token.
  }

  if (!response.ok) {
    const result = (await response.json().catch(() => null)) as {
      error?: string
      code?: string
      failedConnectionId?: string
      failedModelId?: string
      alternatives?: CandidateAlternative[]
    } | null

    if (response.status === 409 && result?.code === 'MODEL_UNAVAILABLE' && Array.isArray(result?.alternatives)) {
      throw new ModelUnavailableError(
        result.error || 'The selected AI model is currently unavailable.',
        result.alternatives,
        result.failedConnectionId,
        result.failedModelId,
      )
    }

    throw new Error(result?.error || 'Bolu is not available right now.')
  }

  const resolvedConnectionId = response.headers.get('X-Bolu-Connection-Id')
  const resolvedModel = response.headers.get('X-Bolu-Model')
  const isFallback = response.headers.get('X-Bolu-Fallback') === 'true'

  if (params.onResponseHeaders) {
    params.onResponseHeaders({
      connectionId: resolvedConnectionId,
      model: resolvedModel,
      isFallback,
    })
  }

  const reader = response.body?.getReader()
  if (!reader) throw new Error('Bolu returned no response stream.')
  const decoder = new TextDecoder()
  const parserState = createSseParserState()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const chunk = decoder.decode(value, { stream: true })
      feedSseChunk(parserState, chunk, params.onDelta)
      if (parserState.isDone) {
        break
      }
    }
    flushSseBuffer(parserState, params.onDelta)
  } finally {
    try {
      reader.releaseLock()
    } catch {}
  }
  const text = parserState.text
  if (!text.trim()) throw new Error('Bolu returned an empty response.')

  // [DONE] alone, a missing completion record, or an interrupted server stream
  // is never a successful completion. The caller preserves the partial text.
  const completion = parserState.completion
  if (!completion || completion.status !== 'complete') {
    throw new BoluIncompleteResponseError(
      completion ?? { status: 'incomplete', reason: 'unverified_finish', finishReason: null },
    )
  }

  const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const fallbackDurationMs = Math.max(1, Math.round(endMs - startMs))
  const metrics: BoluTimingMetrics = parserState.serverMetrics
    ? {
        completedAt: parserState.serverMetrics.completedAt,
        durationMs: parserState.serverMetrics.durationMs,
        ttftMs: parserState.serverMetrics.ttftMs ?? null,
        isServerTelemetry: true,
        source: 'server',
      }
    : {
        completedAt: new Date().toISOString(),
        durationMs: fallbackDurationMs,
        ttftMs: null,
        isServerTelemetry: false,
        source: 'client_fallback',
      }

  return { text, resolvedConnectionId, resolvedModel, isFallback, completion, metrics }
}
