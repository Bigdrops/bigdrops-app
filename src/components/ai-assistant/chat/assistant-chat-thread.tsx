import { useState, type ReactNode, type RefObject, type UIEvent } from 'react'
import { AlertCircle, ArrowDown, Pause, Pencil, Play, RefreshCw, Sparkles, Square, Volume2 } from 'lucide-react'

import { ProposalCardView, StatusRow } from './assistant-chat-parts'
import { AssistantMarkdown } from './assistant-chat-markdown'
import { CopyButton } from './assistant-chat-copy-button'
import { IconAction } from './assistant-chat-icon-action'
import { MessageWarnings, readMessageWarnings } from './assistant-chat-warnings'
import { AssistantAttachments, readMessageAttachments } from './assistant-chat-attachments'
import { BoluOrbIdentity, BoluOrbInline } from './bolu-thinking-orb'
import { getConversationStarters } from '@/lib/ai-assistant/bolu-suggestions'
import type { ClerkState, ProductionBoluMessage, ThreadNarrationControls } from './types'
import type {
  BoluClientCreateInput,
  BoluClientCreationOutcome,
  BoluClientMatch,
  BoluClientSearchResult,
} from '@/lib/ai-assistant/bolu-data'

/**
 * Formats completion timestamp and generation duration for subordinate display beneath completed turns.
 * Returns null if metadata or required duration/completion timestamps are missing.
 * e.g., "20:48 · 2.4s"
 */
export function formatResponseTiming(metadata?: Record<string, unknown> | null): string | null {
  if (!metadata) return null
  const durationMs = typeof metadata.durationMs === 'number' ? metadata.durationMs : null
  const completedAt = typeof metadata.completedAt === 'string' ? metadata.completedAt : null
  if (durationMs == null || !completedAt) return null

  try {
    const date = new Date(completedAt)
    if (isNaN(date.getTime())) return null
    const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
    const durationSec = (durationMs / 1000).toFixed(1)
    return `${timeStr} · ${durationSec}s`
  } catch {
    return null
  }
}

function stripOperationFences(text: string): string {
  const operationMarker = /bolu_operation|operationType/i
  const keyMarker = /"bolu_operation"|"operationType"/

  // Closed fences: drop only operation payloads; keep legitimate code fences.
  let cleaned = text.replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (block: string, info: string, content: string) => {
    if (operationMarker.test(info) || keyMarker.test(content)) return ''
    return block
  })

  // Unclosed fence: fail closed when the remainder looks like an operation
  // payload, so raw operation fragments never render as fallback content.
  const unclosedAt = cleaned.indexOf('```')
  if (unclosedAt !== -1) {
    const remainder = cleaned.slice(unclosedAt)
    if (operationMarker.test(remainder) || /```[^\n]*\n?\s*\{/.test(remainder)) {
      cleaned = cleaned.slice(0, unclosedAt)
    }
  }
  return cleaned
}

function stripRawOperationObjects(text: string): string {
  const operationKey = /"bolu_operation"|"operationType"/
  let result = ''
  let cursor = 0
  while (cursor < text.length) {
    const brace = text.indexOf('{', cursor)
    if (brace === -1) {
      result += text.slice(cursor)
      break
    }
    let depth = 0
    let inString = false
    let escaped = false
    let end = -1
    for (let index = brace; index < text.length; index++) {
      const char = text[index]
      if (inString) {
        if (escaped) escaped = false
        else if (char === '\\') escaped = true
        else if (char === '"') inString = false
        continue
      }
      if (char === '"') {
        inString = true
        continue
      }
      if (char === '{') depth++
      else if (char === '}') {
        depth--
        if (depth === 0) {
          end = index + 1
          break
        }
      }
    }
    const candidate = end !== -1 ? text.slice(brace, end) : text.slice(brace)
    const head = candidate.slice(0, 4000)
    if (!operationKey.test(head)) {
      result += text.slice(cursor, brace + 1)
      cursor = brace + 1
      continue
    }
    // Drop the operation object. An unparseable/unclosed object drops to the
    // end of the text (fail closed) instead of leaking raw fragments.
    result += text.slice(cursor, brace)
    if (end === -1) {
      cursor = text.length
      break
    }
    cursor = end
  }
  return result
}

/**
 * Strips raw bolu_operation JSON blocks and removes em-dashes from user-facing assistant prose.
 * The structured ProposalCardView renders the operation visually; raw JSON envelopes
 * must never leak into the chat bubbles. Safe explanatory prose that only mentions
 * bolu_operation or operationType is preserved.
 */
export function cleanAssistantProse(text: string): string {
  if (!text) return ''

  let cleaned = stripOperationFences(text)
  cleaned = stripRawOperationObjects(cleaned)

  // Replace any em-dashes (—) or en-dashes with standard hyphen or clean punctuation
  cleaned = cleaned.replace(/—/g, ' - ').replace(/–/g, '-')

  // Clean up multiple blank lines and trim
  return cleaned.replace(/\n{3,}/g, '\n\n').trim()
}

export function AssistantThread({
  messages,
  busy,
  isStreaming = false,
  clerkState,
  tone = 'light',
  showJump,
  logRef,
  onScroll,
  onJump,
  onSend,
  onApproveGate1,
  onRejectGate1,
  onConfirmGate2,
  onCancelGate2,
  onSearchClients,
  onSelectClient,
  onCreateClient,
  onReturnToReview,
  pendingDecisionCount = 0,
  onReopenDecisions,
  onStopPending,
  onEditMessage,
  onRegenerateMessage,
  narration,
  suggestions = [],
  confirmationSlot,
}: {
  messages: ProductionBoluMessage[]
  busy: boolean
  isStreaming?: boolean
  clerkState: ClerkState
  tone?: 'light' | 'dark'
  showJump: boolean
  logRef: RefObject<HTMLDivElement | null>
  onScroll: (event: UIEvent<HTMLDivElement>) => void
  onJump: () => void
  onSend: (text: string) => void
  onApproveGate1?: (opId: string) => void
  onRejectGate1?: (opId: string) => void
  onConfirmGate2?: (opId: string) => void
  onCancelGate2?: (opId: string) => void
  onSearchClients?: (opId: string, term: string) => Promise<BoluClientSearchResult>
  onSelectClient?: (opId: string, client: BoluClientMatch) => void | Promise<unknown>
  onCreateClient?: (
    opId: string,
    input: BoluClientCreateInput,
  ) => Promise<BoluClientCreationOutcome>
  /** Reopens Gate 1 review; the earlier approval no longer authorizes a save. */
  onReturnToReview?: (opId: string) => void | Promise<unknown>
  pendingDecisionCount?: number
  onReopenDecisions?: (opId: string) => void
  /** Stops the pending request/switch before the first assistant token arrives. */
  onStopPending?: () => void
  onEditMessage?: (message: ProductionBoluMessage) => void
  onRegenerateMessage?: (message: ProductionBoluMessage) => void
  narration: ThreadNarrationControls
  suggestions?: string[]
  confirmationSlot?: ReactNode
}) {
  const [readerAway, setReaderAway] = useState(false)

  function handleScroll(event: UIEvent<HTMLDivElement>) {
    const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
    setReaderAway(scrollHeight - scrollTop - clientHeight > 48)
    onScroll(event)
  }

  const defaultSuggestions = suggestions.length > 0 ? suggestions : getConversationStarters()

  return (
    <div className="ac-stream">
      <div
        className="ac-log"
        ref={logRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-busy={busy}
        onScroll={handleScroll}
      >
        {messages.length === 0 ? (
          <div className="ac-empty">
            <div className="ac-empty-clerk-slot flex items-center justify-center">
              <BoluOrbIdentity
                state={clerkState}
                tone={tone}
                paused={false}
              />
            </div>
            <p className="ac-empty-title">Hello! I’m Bolu, your BOUXRE business operations assistant</p>
            <p className="ac-empty-copy">
              I help you manage business documents, draft invoices and quotations, check customer balances, and track outstanding payments. Select an action below or describe what you need.
            </p>
            <div className="flex flex-col sm:flex-row flex-wrap justify-center items-center gap-2 mt-5 w-full max-w-lg">
              {defaultSuggestions.map((sug, idx) => (
                <button
                  key={idx}
                  type="button"
                  className="ac-suggest text-left sm:text-center flex items-center justify-center gap-2 max-w-full"
                  onClick={() => onSend(sug)}
                >
                  <Sparkles className="size-3.5 shrink-0 text-[var(--ac-accent)]" aria-hidden="true" />
                  {/* Phone: wrap to two lines so starters stay readable.
                      sm and up: single-line ellipsis inside the chip rail. */}
                  <span className="min-w-0 leading-snug sm:truncate">{sug}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {messages.map((message, index) => {
          const latest = index === messages.length - 1
          const isUser = message.role === 'user'

          if (isUser) {
            // A turn still being persisted has no row to edit or copy yet.
            const isOptimistic = message.metadata?.optimistic === true
            return (
              <div key={message.id} className="ac-row ac-row--user">
                <div className="ac-user-block">
                  <p className="ac-bubble">{message.content}</p>
                  {/* User messages: Edit and Copy only, icon-only. */}
                  {isOptimistic ? null : (
                    <div className="ac-actions ac-actions--user">
                      <IconAction
                        icon={Pencil}
                        label="Edit message"
                        onClick={() => onEditMessage?.(message)}
                        disabled={busy}
                      />
                      <CopyButton value={message.content} label="Copy" ariaLabel="Copy message" iconOnly />
                    </div>
                  )}
                </div>
              </div>
            )
          }

          const prose = cleanAssistantProse(message.content)
          const attachments = readMessageAttachments(message.metadata)

          const isFailed = message.status === 'failed'
          const isStopped = message.status === 'stopped'
          const isCompleted = message.status === 'completed'
          const isStreamingStatus = message.status === 'streaming'

          // Interrupted turn: partial tokens exist on a failed turn
          const isInterrupted = isFailed && Boolean(
            message.metadata?.isInterrupted ||
            (prose && !message.content.startsWith('Bolu could not complete this request'))
          )

          const timingLabel = isCompleted ? formatResponseTiming(message.metadata) : null
          const canCopy = (isCompleted || isStopped || isInterrupted) && prose.trim().length > 0
          const errorReason = typeof message.metadata?.error === 'string'
            ? message.metadata.error
            : (message.content.startsWith('Bolu could not complete this request:')
                ? message.content.replace(/^Bolu could not complete this request:\s*/, '')
                : 'Inference request disconnected before completion.')

          const isThisSpeaking = narration.messageId === message.id && narration.status === 'speaking'
          const isThisPaused = narration.messageId === message.id && narration.status === 'paused'
          const narrationBlocked = !narration.supported || !narration.enabled
          const narrationHint = !narration.supported
            ? 'Narration is not available on this device'
            : !narration.enabled
              ? 'Narration is turned off in settings'
              : 'Read response aloud'

          return (
            <div key={message.id} className="ac-turn">
              <div className="ac-turn-avatar flex items-center justify-center size-7 rounded-full bg-[var(--ac-muted-surface)] border border-[var(--ac-line)] shrink-0">
                {latest && clerkState !== 'idle' ? (
                  <BoluOrbInline
                    state={clerkState}
                    tone={tone}
                    paused={false}
                  />
                ) : (
                  <Sparkles className="size-3.5 text-[var(--ac-accent)]" aria-hidden="true" />
                )}
              </div>
              <div className="ac-turn-body">
                {/* Streaming placeholder with orb */}
                {message.status === 'streaming' && !prose && !message.proposal ? (
                  <div className="ac-status" data-done={false}>
                    <span className="ac-status-icon" aria-hidden="true">
                      <BoluOrbInline
                        state={clerkState}
                        tone={tone}
                        paused={!latest}
                      />
                    </span>
                    <span>Checking business rules…</span>
                  </div>
                ) : null}

                {/* 1. Complete Failure without Usable Content */}
                {isFailed && !isInterrupted ? (
                  <div className="p-3 my-2 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-400 flex items-start justify-between gap-2.5">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <AlertCircle className="size-4 shrink-0 text-rose-500 mt-0.5" aria-hidden="true" />
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold text-rose-700 dark:text-rose-300">
                          {message.metadata?.responseIncomplete ? 'Response incomplete' : 'Request Failed'}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-relaxed break-words">{message.content || 'Inference request could not be completed.'}</p>
                      </div>
                    </div>
                    {onRegenerateMessage ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium text-[11px] transition shrink-0 active:scale-95 disabled:opacity-50"
                        onClick={() => onRegenerateMessage(message)}
                        disabled={busy}
                        aria-label="Retry failed request"
                      >
                        <RefreshCw className="size-3" aria-hidden="true" />
                        <span>Retry</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {/* 2. Assistant Prose (for completed, stopped, interrupted, and actively streaming) */}
                {(!isFailed || isInterrupted) && prose ? (
                  <div className="ac-text">
                    <AssistantMarkdown
                      text={prose}
                      streaming={isStreamingStatus}
                      caret={isStreaming && latest && isStreamingStatus}
                    />
                  </div>
                ) : null}

                {/* 3. Stopped Indicator: Visibly identifies user stopped generation */}
                {isStopped ? (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-700 dark:text-amber-300 font-medium my-1.5 select-none" aria-label="Generation stopped by user">
                    <Square className="size-2.5 shrink-0 fill-current" aria-hidden="true" />
                    <span>Generation stopped by user</span>
                  </div>
                ) : null}

                {/* 4. Interrupted Partial Output Warning Card with In-Place Retry */}
                {isInterrupted ? (
                  <div className="p-2.5 my-2 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs text-rose-600 dark:text-rose-400 flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <AlertCircle className="size-4 shrink-0 text-rose-500" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-rose-700 dark:text-rose-300 text-[11px]">Response incomplete</p>
                        <p className="text-[10px] text-rose-600/90 dark:text-rose-400/90 truncate">
                          {errorReason}
                        </p>
                      </div>
                    </div>
                    {onRegenerateMessage ? (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium text-[11px] transition shrink-0 active:scale-95 disabled:opacity-50"
                        onClick={() => onRegenerateMessage(message)}
                        disabled={busy}
                        aria-label="Retry incomplete response"
                      >
                        <RefreshCw className="size-3" aria-hidden="true" />
                        <span>Retry</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {/* Retrieved Records List */}
                {message.records && message.records.kind === 'records' && message.records.records.length > 0 ? (
                  <div className="my-2 space-y-1.5" aria-label="Retrieved business records">
                    <p className="text-[11px] font-semibold text-[var(--ac-muted)] uppercase tracking-wider">
                      Authorized Records
                    </p>
                    <div className="grid gap-1.5">
                      {message.records.records.map((rec) => (
                        <div
                          key={`${rec.kind}-${rec.id}`}
                          className="flex items-center justify-between p-2 rounded-xl border border-[var(--ac-line)] bg-[var(--ac-surface)] text-xs"
                        >
                          <span className="font-semibold text-[var(--ac-ink)]">{rec.number}</span>
                          <span className="text-[var(--ac-muted)] truncate max-w-[40%]">{rec.clientName}</span>
                          <span className="font-medium text-[var(--ac-ink)]">
                            ₦{Number(rec.total || 0).toLocaleString('en-NG')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Two-Gate Proposal Card */}
                {message.proposal ? (
                  <div className="ac-cards my-2">
                    <ProposalCardView
                      proposal={message.proposal}
                      onApproveGate1={() => onApproveGate1?.(message.proposal!.opId)}
                      onRejectGate1={() => onRejectGate1?.(message.proposal!.opId)}
                      onConfirmGate2={() => onConfirmGate2?.(message.proposal!.opId)}
                      onCancelGate2={() => onCancelGate2?.(message.proposal!.opId)}
                      onSearchClients={
                        onSearchClients
                          ? (term) => onSearchClients(message.proposal!.opId, term)
                          : undefined
                      }
                      onSelectClient={
                        onSelectClient
                          ? (client) => onSelectClient(message.proposal!.opId, client)
                          : undefined
                      }
                      onCreateClient={
                        onCreateClient
                          ? (input) => onCreateClient(message.proposal!.opId, input)
                          : undefined
                      }
                      onReturnToReview={
                        onReturnToReview
                          ? () => onReturnToReview(message.proposal!.opId)
                          : undefined
                      }
                      pendingDecisionCount={
                        message.proposal.status === 'pending_approval' ? pendingDecisionCount : 0
                      }
                      onReopenDecisions={
                        onReopenDecisions ? () => onReopenDecisions(message.proposal!.opId) : undefined
                      }
                    />
                  </div>
                ) : null}

                {/* Executor warnings, verbatim, associated with this execution message */}
                {(() => {
                  const warnings = readMessageWarnings(message.metadata)
                  return warnings.length > 0 ? <MessageWarnings warnings={warnings} /> : null
                })()}

                {/* Typed attachments only — no derived or invented files */}
                <AssistantAttachments attachments={attachments} />

                {/* Response action row: Timestamp, Regenerate, Copy, Read aloud */}
                {canCopy ? (
                  <div className="ac-actions flex items-center gap-1.5 mt-2">
                    {timingLabel ? (
                      <span
                        className="text-[10px] text-[var(--ac-muted)] tracking-tight select-none mr-1 font-medium tabular-nums"
                        title={
                          message.metadata?.isServerTelemetry
                            ? (message.metadata?.ttftMs != null
                                ? `Server telemetry: ${message.metadata.durationMs}ms (TTFT ${message.metadata.ttftMs}ms)`
                                : `Server telemetry: ${message.metadata.durationMs}ms`)
                            : (message.metadata?.durationMs != null
                                ? `Client round-trip: ${message.metadata.durationMs}ms (fallback)`
                                : undefined)
                        }
                      >
                        {timingLabel}
                      </span>
                    ) : null}
                    {onRegenerateMessage && (isCompleted || isStopped) ? (
                      <IconAction
                        icon={RefreshCw}
                        label="Regenerate response"
                        onClick={() => onRegenerateMessage(message)}
                        disabled={busy}
                      />
                    ) : null}
                    <CopyButton value={prose} label="Copy" ariaLabel="Copy response" iconOnly />
                    {isThisSpeaking || isThisPaused ? (
                      <>
                        <IconAction
                          icon={isThisPaused ? Play : Pause}
                          label={isThisPaused ? 'Resume reading' : 'Pause reading'}
                          onClick={isThisPaused ? narration.onResume : narration.onPause}
                        />
                        <IconAction icon={Square} label="Stop reading" onClick={narration.onStop} />
                      </>
                    ) : (
                      <IconAction
                        icon={Volume2}
                        label="Read response aloud"
                        title={narrationHint}
                        onClick={() => narration.onSpeak(message, prose)}
                        disabled={narrationBlocked}
                        active={narration.messageId === message.id && narration.status === 'completed'}
                      />
                    )}
                    {narration.messageId === message.id && narration.error ? (
                      <span className="ac-sr" role="status" aria-live="polite">
                        {narration.error}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          )
        })}

        {/* Pending state between submit and the first streamed assistant turn. */}
        {clerkState !== 'idle' && messages.length > 0 && messages[messages.length - 1].role === 'user' ? (
          <div className="ac-turn">
            <div className="ac-turn-avatar flex items-center justify-center size-7 rounded-full bg-[var(--ac-muted-surface)] border border-[var(--ac-line)] shrink-0">
              <BoluOrbInline state={clerkState} tone={tone} paused={false} />
            </div>
            <div className="ac-turn-body flex items-center gap-2">
              <div className="ac-status" data-done={false}>
                <span>Preparing your request…</span>
              </div>
              {onStopPending ? (
                <button
                  type="button"
                  onClick={onStopPending}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[var(--ac-line)] bg-[var(--ac-surface)] text-[11px] font-medium text-[var(--ac-ink)] hover:border-[var(--ac-accent)] transition active:scale-95"
                  aria-label="Stop this request"
                >
                  <Square className="size-2.5 fill-current" aria-hidden="true" />
                  <span>Stop</span>
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        {confirmationSlot}
      </div>

      {showJump || readerAway ? (
        <button
          type="button"
          className="ac-jump"
          onClick={onJump}
          aria-label="Jump to latest messages"
        >
          <ArrowDown className="size-3.5" aria-hidden="true" />
          <span>Jump to latest</span>
          {busy ? <span className="ac-jump-live" aria-label="New activity streaming">Live</span> : null}
        </button>
      ) : null}
    </div>
  )
}
