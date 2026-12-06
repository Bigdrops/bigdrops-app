/**
 * bolu-task-ownership.ts - keeps a new document request from mutating an
 * earlier draft, and defines suspend/resume approval validity.
 */

import type { BoluProposal } from './bolu-operations'
import { proposalContentHash } from './bolu-proposal-integrity'

export type BoluTaskIntent = 'new' | 'merge' | 'ambiguous'

/**
 * DECISION: a different customer or an explicit "new/another invoice" starts a
 * new task. A partial customer match is ambiguous and asked about, never merged.
 */
export function classifyCreateTask(input: {
  previous: BoluProposal | null | undefined
  nextClientName: string | null | undefined
  userText: string
}): { intent: BoluTaskIntent; question?: string } {
  const previous = input.previous
  if (
    !previous ||
    previous.operationType !== 'create-document' ||
    (previous.status !== 'pending_approval' && previous.status !== 'approved_pending_save')
  ) {
    return { intent: 'new' }
  }

  if (/\b(?:new|another|different)\s+(?:invoice|quotation|quote)\b/i.test(input.userText ?? '')) {
    return { intent: 'new' }
  }

  const previousClient = (previous.payload.client_name ?? '').trim()
  const nextClient = (input.nextClientName ?? '').trim()
  if (!previousClient || !nextClient) return { intent: 'merge' }

  const a = previousClient.toLowerCase()
  const b = nextClient.toLowerCase()
  if (a === b) return { intent: 'merge' }

  const words = a.split(/\s+/).filter((word) => word.length >= 3)
  const overlaps = a.includes(b) || b.includes(a) || words.some((word) => b.includes(word))
  if (overlaps) {
    return {
      intent: 'ambiguous',
      question: `Do you mean the open draft for ${previousClient}, or a new document for ${nextClient}?`,
    }
  }
  return { intent: 'new' }
}

/** Pauses a task without discarding its proposal or approvals. */
export function suspendBoluProposal<T extends BoluProposal>(proposal: T): T {
  return { ...proposal, status: 'suspended', gate2Confirmation: null }
}

/**
 * Resumes a suspended task. Gate 1 survives only when it was recorded for the
 * exact version and content being resumed; otherwise it is cleared.
 */
export function resumeBoluProposal<T extends BoluProposal>(proposal: T): {
  proposal: T
  approvalValid: boolean
} {
  const hash = proposalContentHash(proposal)
  const approvalValid =
    proposal.status === 'suspended' &&
    proposal.gate1Approval?.proposalVersion === proposal.proposalVersion &&
    proposal.gate1Approval?.contentHash === hash &&
    proposal.contentHash === hash

  return {
    proposal: {
      ...proposal,
      status: approvalValid ? 'approved_pending_save' : 'pending_approval',
      gate2Confirmation: null,
      ...(approvalValid ? {} : { gate1Approval: null }),
    },
    approvalValid,
  }
}
