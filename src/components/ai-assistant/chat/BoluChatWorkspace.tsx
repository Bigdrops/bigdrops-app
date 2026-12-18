import { useCallback, useEffect, useRef, useState, useContext, useMemo, type FormEvent, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { X, Sparkles } from 'lucide-react'

import { AssistantHeader } from './assistant-chat-chrome'
import { AssistantComposer } from './assistant-chat-composer'
import { AssistantThread } from './assistant-chat-thread'
import { BoluAttachmentComposerControl } from './attachment-composer-control'
import { BoluAttachmentConfirmation } from './attachment-confirmation'
import { AssistantRail } from './assistant-chat-rail'
import { InvoicePanel } from './assistant-chat-panel'
import { DecisionCard, type DecisionCardItem, type DecisionCardOption } from './DecisionCard'
import { ModelPill, type ActiveModelInfo, type SelectedModelTarget } from './assistant-chat-model-pill'
import { ModelNegotiationPrompt } from './assistant-model-negotiation'
import { BoluOfflineBanner } from './BoluOfflineBanner'
import type { CandidateAlternative } from '@/lib/ai-assistant/routing/bolu-alternative-discovery'
import { boluProviderApi, type PublicConnection } from '@/pages/settings/bolu-provider/api'
import { useBoluConversations } from '@/lib/ai-assistant/hooks/useBoluConversations'
import { useBoluThread } from '@/lib/ai-assistant/hooks/useBoluThread'
import { useBoluNarration } from '@/lib/ai-assistant/hooks/useBoluNarration'
import { useBoluInteractionPreferences } from '@/hooks/useBoluInteractionPreferences'
import { useBoluChatInteractions } from '@/hooks/useBoluChatInteractions'
import { useBoluResponseHaptics } from '@/hooks/useBoluResponseHaptics'
import { exportChatAsMarkdown, exportChatAsJson, copyConversationToClipboard } from '@/lib/ai-assistant/bolu-export'
import { getConversationStarters, resolveBoluFollowUps } from '@/lib/ai-assistant/bolu-suggestions'
import {
  createAutoSwitchTracker,
  recordAttempt,
  recordAutoSwitch,
  recordModelUnavailable,
  startCountdown,
  tickCountdown,
  type AutoSwitchCountdown,
  type AutoSwitchTracker,
} from '@/lib/ai-assistant/bolu-auto-switch'
import { feedback } from '@/lib/feedback'
import { EntityContext } from '@/lib/tenant/entityContext'
import { useAuthorization } from '@/lib/tenant/contexts'
import { supabase } from '@/supabase'
import { deriveConversationTitle } from '@/lib/ai-assistant/bolu-titles'
import type { BoluReadAuthorization, BoluWriteAuthorization } from '@/lib/ai-assistant/bolu-data'
import type { IndraTableRow } from '@/lib/ai-assistant/attachments/tableRows'
import type { ReaderProvenance } from '@/lib/ai-assistant/attachments/readerRouter'
import type { BoluChatWorkspaceProps, ProductionBoluMessage, ViewportId } from './types'

import './assistant-chat.css'
import './assistant-chat-clerk.css'
import './assistant-chat-premium-dark.css'

/**
 * Detect viewport preset matching project Design Lab device standards:
 * - fold-closed: < 768px (Phone / folded device)
 * - fold-open: 768px - 1023px (Unfolded foldable / wide phone)
 * - tablet: 1024px - 1279px (Tablet shell)
 * - desktop: >= 1280px (Desktop full-canvas workspace)
 */
function detectViewport(): ViewportId {
  if (typeof window === 'undefined') return 'desktop'
  const width = window.innerWidth
  if (width < 768) return 'fold-closed'
  if (width < 1024) return 'fold-open'
  if (width < 1280) return 'tablet'
  return 'desktop'
}

/** A reader this close to the end still counts as following the thread. */
const SCROLL_PIN_THRESHOLD = 80

/**
 * Computes a stable string key for the current active draft proposal.
 * Returns null when there is no actionable draft.
 * Exported for unit testing; pure function with no side effects.
 */
export function getDraftPreviewKey(activeProposal: { status: string; payload?: any; updatedAt?: string } | null): string | null {
  if (!activeProposal || !('payload' in activeProposal)) return null
  if (activeProposal.status !== 'pending_approval' && activeProposal.status !== 'approved_pending_save') return null
  const p = activeProposal.payload
  return [
    activeProposal.status,
    p?.client_name || '',
    p?.title || '',
    ...(p?.items?.map((it: any) => [it.description, it.quantity, it.unit_price]).flat() || []),
    ...(p?.extra_charges?.map((ec: any) => [ec.name, ec.amount, ec.withTax]).flat() || []),
    activeProposal.updatedAt || '',
  ].join('|')
}

/**
 * Returns true when a preview dot should be shown: a draft key exists, the
 * user has not seen this exact version of the draft, and the panel is closed.
 * Exported for unit testing; pure function with no side effects.
 */
export function isPreviewUnseen(previewKey: string | null, seenPreviewKey: string | null, panelOpen: boolean): boolean {
  return previewKey !== null && previewKey !== seenPreviewKey && !panelOpen
}

interface SavedThreadScroll {
  top: number
  /** True when the reader left the thread at its end, so it should keep following. */
  pinned: boolean
}

const scrollStorageKey = (conversationId: string) => `bolu_thread_scroll:v1:${conversationId}`

function readSavedScroll(conversationId: string | null): SavedThreadScroll | null {
  if (!conversationId || typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(scrollStorageKey(conversationId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (typeof parsed?.top !== 'number' || !Number.isFinite(parsed.top) || parsed.top < 0) return null
    return { top: parsed.top, pinned: parsed.pinned === true }
  } catch {
    return null
  }
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  )
}

export function BoluChatWorkspace({
  open,
  onClose,
  tenantId,
  pageContext,
  initialViewport,
}: BoluChatWorkspaceProps) {
  const navigate = useNavigate()
  const entityCtx = useContext(EntityContext)
  const { hasAuthorization } = useAuthorization()
  const resolvedTenantId = tenantId ?? (pageContext as any)?.activeEntityId ?? entityCtx?.entity?.id ?? null

  const [currentUser, setCurrentUser] = useState<any>(null)

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data?.user) setCurrentUser(data.user)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setCurrentUser(session?.user ?? null)
    })
    return () => {
      subscription.unsubscribe()
    }
  }, [])

  const authorizationRef = useRef(hasAuthorization)
  authorizationRef.current = hasAuthorization
  const canRead = useCallback<BoluReadAuthorization>(
    (resource, action) => authorizationRef.current(resource, action),
    [],
  )
  const canWrite = useCallback<BoluWriteAuthorization>(
    (resource, action) => authorizationRef.current(resource, action),
    [],
  )

  const [viewport, setViewport] = useState<ViewportId>(initialViewport ?? detectViewport())
  const [railCollapsed, setRailCollapsed] = useState(false)
  const [mobileRailOpen, setMobileRailOpen] = useState(false)
  const [panelOpen, setPanelOpen] = useState(false)

  // Unseen preview state for Document Preview panel
  const [seenPreviewKey, setSeenPreviewKey] = useState<string | null>(null)
  const [hasUnseenPreview, setHasUnseenPreview] = useState(false)

  // Live provider connection & model selection state
  const [activeProvider, setActiveProvider] = useState<ActiveModelInfo | null>(null)
  const [activeResolvedModel, setActiveResolvedModel] = useState<string | null>(null)
  const [connections, setConnections] = useState<PublicConnection[]>([])
  const [selectedModel, setSelectedModel] = useState<SelectedModelTarget | null>(() => {
    if (typeof window === 'undefined') return null
    try {
      const raw = localStorage.getItem('bolu_active_model_target')
      if (!raw) return null
      const parsed = JSON.parse(raw)
      if (!parsed || parsed.connectionId === 'auto') return null
      return parsed
    } catch {
      return null
    }
  })
  const [negotiation, setNegotiation] = useState<{
    failedModelName: string
    countdown: AutoSwitchCountdown
    isDismissed: boolean
  } | null>(null)
  // One bounded switch tracker per send: no pair is retried and at most
  // min(distinct alternatives offered, 3) automatic switches happen.
  const autoSwitchRef = useRef<AutoSwitchTracker>(createAutoSwitchTracker())

  // Composer draft & auto-scroll state
  const [inputDraft, setInputDraft] = useState('')
  const [pinned, setPinned] = useState(true)
  const [showJump, setShowJump] = useState(false)
  // Id of the user message currently being edited in the composer.
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  // Follow-up chips: collapsed by default on phones to save vertical space,
  // expanded on wider viewports. Re-collapsed when the phone layout returns or
  // a different suggestion set arrives.
  const [suggestionsExpanded, setSuggestionsExpanded] = useState<boolean>(() => viewport !== 'fold-closed')
  const [deferredDecisionOpId, setDeferredDecisionOpId] = useState<string | null>(null)
  const [dismissedSuggestions, setDismissedSuggestions] = useState<Record<string, boolean>>({})

  const logRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  // Thread scroll memory: the last offset, a restore waiting for the switched
  // thread's messages, and the debounce that writes the offset to sessionStorage.
  const scrollTopRef = useRef(0)
  const pendingRestoreRef = useRef<SavedThreadScroll | null>(null)
  const persistScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastScrollRef = useRef<{ id: string; top: number; pinned: boolean } | null>(null)

  // Live provider status sync
  useEffect(() => {
    let active = true
    async function loadLivePool() {
      let status: Awaited<ReturnType<typeof boluProviderApi.getStatus>>
      try {
        status = await boluProviderApi.getStatus()
      } catch (firstError) {
        if (!active) return
        try {
          status = await boluProviderApi.getStatus()
          console.warn('[BoluChatWorkspace] live pool status retry succeeded')
        } catch (retryError) {
          // Keep the last known pool state: one failed sync must not show a red error.
          console.warn('[BoluChatWorkspace] live pool status retry failed; keeping last known pool state', retryError)
          return
        }
      }
      if (!active) return

      const conns = status.connections ?? []
      setConnections(conns)

      const primaryConn =
        conns.find((c) => c.id === status.routing?.primaryConnectionId) ??
        conns.find((c) => c.isEnabled) ??
        conns[0]

      if (primaryConn) {
        setActiveProvider({
          id: primaryConn.providerId || primaryConn.id,
          label: primaryConn.name || primaryConn.providerId,
          model: primaryConn.model,
          isConfigured: true,
        })

        // Maintain Auto selection as default; only fall back to Auto if an explicitly pinned model was deleted
        setSelectedModel((prev) => {
          if (!prev || prev.connectionId === 'auto') return null
          if (conns.some((c) => c.id === prev.connectionId && c.isEnabled)) {
            return prev
          }
          try {
            localStorage.removeItem('bolu_active_model_target')
          } catch {}
          return null
        })
      } else if (status.runtime?.provider && status.runtime.provider !== 'unconfigured') {
        setActiveProvider({
          id: status.runtime.provider,
          label: status.runtime.provider,
          model: status.runtime.model || 'Default',
          isConfigured: true,
        })
      } else {
        setActiveProvider({
          id: 'none',
          label: 'AI Not Configured',
          model: 'Setup Required',
          isConfigured: false,
        })
      }
    }
    void loadLivePool()
    return () => {
      active = false
    }
  }, [])

  const handleSelectModel = useCallback((target: SelectedModelTarget) => {
    // An explicit choice takes control: any pending automatic switch is cancelled.
    setNegotiation(null)
    if (target.connectionId === 'auto') {
      setSelectedModel(null)
      try {
        localStorage.removeItem('bolu_active_model_target')
      } catch {}
    } else {
      setSelectedModel(target)
      try {
        localStorage.setItem('bolu_active_model_target', JSON.stringify(target))
      } catch {}
    }
  }, [])

  const handleModelUnavailable = useCallback(
    (alternatives: CandidateAlternative[], failedConnId?: string, failedMdlId?: string) => {
      const decision = recordModelUnavailable(autoSwitchRef.current, alternatives ?? [], {
        connectionId: failedConnId,
        modelId: failedMdlId,
      })
      autoSwitchRef.current = decision.tracker
      const failedConn = connections.find((c) => c.id === failedConnId)
      const failedName = failedConn?.name || selectedModel?.modelName || 'Selected Model'
      // No alternatives, cap reached, or no free model all land on the same
      // stopped prompt with manual recovery.
      setNegotiation({
        failedModelName: failedName,
        countdown: startCountdown(decision),
        isDismissed: false,
      })
    },
    [connections, selectedModel],
  )

  const handleResolvedModel = useCallback(
    (info: { connectionId: string | null; model: string | null; isFallback: boolean }) => {
      if (info.model) {
        setActiveResolvedModel(info.model)
        if (info.isFallback) {
          feedback.info(`Bolu automatically routed to ${info.model}`)
        }
      }
    },
    [],
  )

  // Window resize listener
  useEffect(() => {
    const onResize = () => setViewport(detectViewport())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Multi-thread conversation state via useBoluConversations
  // autoSelectLatest is false: opening Bolu always initializes a fresh empty session
  const {
    conversations,
    activeConversations,
    expiringConversations,
    activeConversationId,
    createConversation,
    selectConversation,
    restoreConversation,
    deleteConversation,
  } = useBoluConversations({
    tenantId: resolvedTenantId,
    autoSelectLatest: false,
    originRecordId: pageContext?.record?.id ?? null,
  })

  // Active chat stream state via useBoluThread with lazy auto-provisioning
  const {
    messages,
    clerkState,
    isStreaming,
    streamingContent,
    activeProposal,
    submitMessage,
    resubmitPendingTurn,
    editUserMessage,
    regenerateResponse,
    stopStreaming,
    approveGate1,
    rejectGate1,
    confirmGate2Save,
    cancelGate2Save,
    returnGate1ToReview,
    searchProposalClients,
    selectProposalClient,
    createProposalClient,
    answerBoluClarification,
    applyDecisionCardPatch,
    confirmAttachmentRows,
    gate1HighlightOpId,
    error,
    clearError,
  } = useBoluThread({
    conversationId: activeConversationId,
    tenantId: resolvedTenantId,
    entityId: resolvedTenantId,
    tenantClient: entityCtx?.tenantClient,
    canRead,
    canWrite,
    pageContext,
    connectionId: selectedModel?.connectionId === 'auto' ? null : (selectedModel?.connectionId ?? null),
    modelId: selectedModel?.modelId === 'auto' ? null : (selectedModel?.modelId ?? null),
    onModelUnavailable: handleModelUnavailable,
    onResolvedModel: handleResolvedModel,
    onEnsureConversation: async () => {
      const initialTitle = inputDraft.trim() ? deriveConversationTitle(inputDraft.trim()) : 'New Conversation'
      return await createConversation({
        title: initialTitle,
        module: pageContext?.origin?.page ?? 'dashboard',
      })
    },
  })

  // Attachment rows and reader provenance from the routed attachment flow.
  const [attachmentRows, setAttachmentRows] = useState<IndraTableRow[]>([])
  const [attachmentProvenance, setAttachmentProvenance] = useState<ReaderProvenance | null>(null)

  const clearAttachmentRows = useCallback(() => {
    setAttachmentRows([])
    setAttachmentProvenance(null)
  }, [])

  // Bounded fallback countdown: only free, untried models are switched to
  // automatically, and only while the per-send cap allows it.
  useEffect(() => {
    if (!negotiation || negotiation.countdown.stopped) return

    if (negotiation.countdown.secondsRemaining > 0) {
      const timer = setTimeout(() => {
        setNegotiation((prev) =>
          prev
            ? {
                ...prev,
                countdown: { ...prev.countdown, secondsRemaining: prev.countdown.secondsRemaining - 1 },
              }
            : null,
        )
      }, 1000)
      return () => clearTimeout(timer)
    }

    const { countdown, switchTo } = tickCountdown(negotiation.countdown)
    if (!switchTo) {
      // No free, untried alternative remains: stop and offer manual recovery.
      setNegotiation((prev) => (prev ? { ...prev, countdown } : null))
      return
    }
    autoSwitchRef.current = recordAutoSwitch(autoSwitchRef.current, switchTo)
    setNegotiation(null)
    handleSelectModel({
      connectionId: switchTo.connectionId,
      connectionName: switchTo.connectionName,
      modelId: switchTo.modelId,
      modelName: switchTo.modelName,
    })
    feedback.info(`Switched to ${switchTo.modelName} (automatic fallback)`)
    void resubmitPendingTurn(switchTo.connectionId, switchTo.modelId)
  }, [negotiation, handleSelectModel, resubmitPendingTurn])

  /** Cancels the pending switch and aborts any request still in flight. */
  const handleStopNegotiation = useCallback(() => {
    setNegotiation(null)
    stopStreaming()
  }, [stopStreaming])

  /** User-initiated retry: a fresh bounded cycle against the current selection. */
  const handleRetryNegotiation = useCallback(() => {
    autoSwitchRef.current = createAutoSwitchTracker()
    setNegotiation(null)
    void resubmitPendingTurn()
  }, [resubmitPendingTurn])

  // Clear negotiation prompt if conversation changes
  useEffect(() => {
    setNegotiation(null)
  }, [activeConversationId])

  const handleSelectAlternative = useCallback(
    (alt: CandidateAlternative) => {
      // A pair chosen here is never offered again in this send.
      autoSwitchRef.current = recordAttempt(autoSwitchRef.current, alt)
      const newTarget: SelectedModelTarget = {
        connectionId: alt.connectionId,
        connectionName: alt.connectionName,
        modelId: alt.modelId,
        modelName: alt.modelName,
      }
      handleSelectModel(newTarget)
      setNegotiation(null)
      feedback.info(`Switched to ${alt.modelName}`)
      void resubmitPendingTurn(alt.connectionId, alt.modelId)
    },
    [handleSelectModel, resubmitPendingTurn],
  )

  const handleDismissNegotiation = useCallback(() => {
    setNegotiation((prev) => (prev ? { ...prev, isDismissed: true } : null))
  }, [])

  const { preferences } = useBoluInteractionPreferences()
  const narration = useBoluNarration({ rate: preferences.narrationRate })
  const stopNarration = narration.stop

  useBoluResponseHaptics({ messages, isStreaming, preferences })

  const { handleBeginEdit, handleCancelEdit, handleRegenerate, handleSpeakResponse, handleSaveEdit, narrationControls } =
    useBoluChatInteractions({ isStreaming, preferences, narration, editUserMessage, regenerateResponse, setEditingMessageId, setInputDraft, inputRef, stopNarration })

  // Leaving the conversation, closing the workspace or unmounting stops speech.
  useEffect(() => {
    stopNarration()
  }, [activeConversationId, stopNarration])

  useEffect(() => {
    if (!open) stopNarration()
  }, [open, stopNarration])

  // Open the side panel when a proposal arrives on a viewport where the panel
  // sits beside the conversation. On a phone the panel is a bottom sheet that
  // would cover the composer, so the in-thread proposal card is the preview and
  // the sheet stays an explicit choice. A pending proposal never locks chat.
  useEffect(() => {
    const actionable =
      activeProposal &&
      (activeProposal.status === 'pending_approval' || activeProposal.status === 'approved_pending_save')
    if (actionable && viewport !== 'fold-closed') setPanelOpen(true)
  }, [activeProposal, viewport])

  // Unseen preview state: compute a deterministic key from the active draft
  // Only document proposals (create/modify) have payload/updatedAt; skip advance-config
  const previewKey = useMemo(() => getDraftPreviewKey(
    activeProposal as { status: string; payload?: any; updatedAt?: string } | null,
  ), [activeProposal])

  // Reset unseen state when switching or clearing threads
  useEffect(() => {
    setSeenPreviewKey(null)
    setHasUnseenPreview(false)
  }, [activeConversationId])

  // Update hasUnseenPreview when previewKey changes
  useEffect(() => {
    setHasUnseenPreview(isPreviewUnseen(previewKey, seenPreviewKey, panelOpen))
  }, [previewKey, seenPreviewKey, panelOpen])

  // When user opens Document Preview, mark the current draft as seen
  useEffect(() => {
    if (panelOpen && previewKey) {
      setSeenPreviewKey(previewKey)
      setHasUnseenPreview(false)
    }
  }, [panelOpen, previewKey])

  useEffect(() => {
    if (!gate1HighlightOpId) return
    if (viewport === 'fold-closed') setPanelOpen(true)
    const target = typeof document !== 'undefined'
      ? document.querySelector('.ac-card-actions, .ac-panel-footer')
      : null
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }, [gate1HighlightOpId, viewport])

  const decisionItems = useMemo<DecisionCardItem[]>(() => {
    if (!activeProposal || activeProposal.status !== 'pending_approval') return []
    const items: DecisionCardItem[] = []
    const clarification =
      'clarification' in activeProposal ? activeProposal.clarification : undefined
    for (const q of clarification?.questions ?? []) {
      items.push({
        id: q.id,
        kind: 'clarification',
        prompt: q.prompt,
        options: (q.options ?? []).map((opt) => ({
          id: opt.id,
          label: opt.label,
          description: opt.description,
        })),
        allowFreeText: q.allowFreeText ?? true,
      })
    }
    for (const sug of activeProposal.modelSuggestions ?? []) {
      const dismissKey = `${activeProposal.opId}:${sug.id}`
      if (dismissedSuggestions[dismissKey]) continue
      items.push({
        id: sug.id,
        kind: 'suggestion',
        field: sug.field,
        prompt: sug.text,
        options: (sug.options ?? []).map((opt) => ({
          id: opt.id,
          label: opt.label,
          recommended: opt.recommended,
          description: opt.description,
        })),
        allowFreeText: true,
      })
    }
    return items
  }, [activeProposal, dismissedSuggestions])

  useEffect(() => {
    setDeferredDecisionOpId(null)
  }, [activeProposal?.opId])

  // Dynamic Suggestions: starters for empty conversations, contextual follow-ups for active.
  // Declared at top level before early returns to preserve strict React hook ordering across open/closed states.
  const isStarter = messages.length === 0
  const suggestions = useMemo(() => {
    if (!open) return []
    if (isStarter) {
      return getConversationStarters({
        conversationId: activeConversationId,
        module: pageContext?.origin.module,
      })
    }
    return resolveBoluFollowUps({
      messages,
      activeProposal,
      pageContext,
      isStreaming,
    })
  }, [open, isStarter, activeConversationId, pageContext, messages, activeProposal, isStreaming])

  const isPhone = viewport === 'fold-closed'
  const suggestionKey = suggestions.join('\u0000')

  // Phones start with the follow-ups collapsed; collapse again only when the
  // suggestion set actually changes (not on every streaming re-render).
  useEffect(() => {
    setSuggestionsExpanded(!isPhone)
  }, [isPhone, suggestionKey, activeConversationId])

  // Restore the remembered offset when a thread opens, then follow new
  // messages, streaming text and injected chips only while the reader is
  // pinned near the end. A reader who scrolled up keeps their place.
  useEffect(() => {
    const saved = readSavedScroll(activeConversationId)
    pendingRestoreRef.current = saved
    setPinned(saved ? saved.pinned : true)
    setShowJump(saved ? !saved.pinned : false)
    return () => {
      if (persistScrollTimerRef.current) clearTimeout(persistScrollTimerRef.current)
      const last = lastScrollRef.current
      if (last && last.id === activeConversationId) {
        try {
          window.sessionStorage.setItem(
            scrollStorageKey(last.id),
            JSON.stringify({ top: last.top, pinned: last.pinned }),
          )
        } catch {}
      }
    }
  }, [activeConversationId])

  useEffect(() => {
    const el = logRef.current
    if (!el) return
    const pending = pendingRestoreRef.current
    if (pending) {
      // Messages load asynchronously after a switch: measure only once this
      // conversation's own messages are on screen.
      const loaded = messages.length > 0 && messages[0].conversationId === activeConversationId
      if (!loaded) return
      const target = pending.pinned
        ? el.scrollHeight
        : Math.max(0, Math.min(pending.top, el.scrollHeight - el.clientHeight))
      el.scrollTop = target
      scrollTopRef.current = el.scrollTop
      const distance = el.scrollHeight - target - el.clientHeight
      setPinned(distance <= SCROLL_PIN_THRESHOLD)
      setShowJump(distance > SCROLL_PIN_THRESHOLD)
      pendingRestoreRef.current = null
      return
    }
    if (pinned) {
      el.scrollTop = el.scrollHeight
      scrollTopRef.current = el.scrollTop
    }
  }, [messages, streamingContent, pinned, suggestions, suggestionsExpanded, activeConversationId])

  const handleThreadScroll = useCallback(() => {
    const el = logRef.current
    if (!el) return
    scrollTopRef.current = el.scrollTop
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    const nearBottom = distance <= SCROLL_PIN_THRESHOLD
    pendingRestoreRef.current = null
    setShowJump(!nearBottom)
    setPinned(nearBottom)
    const id = activeConversationId
    if (!id) return
    lastScrollRef.current = { id, top: el.scrollTop, pinned: nearBottom }
    if (persistScrollTimerRef.current) clearTimeout(persistScrollTimerRef.current)
    persistScrollTimerRef.current = setTimeout(() => {
      const last = lastScrollRef.current
      if (!last) return
      try {
        window.sessionStorage.setItem(
          scrollStorageKey(last.id),
          JSON.stringify({ top: last.top, pinned: last.pinned }),
        )
      } catch {}
    }, 150)
  }, [activeConversationId])

  if (!open) return null

  const activeConversation = conversations.find((c) => c.id === activeConversationId)
  const conversationTitle = activeConversation?.title || 'New Conversation'

  const handleSend = async (text: string) => {
    const clean = text.trim()
    if (!clean || isStreaming) return
    // Each send starts its own bounded auto-switch cycle.
    autoSwitchRef.current = createAutoSwitchTracker()
    setNegotiation(null)
    clearError()
    // Sending is an explicit jump to the newest turn.
    pendingRestoreRef.current = null
    setPinned(true)
    if (editingMessageId) {
      const ok = await handleSaveEdit(editingMessageId, clean)
      if (!ok && error) {
        feedback.error('Message update failed', { description: error })
      }
      return
    }
    const success = await submitMessage(clean, {
      onAccepted: () => setInputDraft(''),
    })
    if (!success && error) {
      feedback.error('Message send failed', { description: error })
    }
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    void handleSend(inputDraft)
  }

  /**
   * Enter inserts a newline. It never sends.
   *
   * On Android the soft keyboard's Enter key is the primary newline key, so
   * treating it as submit made multiline composition impossible. Sending is
   * the explicit send button only, which also keeps IME composition and paste
   * behaviour untouched.
   */
  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && editingMessageId) {
      e.preventDefault()
      handleCancelEdit()
    }
  }

  const handleNavigateToSettings = () => {
    handleClose()
    navigate('/settings?section=bolu-provider')
  }

  const handleClose = () => {
    setInputDraft('')
    setEditingMessageId(null)
    clearError()
    stopNarration()
    selectConversation(null)
    setMobileRailOpen(false)
    onClose?.()
  }

  const handleNewConversation = () => {
    selectConversation(null)
    setInputDraft('')
    setEditingMessageId(null)
    clearError()
    stopNarration()
    setMobileRailOpen(false)
    inputRef.current?.focus()
  }

  const handleSelectThread = (id: string) => {
    setEditingMessageId(null)
    setInputDraft('')
    clearError()
    stopNarration()
    selectConversation(id)
    setMobileRailOpen(false)
  }

  // Active Model Pill (merged into the single compact header row)
  const modelPillNode = (
    <ModelPill
      connections={connections}
      selectedModel={selectedModel}
      activeProvider={activeProvider}
      activeResolvedModel={activeResolvedModel}
      onSelectModel={handleSelectModel}
      onManage={handleNavigateToSettings}
      direction="down"
    />
  )

  // Manual fallback negotiation prompt (visible above composer during active countdown)
  const negotiationNode = negotiation && !negotiation.isDismissed ? (
    <ModelNegotiationPrompt
      failedModelName={negotiation.failedModelName}
      alternatives={negotiation.countdown.untried}
      secondsRemaining={negotiation.countdown.secondsRemaining}
      stopped={negotiation.countdown.stopped}
      onSelectAlternative={handleSelectAlternative}
      onDismiss={handleDismissNegotiation}
      onStop={handleStopNegotiation}
      onRetry={handleRetryNegotiation}
    />
  ) : null

  const handleCopyConversation = async () => {
    if (!messages.length) {
      feedback.info('No messages to copy')
      return
    }
    try {
      const res = await copyConversationToClipboard(messages, conversationTitle)
      if (res.success) {
        feedback.success('Conversation copied to clipboard')
      } else if (res.fallbackToExport) {
        feedback.info(`${res.error ?? 'Clipboard copy failed.'} Downloading transcript file...`)
        await exportChatAsMarkdown(messages, conversationTitle)
      } else {
        feedback.error(res.error ?? 'Could not copy conversation')
      }
    } catch (err: any) {
      feedback.error('Could not copy conversation', { description: err?.message })
    }
  }

  // Header Component (Bolu identity on left, Model Picker & actions on right in ONE shared row)
  const headerNode = (
    <AssistantHeader
      modelPill={modelPillNode}
      subtitle={`Page: ${pageContext?.origin?.page ?? 'Current Page'}`}
      onOpenSettings={handleNavigateToSettings}
      onOpenContext={() => setPanelOpen((v) => !v)}
      onOpenRail={() => setMobileRailOpen((v) => !v)}
      onClose={handleClose}
      onCopyConversation={handleCopyConversation}
      onExportMarkdown={() => {
        void exportChatAsMarkdown(messages, conversationTitle)
          .then(() => feedback.success('Markdown transcript saved'))
          .catch(() => feedback.error('Could not export the Markdown transcript'))
      }}
      onExportJson={() => {
        void exportChatAsJson(messages, conversationTitle)
          .then(() => feedback.success('JSON transcript saved'))
          .catch(() => feedback.error('Could not export the JSON transcript'))
      }}
      contextOpen={panelOpen}
      showContext={true}
      showRailToggle={viewport === 'fold-closed' || viewport === 'fold-open'}
      isMobile={viewport === 'fold-closed'}
      hasUnseenPreview={hasUnseenPreview}
    />
  )

  // Message Thread Component
  const threadNode = (
    <AssistantThread
      messages={messages}
      busy={isStreaming}
      isStreaming={isStreaming}
      clerkState={clerkState}
      tone="light"
      showJump={showJump}
      logRef={logRef}
      onScroll={handleThreadScroll}
      onJump={() => {
        const el = logRef.current
        if (!el) return
        pendingRestoreRef.current = null
        el.scrollTo({ top: el.scrollHeight, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
        setPinned(true)
        setShowJump(false)
      }}
      onSend={handleSend}
      onApproveGate1={(opId) => void approveGate1(opId)}
      onRejectGate1={(opId) => void rejectGate1(opId)}
      onConfirmGate2={(opId) => void confirmGate2Save(opId)}
      onCancelGate2={(opId) => void cancelGate2Save(opId)}
      onReturnToReview={(opId) => void returnGate1ToReview(opId)}
      pendingDecisionCount={
        deferredDecisionOpId === activeProposal?.opId ? decisionItems.length : 0
      }
      onReopenDecisions={() => setDeferredDecisionOpId(null)}
      onSearchClients={(_opId, term) => searchProposalClients(term)}
      onSelectClient={(opId, client) => selectProposalClient(client, opId)}
      onCreateClient={(opId, input) => createProposalClient(input, opId)}
      onStopPending={handleStopNegotiation}
      onEditMessage={handleBeginEdit}
      onRegenerateMessage={handleRegenerate}
      narration={narrationControls}
      suggestions={isStarter ? suggestions : []}
      confirmationSlot={
        attachmentRows.length > 0 ? (
          <BoluAttachmentConfirmation
            rows={attachmentRows}
            reader={attachmentProvenance?.reader}
            fallbackReason={attachmentProvenance?.fallbackReason}
            onChange={setAttachmentRows}
            onCancel={clearAttachmentRows}
            onConfirm={() => {
              confirmAttachmentRows(attachmentRows)
              clearAttachmentRows()
            }}
          />
        ) : null
      }
    />
  )

  // Composer Component at Bottom
  const composerNode = (
    <AssistantComposer
      value={inputDraft}
      busy={isStreaming}
      disabled={isStreaming || (clerkState !== 'idle' && !editingMessageId)}
      awaiting={Boolean(
        activeProposal &&
          (activeProposal.status === 'pending_approval' || activeProposal.status === 'approved_pending_save'),
      )}
      editing={Boolean(editingMessageId)}
      onCancelEdit={handleCancelEdit}
      inputRef={inputRef}
      onChange={setInputDraft}
      onSubmit={handleSubmit}
      onKeyDown={handleKeyDown}
      onStop={stopStreaming}
      attachmentSlot={
        <BoluAttachmentComposerControl
          onComplete={(rows, provenance) => {
            setAttachmentRows(rows)
            setAttachmentProvenance(provenance ?? null)
          }}
          tenantId={resolvedTenantId}
        />
      }
    />
  )

  // Follow-up chips sit inside the composer zone, directly above the prompt box.
  // Empty threads show starters exclusively in the central welcome card (AssistantThread).
  // Active threads show contextual follow-ups here when meaningful next steps exist.
  const canCollapseSuggestions = isPhone && suggestions.length > 2
  const visibleSuggestions =
    canCollapseSuggestions && !suggestionsExpanded ? suggestions.slice(0, 2) : suggestions
  const suggestionsNode = !isStarter && suggestions && suggestions.length > 0 && !editingMessageId ? (
    <div
      className="ac-suggestions-bar bg-[var(--ac-surface)] px-3 pt-2 sm:px-4"
      role="region"
      aria-label="Contextual follow-up suggestions"
    >
      {/* Phones wrap every chip so the full label is readable; wider viewports
          keep the compact single-row chip rail. */}
      <div className="flex flex-wrap items-stretch gap-1.5 sm:flex-nowrap sm:items-center sm:overflow-x-auto no-scrollbar py-0.5 min-w-0">
        {visibleSuggestions.map((sug, idx) => (
          <button
            key={idx}
            type="button"
            className="ac-suggest-chip inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[var(--ac-line)] bg-[var(--ac-surface)] text-left text-xs font-medium text-[var(--ac-ink)] hover:border-[var(--ac-accent)] hover:bg-[var(--ac-accent-soft)] transition active:scale-95 max-w-full sm:whitespace-nowrap"
            onClick={() => void handleSend(sug)}
            disabled={isStreaming}
            title={sug}
          >
            <Sparkles className="size-3 text-[var(--ac-accent)] shrink-0" aria-hidden="true" />
            <span className="min-w-0 whitespace-normal break-words">{sug}</span>
          </button>
        ))}
        {canCollapseSuggestions ? (
          <button
            type="button"
            className="ac-suggest-chip inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-dashed border-[var(--ac-line)] bg-[var(--ac-surface)] text-left text-xs font-medium text-[var(--ac-accent)] transition active:scale-95"
            onClick={() => setSuggestionsExpanded((expanded) => !expanded)}
            aria-expanded={suggestionsExpanded}
            aria-label={
              suggestionsExpanded
                ? 'Collapse suggestions'
                : `Show ${suggestions.length - 2} more suggestions`
            }
          >
            <Sparkles className="size-3 shrink-0" aria-hidden="true" />
            <span className="min-w-0 whitespace-normal break-words">
              {suggestionsExpanded ? 'Show less' : 'More suggestions'}
            </span>
          </button>
        ) : null}
      </div>
    </div>
  ) : null

  const handleApplySuggestion = async (
    item: DecisionCardItem,
    value: { option?: DecisionCardOption; text?: string },
  ) => {
    const chosen = value.option?.label ?? value.text?.trim() ?? ''
    if (!chosen || !activeProposal) return
    setDismissedSuggestions((prev) => ({
      ...prev,
      [`${activeProposal.opId}:${item.id}`]: true,
    }))
    await applyDecisionCardPatch(activeProposal.opId, {
      field: item.field,
      itemId: item.id,
      value: chosen,
    })
  }

  const decisionCardNode =
    decisionItems.length > 0 &&
    deferredDecisionOpId !== activeProposal?.opId &&
    !editingMessageId &&
    activeProposal ? (
      <DecisionCard
        items={decisionItems}
        disabled={isStreaming}
        onAnswerClarification={(questionId, answer) =>
          answerBoluClarification(activeProposal.opId, questionId, answer)
        }
        onApplySuggestion={handleApplySuggestion}
        onLater={() => setDeferredDecisionOpId(activeProposal.opId)}
      />
    ) : null

  // The composer zone owns the single divider against the thread so the chips
  // and the prompt box read as one unit.
  const composerZoneNode = (
    <div className="ac-composer-zone shrink-0 border-t border-[var(--ac-line)] bg-[var(--ac-surface)]">
      {decisionCardNode}
      {suggestionsNode}
      <BoluOfflineBanner />
      {composerNode}
    </div>
  )

  // Document Panel Component
  const panelNode = (
    <InvoicePanel
      proposal={activeProposal}
      onClose={() => setPanelOpen(false)}
      onApproveGate1={approveGate1}
      onRejectGate1={rejectGate1}
      onConfirmGate2={confirmGate2Save}
      onCancelGate2={cancelGate2Save}
      onReturnToReview={returnGate1ToReview}
      onSearchClients={(_opId, term) => searchProposalClients(term)}
      onSelectClient={(opId, client) => selectProposalClient(client, opId)}
      onCreateClient={(opId, input) => createProposalClient(input, opId)}
    />
  )

  // History Rail Component
  const railNode = (isMobileDrawerMode: boolean = false) => (
    <AssistantRail
      collapsed={railCollapsed}
      activeThreadId={activeConversationId}
      conversations={activeConversations}
      expiringConversations={expiringConversations}
      onToggle={() => setRailCollapsed((v) => !v)}
      onSelect={handleSelectThread}
      onNew={handleNewConversation}
      onRestore={(id) => void restoreConversation(id)}
      onDelete={(id) => void deleteConversation(id)}
      isMobileDrawer={isMobileDrawerMode}
      onCloseDrawer={() => setMobileRailOpen(false)}
      user={currentUser}
    />
  )

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-0 lg:p-2 xl:p-3 ac-device"
      role="dialog"
      aria-modal="true"
      aria-label="Bolu Assistant Workspace"
    >
      {/* Root Full-Height Enterprise Workspace Container */}
      <div className="ac-window relative flex flex-col w-full min-w-0 h-[100dvh] md:h-[96vh] max-h-[100dvh] md:max-h-[96vh] max-w-[1600px] rounded-none lg:rounded-2xl border border-[var(--ac-line)] bg-[var(--ac-surface)] shadow-2xl overflow-hidden">
        <div className="relative flex flex-1 min-h-0 w-full overflow-hidden">
          {/* 1. Mobile Phone Viewport ('fold-closed'): Single column + slide-out drawer + bottom sheet */}
          {viewport === 'fold-closed' ? (
            <div className="flex flex-col flex-1 h-full min-w-0 overflow-hidden relative">
              {headerNode}
              {threadNode}
              {negotiationNode}
              {composerZoneNode}

              {/* Mobile Rail Drawer */}
              {mobileRailOpen ? (
                <div className="absolute inset-0 z-50 flex bg-black/40 backdrop-blur-xs animate-in fade-in duration-150">
                  <div className="w-[280px] sm:w-[320px] max-w-[85vw] h-full bg-[var(--ac-muted-surface)] shadow-2xl flex flex-col border-r border-[var(--ac-line)] overflow-hidden">
                    {railNode(true)}
                  </div>
                  <button
                    type="button"
                    className="flex-1 cursor-default bg-transparent"
                    aria-label="Close conversation drawer"
                    onClick={() => setMobileRailOpen(false)}
                  />
                </div>
              ) : null}

              {/* Document Artifact Bottom Sheet */}
              {panelOpen ? (
                <div className="absolute inset-0 z-40 flex flex-col justify-end bg-black/40 animate-in fade-in duration-150">
                  <button
                    type="button"
                    className="flex-1 cursor-default"
                    aria-label="Close sheet"
                    onClick={() => setPanelOpen(false)}
                  />
                  <div className="ac-sheet relative max-h-[85dvh] w-full rounded-t-3xl bg-[var(--ac-surface)] border-t border-[var(--ac-line)] shadow-2xl flex flex-col overflow-hidden">
                    <div className="flex-1 overflow-y-auto">
                      {panelNode}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 2. Foldable Viewport ('fold-open'): Wide dual-pane split with history access */}
          {viewport === 'fold-open' ? (
            <div className="flex flex-1 h-full min-w-0 divide-x divide-[var(--ac-line)] relative">
              <div className="flex flex-col flex-1 h-full min-w-0">
                {headerNode}
                {threadNode}
                {negotiationNode}
                {composerZoneNode}
              </div>

              {/* Collapsible Document Panel */}
              {panelOpen ? (
                <div className="flex flex-col w-[360px] lg:w-[400px] h-full shrink-0">
                  {panelNode}
                </div>
              ) : null}

              {/* Foldable History Rail Drawer */}
              {mobileRailOpen ? (
                <div className="absolute inset-0 z-50 flex bg-black/40 backdrop-blur-xs animate-in fade-in duration-150">
                  <div className="w-[300px] max-w-[85vw] h-full bg-[var(--ac-muted-surface)] shadow-2xl flex flex-col border-r border-[var(--ac-line)] overflow-hidden">
                    {railNode(true)}
                  </div>
                  <button
                    type="button"
                    className="flex-1 cursor-default bg-transparent"
                    aria-label="Close conversation drawer"
                    onClick={() => setMobileRailOpen(false)}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 3. Tablet Viewport ('tablet'): Collapsible Rail + Central Chat + Slide-out Panel */}
          {viewport === 'tablet' ? (
            <div className="flex flex-1 h-full min-w-0">
              {railNode(false)}
              <div className="flex flex-col flex-1 h-full min-w-0 border-r border-[var(--ac-line)]">
                {headerNode}
                {threadNode}
                {negotiationNode}
                {composerZoneNode}
              </div>
              {panelOpen ? (
                <aside className="w-[340px] shrink-0 h-full border-l border-[var(--ac-line)] bg-[var(--ac-surface)] flex flex-col">
                  {panelNode}
                </aside>
              ) : null}
            </div>
          ) : null}

          {/* 4. Desktop Viewport ('desktop'): Full 3-Column Enterprise Workspace */}
          {viewport === 'desktop' ? (
            <div className="flex flex-1 h-full min-w-0 divide-x divide-[var(--ac-line)]">
              {railNode(false)}
              <div className="flex flex-col flex-1 h-full min-w-0">
                {headerNode}
                {threadNode}
                {negotiationNode}
                {composerZoneNode}
              </div>
              {panelOpen ? (
                <aside className="w-[340px] xl:w-[380px] h-full shrink-0 bg-[var(--ac-surface)]">
                  {panelNode}
                </aside>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
