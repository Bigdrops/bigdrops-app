/** Deterministic thread state; the real hook talks to Supabase and the AI API. */
import { BOLU_MESSAGES } from '../fixtures'

const noop = () => {}

export function useBoluThread(_options?: unknown) {
  return {
    messages: BOLU_MESSAGES,
    clerkState: 'idle' as const,
    isStreaming: false,
    streamingContent: '',
    activeProposal: null,
    activeProposalMessageId: null,
    error: null as string | null,
    submitMessage: async () => true,
    resubmitPendingTurn: async () => true,
    editUserMessage: async () => true,
    regenerateResponse: async () => true,
    stopStreaming: noop,
    approveGate1: async () => true,
    rejectGate1: async () => true,
    decideGate1Recommendation: async () => true,
    confirmGate2Save: async () => ({ ok: true }) as any,
    cancelGate2Save: noop,
    returnGate1ToReview: async () => true,
    searchProposalClients: async () => ({}) as any,
    selectProposalClient: async () => null,
    resolveProposalClientTerm: async () => ({}) as any,
    createProposalClient: async () => ({}) as any,
    answerBoluClarification: async () => true,
    activeClarification: null,
    clearError: noop,
    refreshThread: async () => {},
  }
}
