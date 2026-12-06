/**
 * Stage 1 approval/save binding.
 *
 * These tests exercise the version/hash contract and the durable-record check
 * in the save handler. They do not touch a database: the handler runs with
 * injected fakes, and persistence is represented by a throwing tenant client so
 * a rejected request proves it never reached a write.
 */

import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import {
  approveBoluProposal,
  buildInvoiceCreateProposal,
  mergeDocumentCreateProposal,
  type BoluProposal,
} from '../../lib/ai-assistant/bolu-operations'
import {
  ensureProposalIntegrity,
  hasValidGate1Approval,
  hasValidGate2Confirmation,
  proposalContentHash,
  recordGate2Confirmation,
  verifyGateApprovals,
} from '../../lib/ai-assistant/bolu-proposal-integrity'
import {
  handleBoluSave,
  type BoluSaveDependencies,
} from '../../../api/bolu-save'

const ITEMS = [{ description: 'Salt', quantity: 1, unit_price: 15000 }]

const TEST_APPROVAL_SECRET = `test-${crypto.randomUUID()}-${crypto.randomUUID()}`
beforeEach(() => {
  process.env.BOLU_APPROVAL_SECRET = TEST_APPROVAL_SECRET
})
afterEach(() => {
  delete process.env.BOLU_APPROVAL_SECRET
})

function freshProposal(overrides: Record<string, unknown> = {}) {
  return buildInvoiceCreateProposal({ client_name: 'Tunde', items: ITEMS, ...overrides })
}

function approvedProposal(): BoluProposal {
  return approveBoluProposal(freshProposal())
}

function confirmedProposal(): BoluProposal {
  const confirmed = recordGate2Confirmation(approvedProposal())
  assert.ok(confirmed, 'Gate 2 must be recordable after Gate 1')
  return confirmed
}

type CreateProposal = Extract<BoluProposal, { operationType: 'create-document' }>

function asCreate(proposal: BoluProposal): CreateProposal {
  assert.equal(proposal.operationType, 'create-document')
  return proposal as CreateProposal
}

// ─────────────────────────────────────────────────────────────────────────────
// Integrity contract
// ─────────────────────────────────────────────────────────────────────────────

test('a new proposal starts at version 1 with a content hash and no approvals', () => {
  const proposal = freshProposal()
  assert.equal(proposal.proposalVersion, 1)
  assert.equal(proposal.contentHash, proposalContentHash(proposal))
  assert.equal(proposal.gate1Approval, null)
  assert.equal(proposal.gate2Confirmation, null)
})

test('a content change bumps the version and clears both approvals', () => {
  const approved = approvedProposal()
  assert.ok(hasValidGate1Approval(approved))

  const edited = ensureProposalIntegrity({
    ...approved,
    payload: { ...asCreate(approved).payload, notes: 'changed after approval' },
  })

  assert.equal(edited.proposalVersion, (approved.proposalVersion ?? 1) + 1)
  assert.notEqual(edited.contentHash, approved.contentHash)
  assert.equal(edited.gate1Approval, null)
  assert.equal(edited.gate2Confirmation, null)
  assert.equal(recordGate2Confirmation(edited), null, 'no Gate 2 without a fresh Gate 1')
})

test('a correction after Gate 1 invalidates the approval and requires re-approval', () => {
  const approved = approvedProposal()
  const corrected = mergeDocumentCreateProposal(approved as any, {
    client_name: 'Tunde',
    items: [{ description: 'Charcoal', quantity: 1, unit_price: 7000 }],
  })

  assert.equal(corrected.opId, approved.opId, 'the operation identity survives')
  assert.ok(
    (corrected.proposalVersion ?? 0) > (approved.proposalVersion ?? 0),
    'the correction is a new version',
  )
  assert.equal(corrected.status, 'pending_approval')
  assert.equal(corrected.gate1Approval, null)
  assert.equal(corrected.gate2Confirmation, null)
})

test('Gate 2 is only recordable for the exact Gate 1 version and hash', () => {
  const approved = approvedProposal()
  const stale = { ...approved, proposalVersion: (approved.proposalVersion ?? 1) - 1 }
  assert.equal(recordGate2Confirmation(stale), null)

  const confirmed = recordGate2Confirmation(approved)
  assert.ok(confirmed)
  assert.ok(hasValidGate2Confirmation(confirmed))
  assert.equal(
    confirmed.gate2Confirmation?.proposalVersion,
    confirmed.gate1Approval?.proposalVersion,
  )
})

test('the submitted body status does not authorize a save', () => {
  const stored = confirmedProposal()
  const submitted = { ...stored, status: 'pending_approval' as const }
  const verification = verifyGateApprovals(stored, submitted)
  assert.equal(verification.ok, true, 'the durable records decide, not the body status')

  const unapproved = freshProposal()
  const bypass = verifyGateApprovals(
    unapproved,
    { ...unapproved, status: 'approved_pending_save' },
  )
  assert.equal(bypass.ok, false)
  if (!bypass.ok) assert.equal(bypass.code, 'gate1_not_verified')
})

test('a stale version/hash is rejected even when the newer proposal is approved', () => {
  const older = approvedProposal()
  const newer = ensureProposalIntegrity({
    ...older,
    payload: { ...asCreate(older).payload, notes: 'newer content' },
    status: 'pending_approval',
  })
  const newerApproved = approveBoluProposal(newer)
  const newerConfirmed = recordGate2Confirmation(newerApproved)
  assert.ok(newerConfirmed)

  const stale = verifyGateApprovals(newerConfirmed, older)
  assert.equal(stale.ok, false)
  if (!stale.ok) assert.equal(stale.code, 'proposal_version_mismatch')
})

// ─────────────────────────────────────────────────────────────────────────────
// Friction regression
// ─────────────────────────────────────────────────────────────────────────────

test('an unapproved draft edit adds no gate and an approved edit needs exactly one re-approval', () => {
  const draft = freshProposal()
  const editedDraft = ensureProposalIntegrity({
    ...draft,
    payload: { ...draft.payload, notes: 'ordinary edit' },
  })
  assert.equal(editedDraft.status, 'pending_approval')
  assert.equal(editedDraft.gate1Approval, null)
  assert.equal(recordGate2Confirmation(editedDraft), null)

  const approved = approveBoluProposal(draft)
  assert.ok(hasValidGate1Approval(approved))
  const editedApproved = ensureProposalIntegrity({
    ...approved,
    payload: { ...asCreate(approved).payload, notes: 'edit after approval' },
  })
  assert.equal(editedApproved.gate1Approval, null)
  assert.equal(recordGate2Confirmation(editedApproved), null)

  const reapproved = approveBoluProposal({ ...editedApproved, status: 'pending_approval' })
  assert.ok(hasValidGate1Approval(reapproved))
  assert.equal(reapproved.proposalVersion, editedApproved.proposalVersion, 'one re-approval, no extra version')
})

// ─────────────────────────────────────────────────────────────────────────────
// /api/bolu-save handler
// ─────────────────────────────────────────────────────────────────────────────

function saveDependencies(stored: BoluProposal | null): {
  deps: BoluSaveDependencies
  state: { updateCalled: boolean; tenantClientCalled: boolean }
} {
  const state = { updateCalled: false, tenantClientCalled: false }

  const messageQuery: any = {
    select: () => messageQuery,
    eq: () => messageQuery,
    maybeSingle: async () => ({
      data: stored
        ? { id: 'msg-1', tenant_id: 'entity-1', proposal_payload: stored }
        : null,
      error: null,
    }),
    update: () => {
      state.updateCalled = true
      return messageQuery
    },
  }

  const adminClient: any = {
    from: () => messageQuery,
    rpc: async () => ({ data: 'entity_test_tenant', error: null }),
  }

  const deps: BoluSaveDependencies = {
    resolveUser: async () => ({ user: { id: 'user-1', email: 'user@example.com' }, token: 'token' }),
    getAdminClient: () => adminClient,
    getUserClient: () => ({}) as any,
    createTenantClient: (() => {
      state.tenantClientCalled = true
      throw new Error('persistence must not be reached')
    }) as any,
  }

  return { deps, state }
}

function saveRequest(proposal: BoluProposal, status = proposal.status): Request {
  return new Request('http://localhost/api/bolu-save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      proposal: { ...proposal, status },
      tenantId: 'entity-1',
      entityId: 'entity-1',
      proposalMessageId: 'msg-1',
    }),
  })
}

test('BYPASS: a body marked approved_pending_save with no durable approvals is rejected before persistence', async () => {
  const unapproved = freshProposal()
  const { deps, state } = saveDependencies(unapproved)

  const response = await handleBoluSave(saveRequest(unapproved, 'approved_pending_save'), deps)
  const body = await response.json()

  assert.equal(response.status, 403)
  assert.equal(body.code, 'gate1_not_verified')
  assert.equal(state.tenantClientCalled, false, 'no persistence attempted')
  assert.equal(state.updateCalled, false, 'no message row was written')
})

test('STALE: an older version/hash cannot save the newer approved proposal', async () => {
  const older = approvedProposal()
  const newer = mergeDocumentCreateProposal(older as any, {
    client_name: 'Tunde',
    items: [{ description: 'Charcoal', quantity: 1, unit_price: 7000 }],
  })
  const newerConfirmed = recordGate2Confirmation(approveBoluProposal(newer))
  assert.ok(newerConfirmed)
  assert.ok((newerConfirmed.proposalVersion ?? 0) > (older.proposalVersion ?? 0))

  const { deps, state } = saveDependencies(newerConfirmed)

  const response = await handleBoluSave(saveRequest(older), deps)
  const body = await response.json()

  assert.equal(response.status, 403)
  assert.equal(body.code, 'proposal_version_mismatch')
  assert.equal(state.tenantClientCalled, false)
  assert.equal(state.updateCalled, false, 'the newer proposal row was not modified')
})
