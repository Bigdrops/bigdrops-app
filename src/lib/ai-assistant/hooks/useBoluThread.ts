/**
 * useBoluThread.ts — Active Chat Stream & Two-Gate Approval Hook for Bolu
 *
 * Manages active conversation message streams, live SSE delta accumulation with
 * render-throttled batching, ClerkState transitions, and Two-Gate proposal
 * lifecycle tracking against the Supabase `public.bolu_messages` table.
 */

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/supabase'
import {
  configureSendQueueScope,
  enqueueSend,
  markSendFailed,
  markSendSending,
  removeSend,
} from '../bolu-send-queue'
import { useBoluSendQueue } from './useBoluSendQueue'
import { feedback } from '@/lib/feedback'
import { EntityContext } from '@/lib/tenant/entityContext'
import { type TenantClient } from '@/lib/tenantClient'
import { isGenericTitle, deriveConversationTitle } from '../bolu-titles'
import type { IndraTableRow } from '../attachments/tableRows'
import { createBoluMessage } from '../bolu-reducer'
import {
  applyProposalFieldPatch,
  buildDocumentCreateProposal,
  decideBoluCommercialRecommendation,
  formatDeterministicDraftSummary,
  isProposalStale,
  summarizeProposalDraftItems,
  withClarificationAnswer,
  withClientResolution,
  withProposalClient,
  type BoluDocumentCreateProposal,
  type BoluInvoiceCreatePayload,
  type BoluProposal,
} from '../bolu-operations'
import {
  clearProposalApprovals,
  ensureProposalIntegrity,
  hasValidGate1Approval,
  proposalContentMatches,
  recordGate2Confirmation,
} from '../bolu-proposal-integrity'
import type { BoluOperationExecutionResult } from '../bolu-document-service'
import { gateTwoExecutionMessage } from '../bolu-gate2-result'
import { markBoluTurnsSuperseded, resolveBoluFacts, runBoluGeneration } from '../bolu-generation'
import { isBoluProposalConsent } from '../bolu-commercial-state'
import { editBoluUserMessage, regenerateBoluResponse, type BoluThreadActionContext } from '../bolu-thread-actions'
import {
  createBoluClient,
  readBoluClient,
  searchBoluClients,
  type BoluClientCreateInput,
  type BoluClientMatch,
  type BoluClientSearchResult,
  type BoluFactResult,
  type BoluReadAuthorization,
} from '../bolu-data'
import { buildBoluPageContext, type BoluPageContext } from '../bolu-context'
import {
  mapRowToMessage, MESSAGE_COLUMNS, type BoluClarificationAnswer, type BoluClientCreationResult,
  type ClerkState, type ProductionBoluMessage, type RawMessageRow, type UseBoluThreadOptions,
  type UseBoluThreadReturn,
} from './types'

export type { ClerkState, ProductionBoluMessage, UseBoluThreadOptions, UseBoluThreadReturn }

/** Result of one send attempt; `userMessagePersisted` tells a retry from a duplicate. */
type SubmitOutcome = {
  ok: boolean
  userMessagePersisted: boolean
}

/**
 * Gate 1 tokens are held client-side but are signed server-side. Storing them
 * in sessionStorage survives a reload without making them forgeable.
 */
const APPROVAL_TOKEN_PREFIX = 'bolu-gate1-token'
const approvalTokenMemory = new Map<string, string>()

function approvalTokenKey(messageId: string, proposal: BoluProposal): string {
  return `${APPROVAL_TOKEN_PREFIX}:${messageId}:${proposal.proposalVersion ?? 0}:${proposal.contentHash ?? ''}`
}

function storeApprovalToken(messageId: string, proposal: BoluProposal, token: string): void {
  const key = approvalTokenKey(messageId, proposal)
  approvalTokenMemory.set(key, token)
  try {
    window.sessionStorage.setItem(key, token)
  } catch {
    // The in-memory copy keeps this session usable; Gate 2 fails closed after reload.
  }
}

function readApprovalToken(messageId: string, proposal: BoluProposal): string | null {
  const key = approvalTokenKey(messageId, proposal)
  try {
    const stored = window.sessionStorage.getItem(key)
    if (stored) return stored
  } catch {
    // Fall through to memory.
  }
  return approvalTokenMemory.get(key) ?? null
}

function clearApprovalTokens(messageId: string): void {
  const prefix = `${APPROVAL_TOKEN_PREFIX}:${messageId}:`
  for (const key of [...approvalTokenMemory.keys()]) {
    if (key.startsWith(prefix)) approvalTokenMemory.delete(key)
  }
  try {
    for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
      const key = window.sessionStorage.key(i)
      if (key?.startsWith(prefix)) window.sessionStorage.removeItem(key)
    }
  } catch {
    // Nothing to clear.
  }
}

export function useBoluThread(options: UseBoluThreadOptions): UseBoluThreadReturn {
  const entityCtx = useContext(EntityContext)
  const resolvedTenantId = options.tenantId ?? entityCtx?.entity?.id ?? null
  const resolvedEntityId = options.entityId ?? entityCtx?.entity?.id ?? null
  const resolvedTenantClient = options.tenantClient ?? (entityCtx?.tenantClient as TenantClient | undefined)

  const { items: queuedSends, isOnline } = useBoluSendQueue()
  const flushingSendRef = useRef(false)
  const sendInFlightRef = useRef(false)
  // Set by Stop: a pending send/resubmit checks it before starting generation.
  const stopRequestedRef = useRef(false)

  const [messages, setMessages] = useState<ProductionBoluMessage[]>([])
  const [pendingUserMessage, setPendingUserMessage] = useState<ProductionBoluMessage | null>(null)
  const [clerkState, setClerkState] = useState<ClerkState>('idle')
  const [isStreaming, setIsStreaming] = useState<boolean>(false)
  const [streamingContent, setStreamingContent] = useState<string>('')
  const [activeProposal, setActiveProposal] = useState<BoluProposal | null>(null)
  const [activeProposalMessageId, setActiveProposalMessageId] = useState<string | null>(null)
  const [gate1HighlightOpId, setGate1HighlightOpId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const streamingBufferRef = useRef<string>('')
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)

  const defaultPageContext = useMemo(
    () => options.pageContext ?? buildBoluPageContext(window.location.pathname, 'contextual'),
    [options.pageContext],
  )
  const canRead: BoluReadAuthorization = useMemo(() => options.canRead ?? (() => true), [options.canRead])
  const conversationId = options.conversationId

  const fetchMessages = useCallback(async () => {
    if (!conversationId) {
      setMessages([])
      setActiveProposal(null)
      setActiveProposalMessageId(null)
      setClerkState('idle')
      return
    }

    try {
      const { data, error: queryError } = await (supabase.from('bolu_messages') as any)
        .select(MESSAGE_COLUMNS)
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: true })
        .limit(100)

      if (queryError) throw new Error(queryError.message)

      // Superseded turns stay in the table for history but leave the active branch.
      const rows = ((data as RawMessageRow[]) ?? [])
        .map(mapRowToMessage)
        .filter((message) => message.metadata?.superseded !== true)
      setMessages(rows)

      const lastProposalMsg = [...rows].reverse().find((m) => m.proposal)
      if (lastProposalMsg?.proposal) {
        const prop = lastProposalMsg.proposal
        if (prop.status === 'pending_approval' || prop.status === 'approved_pending_save') {
          setActiveProposal(prop)
          setActiveProposalMessageId(lastProposalMsg.id)
          // Restoring a thread with a pending proposal must not lock the
          // composer; the card is the review surface, not a lock.
          setClerkState('idle')
          return
        }
      }
      setActiveProposal(null)
      setActiveProposalMessageId(null)
      setClerkState('idle')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load conversation messages.')
    }
  }, [conversationId])

  /**
   * Reads the durable proposal row so a gate action can prove it still targets
   * the content the user is acting on. RLS scopes this to the signed-in user.
   */
  const readProposalRow = useCallback(async (messageId: string) => {
    const { data, error } = await (supabase.from('bolu_messages') as any)
      .select('id, proposal_payload, updated_at')
      .eq('id', messageId)
      .maybeSingle()
    if (error || !data) return null
    return data as { id: string; proposal_payload: BoluProposal | null; updated_at: string }
  }, [])

  /**
   * Updates a proposal row only when its stored content hash still matches the
   * version the action was based on. A zero-row update is a stale write.
   */
  const updateProposalRow = useCallback(
    async (messageId: string, next: BoluProposal, expectedHash: string): Promise<boolean> => {
      const { data, error } = await (supabase.from('bolu_messages') as any)
        .update({ proposal_payload: next, updated_at: new Date().toISOString() })
        .eq('id', messageId)
        .eq('proposal_payload->>contentHash', expectedHash)
        .select('id')
      if (error || !Array.isArray(data) || data.length !== 1) {
        setError('This proposal changed in another session. The latest version has been reloaded.')
        void fetchMessages()
        return false
      }
      return true
    },
    [fetchMessages],
  )

  useEffect(() => {
    void fetchMessages()
  }, [fetchMessages])

  // The offline queue is scoped to the active business entity so one account
  // never sees another account's unsent drafts.
  useEffect(() => {
    configureSendQueueScope(resolvedTenantId ?? 'anonymous')
  }, [resolvedTenantId])

  // Realtime subscription on bolu_messages for the active conversation
  useEffect(() => {
    if (!conversationId) return

    const channel = supabase
      .channel(`bolu_messages_${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'bolu_messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        () => {
          if (!isStreaming) {
            void fetchMessages()
          }
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [conversationId, isStreaming, fetchMessages])

  const clearError = useCallback(() => setError(null), [])

  const stopStreaming = useCallback(() => {
    // A send still resolving facts must not start generation after Stop.
    stopRequestedRef.current = true
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current)
      flushTimerRef.current = null
    }
    setIsStreaming(false)
    setClerkState('idle')
  }, [])

  /** Facts lookup shared by new turns, edited turns and regenerated turns. */
  const resolveFacts = useCallback(
    (text: string) =>
      resolveBoluFacts({
        text,
        tenantClient: resolvedTenantClient,
        pageContext: defaultPageContext,
        canRead,
      }),
    [resolvedTenantClient, defaultPageContext, canRead],
  )

  /**
   * Invalidates the turns that depended on an edited request or a regenerated
   * response. Superseded rows stay in `bolu_messages` for audit.
   */
  const supersedeDownstreamMessages = useCallback(
    (downstream: ProductionBoluMessage[]) => markBoluTurnsSuperseded(downstream),
    [],
  )

  /**
   * Runs one provider turn and persists it. `replaceAssistantId` regenerates an
   * existing assistant row in place; otherwise the turn appends a new response.
   */
  const runGeneration = useCallback(
    (params: {
      targetConversationId: string
      tenantId: string
      history: { id: string; role: 'user' | 'assistant'; content: string }[]
      userText: string
      facts: BoluFactResult | null
      replaceAssistantId?: string
      connectionId?: string | null
      modelId?: string | null
    }) =>
      runBoluGeneration({
        ...params,
        connectionId: params.connectionId !== undefined ? params.connectionId : options.connectionId,
        modelId: params.modelId !== undefined ? params.modelId : options.modelId,
        tenantClient: resolvedTenantClient,
        // A correction to the open draft updates that operation instead of
        // opening a second one.
        previousProposal: activeProposal,
        previousProposalMessageId: activeProposalMessageId,
        canRead,
        onModelUnavailable: options.onModelUnavailable,
        onResolvedModel: options.onResolvedModel,
        state: {
          setMessages,
          setStreamingContent,
          setClerkState,
          setActiveProposal,
          setActiveProposalMessageId,
          setError,
          setIsStreaming,
        },
        refs: {
          streamingBuffer: streamingBufferRef,
          flushTimer: flushTimerRef,
          abortController: abortControllerRef,
        },
      }),
    [options.connectionId, options.modelId, options.onModelUnavailable, options.onResolvedModel, resolvedTenantClient, canRead, activeProposal, activeProposalMessageId],
  )

  const submitMessageCore = useCallback(
    async (
      text: string,
      optionsOverride?: { onAccepted?: () => void },
      fromQueue = false,
    ): Promise<SubmitOutcome> => {
      const clean = text.trim()
      if (!clean) return { ok: false, userMessagePersisted: false }

      // Offline: keep the text in the durable queue instead of dropping it.
      // The queue is flushed when the connection returns.
      if (!isOnline && !fromQueue) {
        enqueueSend({ text: clean, conversationId })
        setError(null)
        optionsOverride?.onAccepted?.()
        return { ok: true, userMessagePersisted: false }
      }

      if (isStreaming || sendInFlightRef.current) return { ok: false, userMessagePersisted: false }
      // Covers the window between submit and the stream starting, so a second
      // tap or chip cannot send the same turn twice.
      sendInFlightRef.current = true
      stopRequestedRef.current = false

    // No message submission may authorize a write. A typed "yes", "confirm"
    // or "save" is ordinary conversation; Gate 2 is the explicit button only.
    // (A short consent reply to a Gate 1 proposal is handled below as Gate 1
    // approval through the existing approval path, never as a save.)

      // The turn is shown before any network work. It is an overlay, so a
      // realtime reload of the thread cannot drop it.
      setPendingUserMessage({
        id: `local-user-${Date.now()}`,
        conversationId: conversationId ?? '',
        tenantId: resolvedTenantId ?? '',
        role: 'user',
        content: clean,
        status: 'completed',
        metadata: { optimistic: true },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      setClerkState('thinking')
      setError(null)

      // Grounding lookups run while the conversation and the user turn are
      // persisted; only the provider request consumes their result.
      const factsPromise = resolveFacts(clean).catch(() => null)

      let targetConversationId = conversationId

      if (!targetConversationId) {
        if (options.onEnsureConversation) {
          try {
            targetConversationId = await options.onEnsureConversation()
          } catch (err) {
            console.warn('[useBoluThread] onEnsureConversation failed:', err)
          }
        }

        if (!targetConversationId && resolvedTenantId) {
          try {
            const { data: { session } } = await supabase.auth.getSession()
            if (session?.user) {
              const { data: createdRow, error: createError } = await (supabase.from('bolu_conversations') as any)
                .insert({
                  tenant_id: resolvedTenantId, user_id: session.user.id,
                  title: deriveConversationTitle(clean) || 'New Conversation',
                  module: defaultPageContext.origin.page || 'dashboard',
                  status: 'active', metadata: {},
                })
                .select('id').single()
              if (!createError && createdRow?.id) targetConversationId = createdRow.id
            }
          } catch (err) {
            console.warn('[useBoluThread] Auto-provision conversation failed:', err)
          }
        }
      }

      if (!targetConversationId) {
        sendInFlightRef.current = false
        setPendingUserMessage(null)
        setClerkState('idle')
        setError('Please select or create a conversation to chat.')
        return { ok: false, userMessagePersisted: false }
      }

      if (!resolvedTenantId) {
        sendInFlightRef.current = false
        setPendingUserMessage(null)
        setClerkState('idle')
        setError('No active business entity selected.')
        return { ok: false, userMessagePersisted: false }
      }

      try {
        const { data: { session } } = await supabase.auth.getSession()
        const { data: userRow, error: userError } = await (supabase.from('bolu_messages') as any)
          .insert({
            conversation_id: targetConversationId,
            tenant_id: resolvedTenantId,
            sender_id: session?.user?.id ?? null,
            role: 'user',
            content: clean,
            status: 'completed',
          })
          .select(MESSAGE_COLUMNS)
          .single()

        if (userError) throw new Error(userError.message)
        const userMsg = mapRowToMessage(userRow as RawMessageRow)
        // A realtime reload may already have the persisted row; never duplicate it.
        setMessages((prev) => (prev.some((m) => m.id === userMsg.id) ? prev : [...prev, userMsg]))
        setPendingUserMessage(null)
        optionsOverride?.onAccepted?.()

        // Gate 1 and Gate 2 are tap-only: typed "yes" / "go ahead" never auto-approves.
        // When a proposal is awaiting Gate 1, highlight the card button and remind the user to tap it.
        if (
          activeProposal &&
          (activeProposal.status === 'pending_approval' || activeProposal.status === 'approved_pending_save') &&
          isBoluProposalConsent(clean)
        ) {
          setGate1HighlightOpId(activeProposal.opId)
          const reminderText =
            activeProposal.status === 'approved_pending_save'
              ? 'Please tap Confirm & Save Document (Gate 2) on the proposal card to save.'
              : 'Please tap Approve Changes (Gate 1) on the proposal card to confirm.'
          const nowIso = new Date().toISOString()
          const reminderMsg: ProductionBoluMessage = {
            id: `tap-reminder-${Date.now()}`,
            conversationId: targetConversationId,
            tenantId: resolvedTenantId ?? '',
            role: 'assistant',
            content: reminderText,
            status: 'completed',
            createdAt: nowIso,
            updatedAt: nowIso,
          }
          setMessages((prev) => [...prev, reminderMsg])
          return { ok: true, userMessagePersisted: true }
        }

        // First message in thread: update title if currently generic
        if (messages.length === 0) {
          const derived = deriveConversationTitle(clean)
          if (!isGenericTitle(derived)) {
            void (async () => {
              try {
                const { data: conv } = await (supabase.from('bolu_conversations') as any)
                  .select('title')
                  .eq('id', targetConversationId)
                  .single()
                if (conv && isGenericTitle(conv.title)) {
                  await (supabase.from('bolu_conversations') as any)
                    .update({ title: derived, updated_at: new Date().toISOString() })
                    .eq('id', targetConversationId)
                }
              } catch (tErr) {
                console.warn('[useBoluThread] Conversation title update skipped:', tErr)
              }
            })()
          }
        }
      } catch (err) {
        sendInFlightRef.current = false
        setPendingUserMessage(null)
        setError(err instanceof Error ? err.message : 'Failed to save message.')
        setClerkState('idle')
        return { ok: false, userMessagePersisted: false }
      }

      const history = messages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({ id: m.id, role: m.role as 'user' | 'assistant', content: m.content }))

      try {
        const verifiedFacts = await factsPromise
        if (stopRequestedRef.current) {
          // Stopped while grounding: the user turn is already durable, but no
          // assistant request is issued.
          setPendingUserMessage(null)
          setClerkState('idle')
          return { ok: false, userMessagePersisted: true }
        }

        const generated = await runGeneration({
          targetConversationId,
          tenantId: resolvedTenantId,
          history,
          userText: clean,
          facts: verifiedFacts,
        })
        // The user turn is durable even when generation fails, so a retry would
        // duplicate it.
        return { ok: generated, userMessagePersisted: true }
      } finally {
        sendInFlightRef.current = false
      }
    },
    [conversationId, resolvedTenantId, isStreaming, isOnline, messages, activeProposal, options.onEnsureConversation, defaultPageContext, resolveFacts, runGeneration],
  )

  const submitMessage = useCallback(
    async (text: string, optionsOverride?: { onAccepted?: () => void }): Promise<boolean> =>
      (await submitMessageCore(text, optionsOverride)).ok,
    [submitMessageCore],
  )

  const submitMessageCoreRef = useRef(submitMessageCore)
  useEffect(() => {
    submitMessageCoreRef.current = submitMessageCore
  }, [submitMessageCore])

  // Cleared during the first render and set once `approveGate1` exists, so a
  // consent reply submitted earlier in the thread can reach the Gate 1 path
  // without a circular callback dependency.
  const approveGate1Ref = useRef<(opId?: string) => Promise<boolean>>(async () => false)

  // Flushes queued sends when the connection returns, one at a time. An item
  // leaves the queue only after its text is accepted, so a failed send keeps
  // the text for a manual retry.
  useEffect(() => {
    if (!isOnline || isStreaming || flushingSendRef.current) return
    const next = queuedSends.find(
      (item) =>
        item.status === 'queued' &&
        (item.conversationId === null || item.conversationId === conversationId),
    )
    if (!next) return

    flushingSendRef.current = true
    void (async () => {
      try {
        markSendSending(next.id)
        const outcome = await submitMessageCoreRef.current(next.text, undefined, true)
        if (outcome.ok || outcome.userMessagePersisted) {
          removeSend(next.id)
        } else {
          markSendFailed(next.id, 'Message could not be sent. Check your connection, then retry.')
        }
      } catch (err) {
        markSendFailed(
          next.id,
          err instanceof Error ? err.message : 'Message could not be sent. Check your connection, then retry.',
        )
      } finally {
        flushingSendRef.current = false
      }
    })()
  }, [isOnline, isStreaming, queuedSends, conversationId])

  /**
   * Resubmits the latest user turn against an alternative model without duplicating user message rows.
   */
  const resubmitPendingTurn = useCallback(
    async (overrideConnectionId?: string | null, overrideModelId?: string | null): Promise<boolean> => {
      if (isStreaming) return false
      stopRequestedRef.current = false
      const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user')
      if (!lastUserMessage) return false

      const targetConversationId = conversationId
      if (!targetConversationId || !resolvedTenantId) return false

      const lastIndex = messages.findIndex((m) => m.id === lastUserMessage.id)
      const history = messages
        .slice(0, lastIndex)
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => ({ id: m.id, role: m.role as 'user' | 'assistant', content: m.content }))

      setClerkState('thinking')
      clearError()

      const verifiedFacts = await resolveFacts(lastUserMessage.content)
      if (stopRequestedRef.current) {
        setClerkState('idle')
        return false
      }

      return runGeneration({
        targetConversationId,
        tenantId: resolvedTenantId,
        history,
        userText: lastUserMessage.content,
        facts: verifiedFacts,
        connectionId: overrideConnectionId,
        modelId: overrideModelId,
      })
    },
    [isStreaming, messages, conversationId, resolvedTenantId, resolveFacts, runGeneration, clearError],
  )

  const actionContext = useMemo<BoluThreadActionContext>(
    () => ({
      messages,
      conversationId,
      tenantId: resolvedTenantId,
      isStreaming,
      activeProposalMessageId,
      setMessages,
      setError,
      setClerkState,
      setActiveProposal,
      setActiveProposalMessageId,
      resolveFacts,
      runGeneration,
    }),
    [
      messages,
      conversationId,
      resolvedTenantId,
      isStreaming,
      activeProposalMessageId,
      resolveFacts,
      runGeneration,
    ],
  )

  /** Edits one user message in place and regenerates the answer. */
  const editUserMessage = useCallback(
    (messageId: string, text: string) => editBoluUserMessage(actionContext, messageId, text),
    [actionContext],
  )

  /** Regenerates one assistant response in its existing row. */
  const regenerateResponse = useCallback(
    (assistantMessageId: string) => regenerateBoluResponse(actionContext, assistantMessageId),
    [actionContext],
  )

  const approveGate1 = useCallback(
    async (opId?: string): Promise<boolean> => {
      // Resolve proposal from activeProposal or find target message in current thread
      const targetMsg = messages.find((m) => m.proposal && (!opId || m.proposal.opId === opId))
      const effectiveProposal = targetMsg?.proposal ?? activeProposal
      const effectiveMsgId = targetMsg?.id ?? activeProposalMessageId

      if (!effectiveProposal) {
        const msg = 'Could not locate the selected proposal. Please refresh the chat.'
        setError(msg)
        feedback.error('Proposal not found', { description: msg })
        return false
      }

      if (isProposalStale(effectiveProposal)) {
        const msg = 'This proposal has expired. Please create a new proposal.'
        setError(msg)
        feedback.warning('Proposal expired', { description: msg })
        return false
      }

      if (effectiveProposal.status !== 'pending_approval') {
        feedback.info('This proposal is no longer awaiting review.')
        return false
      }
      if (!summarizeProposalDraftItems(effectiveProposal).isGate1Ready) {
        const msg = 'Complete missing item prices or pending questions before approving.'
        setError(msg)
        feedback.warning('Draft incomplete', { description: msg })
        return false
      }
      if (!effectiveMsgId) {
        const msg = 'This proposal has no durable message record. Ask Bolu to prepare it again.'
        setError(msg)
        feedback.error('Approval failed', { description: msg })
        return false
      }
      if (!resolvedTenantId) {
        setError('No active business entity selected.')
        return false
      }

      try {
        const currentRow = await readProposalRow(effectiveMsgId)
        if (!currentRow || !proposalContentMatches(currentRow.proposal_payload, effectiveProposal)) {
          const msg = 'This proposal changed in another session. Review the latest version before approving.'
          setError(msg)
          feedback.warning('Proposal changed', { description: msg })
          return false
        }

        const { data: sessionData } = await supabase.auth.getSession()
        const accessToken = sessionData?.session?.access_token
        if (!accessToken) {
          setError('Sign in again to approve this proposal.')
          return false
        }

        const apiBase = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '')
        const resp = await fetch(`${apiBase}/api/bolu-approve`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            proposalMessageId: effectiveMsgId,
            tenantId: resolvedTenantId,
            entityId: resolvedEntityId,
          }),
        })

        if (!resp.ok) {
          const errData = await resp.json().catch(() => null)
          const msg = errData?.error || `Approval failed with HTTP ${resp.status}`
          setError(msg)
          feedback.error('Approval failed', { description: msg })
          return false
        }

        const data = await resp.json().catch(() => null)
        const approvedProposal = data?.proposal as BoluProposal | undefined
        const token = typeof data?.token === 'string' ? data.token : ''
        if (!approvedProposal || !token || !hasValidGate1Approval(approvedProposal)) {
          const msg = 'The server did not return a valid approval. Please try again.'
          setError(msg)
          feedback.error('Approval failed', { description: msg })
          return false
        }

        storeApprovalToken(effectiveMsgId, approvedProposal, token)
        setActiveProposal(approvedProposal)
        setActiveProposalMessageId(effectiveMsgId)
        setMessages((prev) =>
          prev.map((m) => (m.id === effectiveMsgId ? { ...m, proposal: approvedProposal } : m)),
        )
        // Gate 2 still needs the composer. `listening` is a transient clerk
        // state, not a lock, and using it here disabled chat during review.
        setClerkState('idle')
        feedback.success('Changes approved (Gate 1)', {
          description: 'Confirm Gate 2 to persist the document to business records.',
        })
        return true
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to approve proposal.'
        setError(msg)
        feedback.error('Approval failed', { description: msg })
        return false
      }
    },
    [activeProposal, activeProposalMessageId, messages, readProposalRow, resolvedTenantId, resolvedEntityId],
  )
  approveGate1Ref.current = approveGate1

  const rejectGate1 = useCallback(
    async (opId?: string): Promise<boolean> => {
      const targetMsg = messages.find((m) => m.proposal && (!opId || m.proposal.opId === opId))
      const effectiveProposal = targetMsg?.proposal ?? activeProposal
      const effectiveMsgId = targetMsg?.id ?? activeProposalMessageId

      if (!effectiveProposal) {
        feedback.error('Proposal not found')
        return false
      }

      const updatedProposal: BoluProposal = clearProposalApprovals({ ...effectiveProposal, status: 'rejected' })
      try {
        if (effectiveMsgId) {
          if (!(await updateProposalRow(effectiveMsgId, updatedProposal, effectiveProposal.contentHash ?? ''))) {
            return false
          }
        }
        setActiveProposal(null)
        setActiveProposalMessageId(null)
        if (effectiveMsgId) clearApprovalTokens(effectiveMsgId)
        setMessages((prev) => [
          ...prev.map((m) =>
            (effectiveMsgId ? m.id === effectiveMsgId : m.proposal?.opId === effectiveProposal.opId)
              ? { ...m, proposal: updatedProposal }
              : m,
          ),
          {
            id: `reject-followup-${Date.now()}`,
            conversationId: conversationId ?? '',
            tenantId: resolvedTenantId ?? '',
            role: 'assistant',
            content: 'Changes rejected. What would you like me to change—client, line items, prices, dates, or notes?',
            status: 'completed',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ])
        setClerkState('idle')
        feedback.info('Changes rejected', { description: 'Tell Bolu what you would like to change.' })
        return true
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to reject proposal.'
        setError(msg)
        feedback.error('Rejection failed', { description: msg })
        return false
      }
    },
    [activeProposal, activeProposalMessageId, messages, updateProposalRow],
  )

  /**
   * Records one wording decision on the pending proposal.
   *
   * It changes the recommendation record only: the draft keeps the supplied
   * wording until Gate 1 is approved, and a decision never authorizes a save.
   */
  const decideGate1Recommendation = useCallback(
    async (
      opId: string | undefined,
      recommendationId: string,
      decision: 'accepted' | 'kept',
    ): Promise<boolean> => {
      const targetMsg = messages.find((m) => m.proposal && (!opId || m.proposal.opId === opId))
      const effectiveProposal = targetMsg?.proposal ?? activeProposal
      const effectiveMsgId = targetMsg?.id ?? activeProposalMessageId

      if (!effectiveProposal) {
        feedback.error('Proposal not found')
        return false
      }

      const updatedProposal = decideBoluCommercialRecommendation(
        effectiveProposal,
        recommendationId,
        decision,
      )
      if (updatedProposal === effectiveProposal) return false

      try {
        if (effectiveMsgId) {
          if (!(await updateProposalRow(effectiveMsgId, updatedProposal, effectiveProposal.contentHash ?? ''))) {
            return false
          }
        }
        setActiveProposal(updatedProposal)
        if (effectiveMsgId) setActiveProposalMessageId(effectiveMsgId)
        setMessages((prev) =>
          prev.map((m) =>
            (effectiveMsgId ? m.id === effectiveMsgId : m.proposal?.opId === effectiveProposal.opId)
              ? { ...m, proposal: updatedProposal }
              : m,
          ),
        )
        return true
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to record the wording decision.'
        setError(msg)
        feedback.error('Could not record that decision', { description: msg })
        return false
      }
    },
    [activeProposal, activeProposalMessageId, messages, updateProposalRow],
  )

  const confirmGate2Save = useCallback(
    async (opId?: string): Promise<BoluOperationExecutionResult> => {
      const targetMsg = messages.find((m) => m.proposal && (!opId || m.proposal.opId === opId))
      const effectiveProposal = targetMsg?.proposal ?? activeProposal
      const effectiveMsgId = targetMsg?.id ?? activeProposalMessageId

      if (!effectiveProposal || effectiveProposal.status !== 'approved_pending_save') {
        return { success: false, error: 'No approved proposal awaiting save.' }
      }
      if (opId && effectiveProposal.opId !== opId) {
        return { success: false, error: 'Operation ID mismatch.' }
      }
      if (!hasValidGate1Approval(effectiveProposal)) {
        return {
          success: false,
          error: 'Gate 1 approval is missing or does not match this proposal version. Review it again.',
        }
      }

      // Bind this explicit save confirmation to the exact approved version.
      const confirmedProposal = recordGate2Confirmation(effectiveProposal)
      if (!confirmedProposal) {
        return {
          success: false,
          error: 'Gate 2 confirmation could not be bound to this proposal version.',
        }
      }

      // The durable row must still be the proposal the user confirmed. Writing
      // the Gate 2 record before any document write is what /api/bolu-save reads.
      if (!effectiveMsgId) {
        return { success: false, error: 'No durable proposal record was found for this save.' }
      }
      const currentRow = await readProposalRow(effectiveMsgId)
      if (!currentRow || !proposalContentMatches(currentRow.proposal_payload, effectiveProposal)) {
        return {
          success: false,
          error: 'This proposal changed in another session. Review the latest version before saving.',
        }
      }
      const { data: confirmedRows, error: confirmErr } = await (supabase.from('bolu_messages') as any)
        .update({ proposal_payload: confirmedProposal, updated_at: new Date().toISOString() })
        .eq('id', effectiveMsgId)
        .eq('updated_at', currentRow.updated_at)
        .select('id')
      if (confirmErr) {
        return { success: false, error: confirmErr.message }
      }
      if (!Array.isArray(confirmedRows) || confirmedRows.length !== 1) {
        return {
          success: false,
          error: 'This proposal changed in another session. Review the latest version before saving.',
        }
      }

      setActiveProposal(confirmedProposal)
      setMessages((prev) =>
        prev.map((m) =>
          (effectiveMsgId ? m.id === effectiveMsgId : m.proposal?.opId === confirmedProposal.opId)
            ? { ...m, proposal: confirmedProposal }
            : m,
        ),
      )
      setClerkState('thinking')

      let result: BoluOperationExecutionResult

      const { data: sessionData } = await supabase.auth.getSession()
      const accessToken = sessionData?.session?.access_token
      if (!accessToken) {
        return { success: false, error: 'Sign in again to save this document.' }
      }
      const approvalToken = readApprovalToken(effectiveMsgId, confirmedProposal)
      if (!approvalToken) {
        return { success: false, error: 'Approval token missing. Approve the proposal again before saving.' }
      }

      const advanceProposal =
        confirmedProposal.operationType === 'advance-invoice-config' ? confirmedProposal : null
      const advanceInvoice = advanceProposal ? { intent: advanceProposal.intent } : null

      /** Persists the assistant execution message carrying verbatim warnings, when any exist. */
      const persistExecutionMessage = async (execResult: BoluOperationExecutionResult) => {
        const executionMsg = gateTwoExecutionMessage({ result: execResult, advanceInvoice })
        const { data: row, error: insertErr } = await (supabase.from('bolu_messages') as any)
          .insert({
            conversation_id: conversationId, tenant_id: resolvedTenantId,
            role: 'assistant', content: executionMsg.content, status: executionMsg.status,
            ...(executionMsg.warnings.length > 0
              ? { metadata: { warnings: executionMsg.warnings } }
              : {}),
          })
          .select(MESSAGE_COLUMNS).single()
        if (insertErr) {
          console.warn('[useBoluThread] Could not persist execution message:', insertErr)
          return null
        }
        return row ? mapRowToMessage(row as RawMessageRow) : null
      }

      // Gate 2 must be verified by the server against the signed Gate 1 token.
      // There is no unsigned local fallback: it would bypass the approval.
      const apiBase = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '')
      let persistedByServer: BoluProposal | null = null
      try {
        const resp = await fetch(`${apiBase}/api/bolu-save`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            proposal: confirmedProposal,
            tenantId: resolvedTenantId,
            entityId: resolvedEntityId,
            proposalMessageId: effectiveMsgId,
            approvalToken,
          }),
        })
        if (resp.ok) {
          const data = await resp.json()
          persistedByServer = (data.persistedProposal as BoluProposal | undefined) ?? null
          result = {
            success: true,
            documentId: data.documentId,
            documentNumber: data.documentNumber,
            warnings: data.warnings,
          }
        } else {
          const errData = await resp.json().catch(() => null)
          result = {
            success: false,
            error: errData?.error || `Server save failed with HTTP ${resp.status}`,
          }
        }
      } catch (fetchErr) {
        console.warn('[useBoluThread] Backend /api/bolu-save request interrupted:', fetchErr)
        // Uncertain commit status: do not issue an unverified second write that could create duplicates.
        result = {
          success: false,
          error: 'Connection interrupted while saving. Please refresh your document list to check status before retrying.',
        }
      }

      if (result.success) {
        const persistedProposal: BoluProposal = persistedByServer ?? {
          ...confirmedProposal,
          status: 'persisted',
          persistedId: result.documentNumber || result.documentId,
        }

        try {
          if (effectiveMsgId) {
            await (supabase.from('bolu_messages') as any)
              .update({ proposal_payload: persistedProposal, updated_at: new Date().toISOString() })
              .eq('id', effectiveMsgId)
          }

          const confirmMsg = await persistExecutionMessage(result)

          if (confirmMsg) {
            setMessages((prev) => [
              ...prev.map((m) =>
                (effectiveMsgId ? m.id === effectiveMsgId : m.proposal?.opId === effectiveProposal.opId)
                  ? { ...m, proposal: persistedProposal }
                  : m,
              ),
              confirmMsg,
            ])
          } else {
            setMessages((prev) =>
              prev.map((m) =>
                (effectiveMsgId ? m.id === effectiveMsgId : m.proposal?.opId === effectiveProposal.opId)
                  ? { ...m, proposal: persistedProposal }
                  : m,
              ),
            )
          }
        } catch (msgErr) {
          console.warn('[useBoluThread] Could not update bolu_messages after successful persistence:', msgErr)
        }

        setActiveProposal(null)
        setActiveProposalMessageId(null)
        if (effectiveMsgId) clearApprovalTokens(effectiveMsgId)
        setClerkState('success')
        setTimeout(() => setClerkState('idle'), 2500)
        if (advanceInvoice) {
          feedback.success('Advance Invoice', {
            description: `Advance Invoice configuration saved for ${result.documentNumber ?? 'the invoice'}.`,
          })
        } else {
          feedback.success('Document saved', {
            description: result.documentNumber ? `Saved as record ${result.documentNumber}` : 'Document successfully saved to business records.',
          })
        }
        return result
      }

      const revertedProposal: BoluProposal = { ...confirmedProposal, status: 'approved_pending_save' }
      setActiveProposal(revertedProposal)
      setMessages((prev) =>
        prev.map((m) =>
          (effectiveMsgId ? m.id === effectiveMsgId : m.proposal?.opId === effectiveProposal.opId)
            ? { ...m, proposal: revertedProposal }
            : m,
        ),
      )
      // A failed save restores an editable proposal and a usable composer.
      setClerkState('idle')
      setError(result.error || 'Failed to save document.')
      // Persist any warnings the failed save produced on an execution message,
      // so the assistant reports them verbatim instead of dropping them.
      if (result.warnings && result.warnings.length > 0) {
        const failedMsg = await persistExecutionMessage(result)
        if (failedMsg) setMessages((prev) => [...prev, failedMsg])
      }
      feedback.error('Save failed', { description: result.error || 'Failed to save document.' })
      return result
    },
    [activeProposal, activeProposalMessageId, messages, resolvedEntityId, resolvedTenantId, conversationId, readProposalRow],
  )

  const cancelGate2Save = useCallback(
    async (opId?: string) => {
      const targetMsg = messages.find((m) => m.proposal && (!opId || m.proposal.opId === opId))
      const effectiveProposal = targetMsg?.proposal ?? activeProposal
      const effectiveMsgId = targetMsg?.id ?? activeProposalMessageId

      if (!effectiveProposal) return
      const cancelledProposal: BoluProposal = clearProposalApprovals({ ...effectiveProposal, status: 'cancelled' })
      try {
        if (effectiveMsgId) {
          if (!(await updateProposalRow(effectiveMsgId, cancelledProposal, effectiveProposal.contentHash ?? ''))) return
        }
        setActiveProposal(null)
        setActiveProposalMessageId(null)
        if (effectiveMsgId) clearApprovalTokens(effectiveMsgId)
        setMessages((prev) =>
          prev.map((m) =>
            (effectiveMsgId ? m.id === effectiveMsgId : m.proposal?.opId === effectiveProposal.opId)
              ? { ...m, proposal: cancelledProposal }
              : m,
          ),
        )
        setClerkState('idle')
        feedback.info('Save cancelled', { description: 'The document was not persisted.' })
      } catch (err) {
        console.error('[useBoluThread] cancelGate2Save error:', err)
        feedback.error('Cancel failed', { description: err instanceof Error ? err.message : 'Unknown error' })
      }
    },
    [activeProposal, activeProposalMessageId, messages],
  )

  /**
   * Returns an approved proposal to Gate 1 review.
   *
   * Gate 2 confirms an already-reviewed operation, so the only way to change it
   * is to reopen review. Reopening clears the previous approval: the user must
   * approve the edited proposal again before Gate 2 is available.
   */
  const returnGate1ToReview = useCallback(
    async (opId?: string): Promise<boolean> => {
      const targetMsg = messages.find((m) => m.proposal && (!opId || m.proposal.opId === opId))
      const effectiveProposal = targetMsg?.proposal ?? activeProposal
      const effectiveMsgId = targetMsg?.id ?? activeProposalMessageId

      if (!effectiveProposal || effectiveProposal.status !== 'approved_pending_save') return false

      const reopened: BoluProposal = clearProposalApprovals({ ...effectiveProposal, status: 'pending_approval' })
      try {
        if (effectiveMsgId) {
          if (!(await updateProposalRow(effectiveMsgId, reopened, effectiveProposal.contentHash ?? ''))) {
            return false
          }
          setActiveProposalMessageId(effectiveMsgId)
          clearApprovalTokens(effectiveMsgId)
        }
        setMessages((prev) =>
          prev.map((m) =>
            (effectiveMsgId ? m.id === effectiveMsgId : m.proposal?.opId === effectiveProposal.opId)
              ? { ...m, proposal: reopened }
              : m,
          ),
        )
        setClerkState('idle')
        feedback.info('Back to review', {
          description: 'The earlier approval was cleared. Approve the updated proposal again before saving.',
        })
        return true
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not reopen the proposal.'
        setError(msg)
        feedback.error('Reopen failed', { description: msg })
        return false
      }
    },
    [activeProposal, activeProposalMessageId, messages],
  )

  /** The pending document proposal and the message row it belongs to. */
  const findPendingProposal = useCallback(
    (opId?: string): { proposal: BoluDocumentCreateProposal | null; messageId: string | null } => {
      const targetMsg = messages.find(
        (m) =>
          m.proposal &&
          m.proposal.operationType === 'create-document' &&
          (!opId || m.proposal.opId === opId),
      )
      const fallback = activeProposal?.operationType === 'create-document' ? activeProposal : null
      return {
        proposal: (targetMsg?.proposal as BoluDocumentCreateProposal | undefined) ?? fallback,
        messageId: targetMsg?.id ?? activeProposalMessageId,
      }
    },
    [messages, activeProposal, activeProposalMessageId],
  )

  /**
   * Applies one draft-only update to the pending proposal and persists it to the
   * message row. It never changes the gate status, so it cannot authorize a write.
   */
  const updatePendingProposal = useCallback(
    async (
      opId: string | undefined,
      update: (proposal: BoluDocumentCreateProposal) => BoluDocumentCreateProposal,
    ): Promise<BoluDocumentCreateProposal | null> => {
      const { proposal, messageId } = findPendingProposal(opId)
      if (!proposal) {
        feedback.warning('No pending document', {
          description: 'The draft was replaced or cancelled. Ask Bolu again.',
        })
        return null
      }
      if (proposal.status !== 'pending_approval') {
        // A late answer must never change an approved, saved or cancelled operation.
        feedback.warning('This draft is no longer open for review', {
          description: 'Ask Bolu to prepare it again before changing it.',
        })
        return null
      }
      const next = ensureProposalIntegrity(update(proposal))
      try {
        if (messageId) {
          if (!(await updateProposalRow(messageId, next, proposal.contentHash ?? ''))) return null
        }
        setActiveProposal(next)
        if (messageId) setActiveProposalMessageId(messageId)
        setMessages((prev) =>
          prev.map((m) =>
            (messageId ? m.id === messageId : m.proposal?.opId === next.opId)
              ? { ...m, proposal: next }
              : m,
          ),
        )
        return next
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not update the draft.'
        setError(msg)
        feedback.error('Draft update failed', { description: msg })
        return null
      }
    },
    [findPendingProposal],
  )

  /** Read-only client search for the pending document. Errors are reported, never hidden. */
  const searchProposalClients = useCallback(
    async (term: string): Promise<BoluClientSearchResult> => {
      const clean = term.trim()
      if (!clean) return { status: 'not_found', query: '' }
      if (!resolvedTenantClient?.isReady) {
        return { status: 'search_error', query: clean, error: 'Business records are not available yet.' }
      }
      return searchBoluClients(resolvedTenantClient, clean)
    },
    [resolvedTenantClient],
  )

  /**
   * Attaches a client to the pending document after verifying the record still
   * exists in this tenant. Preserves every collected document field.
   */
  const selectProposalClient = useCallback(
    async (client: BoluClientMatch, opId?: string): Promise<BoluClientMatch | null> => {
      if (!resolvedTenantClient?.isReady) {
        feedback.error('Client selection failed', { description: 'Business records are not available yet.' })
        return null
      }
      let verified: BoluClientMatch | null = null
      try {
        verified = await readBoluClient(resolvedTenantClient, client.id)
      } catch {
        feedback.error('Client selection failed', {
          description: 'The client record could not be verified. Nothing was changed.',
        })
        return null
      }
      if (!verified) {
        feedback.warning('Client record not found', {
          description: 'That client is no longer available in this business. Search again.',
        })
        return null
      }
      const updated = await updatePendingProposal(opId, (proposal) => withProposalClient(proposal, verified))
      if (!updated) return null
      feedback.info('Client selected', {
        description: `${verified.name} is attached to this draft. Nothing has been saved.`,
      })
      return verified
    },
    [resolvedTenantClient, updatePendingProposal],
  )

  /** Resolves a typed client name and updates the draft or its open questions. */
  const resolveProposalClientTerm = useCallback(
    async (term: string, opId?: string): Promise<BoluClientSearchResult> => {
      const result = await searchProposalClients(term)
      if (result.status === 'exact_match' || result.status === 'single_match') {
        await selectProposalClient(result.client, opId)
        return result
      }
      if (result.status === 'ambiguous') {
        await updatePendingProposal(opId, (proposal) =>
          withClientResolution(proposal, {
            status: 'ambiguous',
            query: result.query,
            matches: result.matches,
          }),
        )
      } else if (result.status === 'not_found') {
        await updatePendingProposal(opId, (proposal) =>
          withClientResolution(proposal, { status: 'not_found', query: result.query }),
        )
      } else {
        await updatePendingProposal(opId, (proposal) =>
          withClientResolution(proposal, {
            status: 'search_error',
            query: result.query,
            error: result.error,
          }),
        )
        setError('Client search failed. The draft is kept. Try again in a moment.')
      }
      return result
    },
    [searchProposalClients, selectProposalClient, updatePendingProposal],
  )

  /**
   * Creates a client only after an explicit approval in the preview card.
   * Duplicate names reuse the existing record instead of creating a second one.
   */
  const createProposalClient = useCallback(
    async (input: BoluClientCreateInput, opId?: string): Promise<BoluClientCreationResult> => {
      const failure = (error: string): BoluClientCreationResult => ({
        ok: false,
        client: null,
        reused: false,
        error,
      })

      if (!resolvedTenantClient?.isReady) {
        return failure('Business records are not available yet.')
      }
      const name = input.name?.trim() ?? ''
      if (name.length < 2) {
        return failure('Enter the client name (at least 2 characters).')
      }

      const existing = await searchBoluClients(resolvedTenantClient, name)
      if (existing.status === 'search_error') {
        return failure('The client directory could not be checked. Nothing was created.')
      }
      if (existing.status === 'exact_match' || existing.status === 'single_match') {
        const applied = await selectProposalClient(existing.client, opId)
        return applied
          ? { ok: true, client: applied, reused: true, error: null }
          : failure('The existing client could not be attached to the draft.')
      }
      if (existing.status === 'ambiguous') {
        return failure(
          `Several clients already match "${name}". Choose one of them instead of creating a duplicate.`,
        )
      }

      const created = await createBoluClient(resolvedTenantClient, { ...input, name })
      if (!created.ok || !created.client) {
        return failure(`The client could not be created: ${created.error ?? 'unknown error'}`)
      }
      const applied = await selectProposalClient(created.client, opId)
      if (!applied) {
        return failure(
          `The client was created, but it could not be attached to the draft. Search for "${name}" to attach it.`,
        )
      }
      return { ok: true, client: applied, reused: false, error: null }
    },
    [resolvedTenantClient, selectProposalClient],
  )

  /**
   * Answers one clarification question. Answers update the pending draft only.
   * Stale answers for a replaced, approved or cancelled operation are rejected.
   */
  const answerBoluClarification = useCallback(
    async (
      opId: string | undefined,
      questionId: string,
      answer: BoluClarificationAnswer,
    ): Promise<boolean> => {
      const { proposal } = findPendingProposal(opId)
      const question = proposal?.clarification?.questions.find((item) => item.id === questionId)
      if (!proposal || proposal.status !== 'pending_approval' || !question) {
        feedback.warning('This question is no longer active', {
          description: 'The draft it belonged to was changed or cancelled. Nothing was applied.',
        })
        return false
      }

      const option = answer.optionId
        ? question.options.find((item) => item.id === answer.optionId)
        : undefined
      const text = answer.text?.trim() ?? ''
      const label = option?.label ?? text
      if (!label) return false

      if (questionId === 'client') {
        if (option?.id.startsWith('client:')) {
          const verifiedId = option.id.slice('client:'.length)
          const applied = await selectProposalClient({ id: verifiedId, name: option.label }, opId)
          return applied !== null
        }
        const result = await resolveProposalClientTerm(label, opId)
        return result.status === 'exact_match' || result.status === 'single_match'
      }

      const updated = await updatePendingProposal(opId, (current) =>
        withClarificationAnswer(current, questionId, label),
      )
      return updated !== null
    },
    [findPendingProposal, selectProposalClient, resolveProposalClientTerm, updatePendingProposal],
  )

  const applyDecisionCardPatch = useCallback(
    async (
      opId: string | undefined,
      patch: { field?: string; itemId?: string; value: string },
    ): Promise<boolean> => {
      const updated = await updatePendingProposal(opId, (current) =>
        applyProposalFieldPatch(current, patch),
      )
      return updated !== null
    },
    [updatePendingProposal],
  )

  /**
   * Local-only handoff from the Android attachment confirmation table to a
   * pending DraftProposal. It never calls api/bolu-chat and never persists.
   */
  const confirmAttachmentRows = useCallback(
    (rows: IndraTableRow[]): boolean => {
      const confirmed = rows.filter((row) => row.description.trim().length > 0)
      if (confirmed.length === 0) return false
      const items = confirmed.map((row) => ({
        description: row.description.trim(),
        quantity: row.quantity ?? 0,
        unit: row.unit ?? undefined,
        unit_price: row.unitPrice ?? 0,
        pricingStatus: row.unitPrice == null ? 'missing_price' : 'priced',
      })) as unknown as BoluInvoiceCreatePayload['items']
      const payload = { client_name: '', title: null, items } as unknown as BoluInvoiceCreatePayload
      const proposal = ensureProposalIntegrity(buildDocumentCreateProposal('invoice', payload))
      const summary = formatDeterministicDraftSummary(proposal)

      setActiveProposal(proposal)
      setActiveProposalMessageId(null)
      setMessages((previous) => [
        ...previous,
        createBoluMessage('assistant', summary) as ProductionBoluMessage,
      ])
      setClerkState('success')
      setError(null)
      return true
    },
    [],
  )

  const activeClarification = useMemo(
    () =>
      activeProposal?.operationType === 'create-document'
      && activeProposal.status === 'pending_approval'
        ? (activeProposal.clarification ?? null)
        : null,
    [activeProposal],
  )

  return {
    // The optimistic turn is an overlay: thread reloads replace `messages`
    // without touching it, and it clears once the row is persisted.
    messages: pendingUserMessage ? [...messages, pendingUserMessage] : messages,
    clerkState,
    isStreaming,
    streamingContent,
    activeProposal,
    activeProposalMessageId,
    error,
    submitMessage,
    resubmitPendingTurn,
    editUserMessage,
    regenerateResponse,
    stopStreaming,
    approveGate1,
    rejectGate1,
    decideGate1Recommendation,
    confirmGate2Save,
    cancelGate2Save,
    returnGate1ToReview,
    searchProposalClients,
    selectProposalClient,
    resolveProposalClientTerm,
    createProposalClient,
    answerBoluClarification,
    applyDecisionCardPatch,
    confirmAttachmentRows,
    gate1HighlightOpId,
    activeClarification,
    clearError,
    refreshThread: fetchMessages,
  }
}
