/** Deterministic conversation list; the real hook queries Supabase. */
import { BOLU_CONVERSATIONS } from '../fixtures'

export interface BoluConversationSummary {
  id: string
  tenantId: string
  userId: string
  title: string
  module: string
  originRecordId: string | null
  status: 'active' | 'archived' | 'deleted'
  lastMessageAt: string
  scheduledDeletionAt: string | null
  metadata: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

const noop = () => {}

export function useBoluConversations(_options?: unknown) {
  return {
    conversations: BOLU_CONVERSATIONS as BoluConversationSummary[],
    activeConversations: BOLU_CONVERSATIONS as BoluConversationSummary[],
    expiringConversations: [] as BoluConversationSummary[],
    activeConversationId: BOLU_CONVERSATIONS[0].id as string | null,
    activeConversation: BOLU_CONVERSATIONS[0] as BoluConversationSummary | null,
    isLoading: false,
    error: null as string | null,
    createConversation: async () => 'conv-visual-new',
    selectConversation: noop,
    archiveConversation: async () => true,
    restoreConversation: async () => true,
    deleteConversation: async () => true,
    renameConversation: async () => true,
    refreshConversations: async () => {},
  }
}
