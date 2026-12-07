/**
 * Deterministic fixture data shared by the visual-regression mocks.
 *
 * Timestamps are fixed so screenshots never depend on the clock, and all
 * strings are plain ASCII so rendering never depends on a fallback font.
 */
import type { BoluPageContext } from '@/lib/ai-assistant/bolu-context'
import type { ProductionBoluMessage } from '@/lib/ai-assistant/hooks/types'

export const FIXED_ISO = '2026-11-20T09:30:00.000Z'

export const BOLU_PAGE_CONTEXT: BoluPageContext = {
  formState: 'none',
  origin: {
    pathname: '/dashboard',
    page: 'Dashboard',
    module: 'dashboard',
    launcher: 'dashboard',
  },
  filters: {},
  record: null,
}

export const BOLU_CONVERSATIONS = [
  {
    id: 'conv-visual-1',
    tenantId: 'tenant-visual',
    userId: 'user-visual',
    title: 'Invoice for Acme Ltd',
    module: 'invoice',
    originRecordId: null,
    status: 'active' as const,
    lastMessageAt: FIXED_ISO,
    scheduledDeletionAt: null,
    metadata: {},
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
  },
  {
    id: 'conv-visual-2',
    tenantId: 'tenant-visual',
    userId: 'user-visual',
    title: 'Outstanding receivables',
    module: 'receivables',
    originRecordId: null,
    status: 'active' as const,
    lastMessageAt: FIXED_ISO,
    scheduledDeletionAt: null,
    metadata: {},
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
  },
  {
    id: 'conv-visual-3',
    tenantId: 'tenant-visual',
    userId: 'user-visual',
    title: 'Find quotation Q-1042',
    module: 'quotation',
    originRecordId: null,
    status: 'active' as const,
    lastMessageAt: FIXED_ISO,
    scheduledDeletionAt: null,
    metadata: {},
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
  },
]

export const BOLU_MESSAGES: ProductionBoluMessage[] = [
  {
    id: 'msg-visual-1',
    conversationId: 'conv-visual-1',
    tenantId: 'tenant-visual',
    senderId: 'user-visual',
    role: 'user',
    content: 'Create an invoice for Acme Ltd - three solar panels at NGN 145,000 each.',
    status: 'completed',
    proposal: null,
    records: null,
    metadata: {},
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
  },
  {
    id: 'msg-visual-2',
    conversationId: 'conv-visual-1',
    tenantId: 'tenant-visual',
    senderId: null,
    role: 'assistant',
    content:
      'I drafted the invoice for Acme Ltd: 3 solar panels at NGN 145,000 each, subtotal NGN 435,000. Review the line items and approve when you are ready to save.',
    status: 'completed',
    proposal: null,
    records: null,
    metadata: {},
    createdAt: FIXED_ISO,
    updatedAt: FIXED_ISO,
  },
]
