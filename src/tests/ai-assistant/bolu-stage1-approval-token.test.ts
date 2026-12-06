/**
 * Stage 1 follow-up: server-signed Gate 1 approval tokens.
 *
 * Behavioural tests: tokens are really signed and verified with HMAC-SHA256,
 * and the API handlers are called with forged, stale, expired, cross-user and
 * replayed inputs against an in-memory proposal store.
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
  recordGate2Confirmation,
} from '../../lib/ai-assistant/bolu-proposal-integrity'
import {
  signApprovalToken,
  verifyApprovalToken,
  type BoluApprovalTokenPayload,
} from '../../lib/ai-assistant/bolu-approval-token'
import {
  handleBoluApprove,
  type BoluApproveDependencies,
} from '../../../api/bolu-approve'
import {
  handleBoluSave,
  type BoluSaveDependencies,
} from '../../../api/bolu-save'

const SECRET = `test-${crypto.randomUUID()}-${crypto.randomUUID()}`
const TENANT = 'entity-1'
const USER = 'user-1'

beforeEach(() => {
  process.env.BOLU_APPROVAL_SECRET = SECRET
})
afterEach(() => {
  delete process.env.BOLU_APPROVAL_SECRET
})

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000)
}

function tokenPayload(overrides: Partial<BoluApprovalTokenPayload> = {}): BoluApprovalTokenPayload {
  const base: BoluApprovalTokenPayload = {
    v: 1,
    jti: crypto.randomUUID(),
    proposalId: 'msg-1',
    proposalVersion: 1,
    contentHash: 'hash-1',
    gate: 'gate1',
    userId: USER,
    iat: nowSeconds(),
    exp: nowSeconds() + 900,
  }
  return { ...base, ...overrides }
}

function expectation(payload: BoluApprovalTokenPayload) {
  return {
    proposalId: payload.proposalId,
    proposalVersion: payload.proposalVersion,
    contentHash: payload.contentHash,
    userId: payload.userId,
    gate: payload.gate,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Token
// ─────────────────────────────────────────────────────────────────────────────

test('a valid token verifies every bound claim', async () => {
  const payload = tokenPayload()
  const token = await signApprovalToken(payload, SECRET)
  const result = await verifyApprovalToken(token, SECRET, expectation(payload))
  assert.equal(result.ok, true)
  if (result.ok) assert.equal(result.payload.jti, payload.jti)
})

test('an altered signature is rejected', async () => {
  const payload = tokenPayload()
  const token = await signApprovalToken(payload, SECRET)
  const last = token[token.length - 1] === 'a' ? 'b' : 'a'
  const tampered = `${token.slice(0, -1)}${last}`
  const result = await verifyApprovalToken(tampered, SECRET, expectation(payload))
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, 'approval_token_signature_invalid')
})

test('an altered version or hash is rejected even with a valid signature', async () => {
  const payload = tokenPayload()
  const token = await signApprovalToken(payload, SECRET)

  const version = await verifyApprovalToken(token, SECRET, {
    ...expectation(payload),
    proposalVersion: payload.proposalVersion + 1,
  })
  assert.equal(version.ok, false)
  if (!version.ok) assert.equal(version.code, 'approval_token_version_mismatch')

  const hash = await verifyApprovalToken(token, SECRET, {
    ...expectation(payload),
    contentHash: 'different-hash',
  })
  assert.equal(hash.ok, false)
  if (!hash.ok) assert.equal(hash.code, 'approval_token_hash_mismatch')
})

test('an expired token is rejected', async () => {
  const payload = tokenPayload({ iat: nowSeconds() - 1000, exp: nowSeconds() - 1 })
  const token = await signApprovalToken(payload, SECRET)
  const result = await verifyApprovalToken(token, SECRET, expectation(payload))
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, 'approval_token_expired')
})

test('a token issued to another user is rejected', async () => {
  const payload = tokenPayload()
  const token = await signApprovalToken(payload, SECRET)
  const result = await verifyApprovalToken(token, SECRET, {
    ...expectation(payload),
    userId: 'user-2',
  })
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, 'approval_token_user_mismatch')
})

// ─────────────────────────────────────────────────────────────────────────────
// In-memory proposal store
// ─────────────────────────────────────────────────────────────────────────────

interface Store {
  message: { id: string; tenant_id: string; conversation_id: string; proposal_payload: BoluProposal; updated_at: string }
  persistCalls: number
}

function createStore(proposal: BoluProposal): Store {
  return {
    message: {
      id: 'msg-1',
      tenant_id: TENANT,
      conversation_id: 'conv-1',
      proposal_payload: proposal,
      updated_at: '2026-01-01T00:00:00.000Z',
    },
    persistCalls: 0,
  }
}

function adminClientFor(store: Store): any {
  let updatePayload: Record<string, unknown> | null = null
  const filters: Record<string, unknown> = {}

  const query: any = {
    select: () => query,
    eq: (key: string, value: unknown) => {
      filters[key] = value
      return query
    },
    maybeSingle: async () => ({
      data: updatePayload ? null : store.message,
      error: null,
    }),
    update: (payload: Record<string, unknown>) => {
      updatePayload = payload
      return query
    },
    then: (resolve: (value: unknown) => void) => {
      if (!updatePayload) {
        resolve({ data: null, error: null })
        return
      }
      const expectedUpdatedAt = filters.updated_at
      const matches = expectedUpdatedAt === undefined || expectedUpdatedAt === store.message.updated_at
      if (matches) {
        store.message = {
          ...store.message,
          ...updatePayload,
          proposal_payload: (updatePayload.proposal_payload as BoluProposal) ?? store.message.proposal_payload,
          updated_at: String(updatePayload.updated_at ?? store.message.updated_at),
        }
        resolve({ data: [{ id: store.message.id }], error: null })
      } else {
        resolve({ data: [], error: null })
      }
    },
  }

  return {
    from: (table: string) => {
      if (table === 'bolu_messages') return query
      if (table === 'bolu_conversations') {
        const conversationQuery: any = {
          select: () => conversationQuery,
          eq: () => conversationQuery,
          maybeSingle: async () => ({
            data: { id: 'conv-1', tenant_id: TENANT, user_id: USER },
            error: null,
          }),
        }
        return conversationQuery
      }
      throw new Error(`Unexpected table ${table}`)
    },
    rpc: async (name: string) => {
      if (name === '_prov_get_schema_name') return { data: 'entity_test_tenant', error: null }
      if (name === 'has_entity_permission') return { data: true, error: null }
      throw new Error(`Unexpected rpc ${name}`)
    },
  }
}

function approveDeps(store: Store, userId = USER): BoluApproveDependencies {
  return {
    resolveUser: async () => ({ user: { id: userId, email: 'user@example.com' }, token: 'token' }),
    getAdminClient: () => adminClientFor(store),
  }
}

function approveRequest(): Request {
  return new Request('http://localhost/api/bolu-approve', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ proposalMessageId: 'msg-1', tenantId: TENANT, entityId: TENANT }),
  })
}

function pendingProposal(): BoluProposal {
  return buildInvoiceCreateProposal({
    client_name: 'Tunde',
    items: [{ description: 'Salt', quantity: 1, unit_price: 15000 }],
  })
}

function confirmedWithToken(jti: string): BoluProposal {
  const approved = approveBoluProposal(pendingProposal())
  const confirmed = recordGate2Confirmation(approved)
  assert.ok(confirmed)
  return { ...confirmed, approvalTokenId: jti }
}

function saveDeps(store: Store, userId = USER): BoluSaveDependencies {
  return {
    resolveUser: async () => ({ user: { id: userId, email: 'user@example.com' }, token: 'token' }),
    getAdminClient: () => adminClientFor(store),
    getUserClient: () => ({}) as any,
    createTenantClient: (() => ({ isReady: true, schemaName: 'entity_test_tenant' })) as any,
    persistProposal: async () => {
      store.persistCalls += 1
      return { success: true, documentId: 'doc-1', documentNumber: 'INV-1' }
    },
  }
}

function saveRequest(proposal: BoluProposal, approvalToken?: string): Request {
  return new Request('http://localhost/api/bolu-save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      proposal,
      tenantId: TENANT,
      entityId: TENANT,
      proposalMessageId: 'msg-1',
      ...(approvalToken ? { approvalToken } : {}),
    }),
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// Approve endpoint
// ─────────────────────────────────────────────────────────────────────────────

test('the approve endpoint issues a token and records Gate 1 for the owner', async () => {
  const store = createStore(pendingProposal())
  const response = await handleBoluApprove(approveRequest(), approveDeps(store))
  const body = await response.json()

  assert.equal(response.status, 200)
  assert.equal(typeof body.token, 'string')
  assert.ok(body.proposal.gate1Approval)
  assert.equal(store.message.proposal_payload.approvalTokenId, body.proposal.approvalTokenId)

  const verified = await verifyApprovalToken(body.token, SECRET, {
    proposalId: 'msg-1',
    proposalVersion: body.proposal.proposalVersion,
    contentHash: body.proposal.contentHash,
    userId: USER,
    gate: 'gate1',
  })
  assert.equal(verified.ok, true)
})

test('the approve endpoint refuses a non-owner', async () => {
  const store = createStore(pendingProposal())
  const response = await handleBoluApprove(approveRequest(), approveDeps(store, 'user-2'))
  assert.equal(response.status, 403)
})

test('the approve endpoint fails closed without the secret', async () => {
  delete process.env.BOLU_APPROVAL_SECRET
  const store = createStore(pendingProposal())
  const response = await handleBoluApprove(approveRequest(), approveDeps(store))
  const body = await response.json()
  assert.equal(response.status, 500)
  assert.equal(body.code, 'approval_secret_missing')
})

// ─────────────────────────────────────────────────────────────────────────────
// Save endpoint
// ─────────────────────────────────────────────────────────────────────────────

test('a forged Gate 1 record without a server token is rejected', async () => {
  const jti = crypto.randomUUID()
  const store = createStore(confirmedWithToken(jti))
  const response = await handleBoluSave(saveRequest(store.message.proposal_payload), saveDeps(store))
  const body = await response.json()

  assert.equal(response.status, 403)
  assert.equal(body.code, 'approval_token_missing')
  assert.equal(store.persistCalls, 0)
})

test('a token with an altered signature is rejected', async () => {
  const jti = crypto.randomUUID()
  const proposal = confirmedWithToken(jti)
  const store = createStore(proposal)
  const payload = tokenPayload({
    jti,
    proposalVersion: proposal.proposalVersion!,
    contentHash: proposal.contentHash!,
  })
  const token = await signApprovalToken(payload, SECRET)
  const tampered = `${token.slice(0, -1)}${token[token.length - 1] === 'a' ? 'b' : 'a'}`

  const response = await handleBoluSave(saveRequest(proposal, tampered), saveDeps(store))
  const body = await response.json()
  assert.equal(response.status, 403)
  assert.equal(body.code, 'approval_token_signature_invalid')
  assert.equal(store.persistCalls, 0)
})

test('a token for another version, hash, user or expiry is rejected', async () => {
  const jti = crypto.randomUUID()
  const proposal = confirmedWithToken(jti)
  const store = createStore(proposal)
  const base = tokenPayload({
    jti,
    proposalVersion: proposal.proposalVersion!,
    contentHash: proposal.contentHash!,
  })

  const cases: Array<{ name: string; payload: BoluApprovalTokenPayload; userId?: string }> = [
    { name: 'version', payload: { ...base, proposalVersion: base.proposalVersion + 1 } },
    { name: 'hash', payload: { ...base, contentHash: 'other-hash' } },
    { name: 'user', payload: base, userId: 'user-2' },
    { name: 'expired', payload: { ...base, iat: nowSeconds() - 1000, exp: nowSeconds() - 1 } },
  ]

  for (const entry of cases) {
    const token = await signApprovalToken(entry.payload, SECRET)
    const response = await handleBoluSave(saveRequest(proposal, token), saveDeps(store, entry.userId))
    assert.equal(response.status, 403, `${entry.name} must be rejected`)
    assert.equal(store.persistCalls, 0, `${entry.name} must not persist`)
  }
})

test('a correction after approval invalidates the outstanding token', async () => {
  const jti = crypto.randomUUID()
  const approved = approveBoluProposal(pendingProposal())
  const withToken: BoluProposal = { ...approved, approvalTokenId: jti }
  const payload = tokenPayload({
    jti,
    proposalVersion: withToken.proposalVersion!,
    contentHash: withToken.contentHash!,
  })
  const token = await signApprovalToken(payload, SECRET)

  const corrected = mergeDocumentCreateProposal(withToken as any, {
    client_name: 'Tunde',
    items: [{ description: 'Charcoal', quantity: 1, unit_price: 7000 }],
  })

  assert.equal(corrected.approvalTokenId, null)
  assert.ok((corrected.proposalVersion ?? 0) > (withToken.proposalVersion ?? 0))

  const result = await verifyApprovalToken(token, SECRET, {
    ...expectation(payload),
    proposalVersion: corrected.proposalVersion!,
    contentHash: corrected.contentHash!,
  })
  assert.equal(result.ok, false)
  if (!result.ok) assert.equal(result.code, 'approval_token_version_mismatch')
})

test('a valid token saves exactly once and a replay is rejected', async () => {
  const jti = crypto.randomUUID()
  const proposal = confirmedWithToken(jti)
  const store = createStore(proposal)
  const payload = tokenPayload({
    jti,
    proposalVersion: proposal.proposalVersion!,
    contentHash: proposal.contentHash!,
  })
  const token = await signApprovalToken(payload, SECRET)

  const first = await handleBoluSave(saveRequest(proposal, token), saveDeps(store))
  assert.equal(first.status, 200)
  assert.equal(store.persistCalls, 1)

  const second = await handleBoluSave(saveRequest(proposal, token), saveDeps(store))
  const body = await second.json()
  assert.equal(second.status, 403)
  assert.equal(body.code, 'approval_token_replayed')
  assert.equal(store.persistCalls, 1, 'the token saved exactly once')
})

test('the save endpoint fails closed without the secret', async () => {
  const jti = crypto.randomUUID()
  const proposal = confirmedWithToken(jti)
  const store = createStore(proposal)
  const token = await signApprovalToken(
    tokenPayload({ jti, proposalVersion: proposal.proposalVersion!, contentHash: proposal.contentHash! }),
    SECRET,
  )
  delete process.env.BOLU_APPROVAL_SECRET
  const response = await handleBoluSave(saveRequest(proposal, token), saveDeps(store))
  const body = await response.json()
  assert.equal(response.status, 500)
  assert.equal(body.code, 'approval_secret_missing')
  assert.equal(store.persistCalls, 0)
})
