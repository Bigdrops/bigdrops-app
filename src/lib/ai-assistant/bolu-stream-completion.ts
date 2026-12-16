/**
 * bolu-stream-completion.ts — normalized internal stream-completion signals.
 *
 * This module is pure so it can run on the server (provider adapters and the
 * chat route stream wrapper) and in the browser (SSE parser and client
 * transport). A provider `[DONE]` marker or a transform ending is never a
 * completion by itself: only a normalized finish signal is.
 */

export type BoluCompletionStatus = 'complete' | 'incomplete' | 'failed'

export type BoluCompletionReason =
  | 'finish_signal'
  | 'length_limit'
  | 'content_filter'
  | 'unrecognized_finish_reason'
  | 'upstream_timeout'
  | 'wrapper_timeout'
  | 'premature_eof'
  | 'transform_ended_without_finish'
  | 'unverified_finish'
  | 'provider_error'
  | 'client_disconnect'

export interface BoluStreamCompletion {
  status: BoluCompletionStatus
  reason: BoluCompletionReason | string
  finishReason?: string | null
  protocol?: 'openai' | 'anthropic' | null
}

const CLEAN_FINISH_REASONS = new Set([
  'stop',
  'end_turn',
  'stop_sequence',
  'eos',
  'complete',
])

const LENGTH_FINISH_REASONS = new Set(['length', 'max_tokens', 'max_output_tokens'])

const FILTERED_FINISH_REASONS = new Set(['content_filter', 'refusal', 'safety'])

/**
 * Normalizes one provider finish reason into the shared completion result.
 * Unknown or missing reasons fail closed: they are not treated as complete.
 */
export function normalizeProviderFinishReason(
  protocol: 'openai' | 'anthropic',
  finishReason: string | null | undefined,
): BoluStreamCompletion {
  const reason = typeof finishReason === 'string' ? finishReason.trim() : ''
  if (!reason) {
    return {
      status: 'incomplete',
      reason: 'transform_ended_without_finish',
      finishReason: null,
      protocol,
    }
  }
  const lower = reason.toLowerCase()
  if (CLEAN_FINISH_REASONS.has(lower)) {
    return { status: 'complete', reason: 'finish_signal', finishReason: reason, protocol }
  }
  if (LENGTH_FINISH_REASONS.has(lower)) {
    return { status: 'incomplete', reason: 'length_limit', finishReason: reason, protocol }
  }
  if (FILTERED_FINISH_REASONS.has(lower)) {
    return { status: 'incomplete', reason: 'content_filter', finishReason: reason, protocol }
  }
  return {
    status: 'incomplete',
    reason: 'unrecognized_finish_reason',
    finishReason: reason,
    protocol,
  }
}

/** True when an error is a timeout/abort from an upstream stream read. */
export function isBoluTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  return err.name === 'AbortError' || err.name === 'TimeoutError' || /timed?\s*out/i.test(err.message)
}

/** One SSE data line carrying the normalized completion record, or null. */
export function parseBoluCompletionSseLine(line: string): BoluStreamCompletion | null {
  const trimmed = String(line ?? '').trim()
  if (!trimmed.startsWith('data:')) return null
  const payload = trimmed.slice(5).trim()
  if (!payload || payload === '[DONE]') return null
  try {
    const parsed = JSON.parse(payload) as { bolu_completion?: unknown }
    const record = parsed?.bolu_completion
    if (!record || typeof record !== 'object') return null
    const value = record as Record<string, unknown>
    if (value.status !== 'complete' && value.status !== 'incomplete' && value.status !== 'failed') {
      return null
    }
    return {
      status: value.status,
      reason: typeof value.reason === 'string' && value.reason ? value.reason : 'unverified_finish',
      finishReason: typeof value.finishReason === 'string' ? value.finishReason : null,
      ...(value.protocol === 'openai' || value.protocol === 'anthropic'
        ? { protocol: value.protocol }
        : {}),
    }
  } catch {
    return null
  }
}

/** Encodes the normalized completion record as one SSE data event. */
export function encodeBoluCompletionEvent(completion: BoluStreamCompletion): string {
  return `data: ${JSON.stringify({ bolu_completion: completion })}\n\n`
}
