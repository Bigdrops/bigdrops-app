/**
 * Stage 2 follow-up: Gap A (commercial-state persistence) and Gap B
 * (VAT/discount basis clarification).
 *
 * Real functions only: the commercial interpreter/reconciler, the proposal
 * builder, the derivation path, and the Gate 2 save handler with an injected
 * persistence boundary.
 */

import test, { afterEach, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import {
  createBoluCommercialState,
  interpretBoluCommercialTurn,
  reconcileBoluSuppliedTotal,
  type BoluCommercialState,
} from '../../lib/ai-assistant/bolu-commercial-state'
import { deriveCommercialDocumentPayload } from '../../lib/ai-assistant/bolu-commercial-derivation'
import { interpretBoluProposal } from '../../lib/ai-assistant/bolu-proposal-engine'
import {
  approveBoluProposal,
  buildInvoiceCreateProposal,
  type BoluProposal,
} from '../../lib/ai-assistant/bolu-operations'
import {
  ensureProposalIntegrity,
  recordGate2Confirmation,
} from '../../lib/ai-assistant/bolu-proposal-integrity'
import { signApprovalToken } from '../../lib/ai-assistant/bolu-approval-token'
import { handleBoluSave, type BoluSaveDependencies } from '../../../api/bolu-save'

const SECRET = `test-${crypto.randomUUID()}-${crypto.randomUUID()}`
const TENANT = 'entity-1'
const USER = 'user-1'

beforeEach(() => {
  process.env.BOLU_APPROVAL_SECRET = SECRET
})
afterEach(() => {
  delete process.env.BOLU_APPROVAL_SECRET
})

function turn(state: BoluCommercialState, text: string, turnId: string) {
  return interpretBoluCommercialTurn({ state, text, turnId })
}

function allInState(text = 'Repair work. Everything ₦35k.'): BoluCommercialState {
  return turn(createBoluCommercialState(), text, 't1').state
}

// ─────────────────────────────────────────────────────────────────────────────
// Gap B - basis clarification
// ─────────────────────────────────────────────────────────────────────────────

test('Gap B Test 1: an unclear VAT basis is asked, not guessed', () => {
  const result = reconcileBoluSuppliedTotal({
    state: allInState(),
    calculatedTotal: 37625,
    preTaxTotal: 35000,
    vatApplicable: true,
  })
  assert.equal(result.state.readyForProposal, false)
  assert.ok(result.state.clarification)
  assert.match(result.state.clarification.question, /inclusive of VAT/i)
  assert.equal(result.state.suppliedAmounts[0].validation, 'unvalidated')
})

test('Gap B Test 2: no VAT or discount means no basis question', () => {
  const result = reconcileBoluSuppliedTotal({
    state: allInState(),
    calculatedTotal: 35000,
    preTaxTotal: 35000,
    vatApplicable: false,
    discountApplicable: false,
  })
  assert.equal(result.state.readyForProposal, true)
  assert.equal(result.state.clarification, null)
  assert.equal(result.state.suppliedAmounts[0].validation, 'consistent-with-calculation')
})

test('Gap B Test 3: an explicitly stated basis is reused, not asked again', () => {
  // The rate is now explicit: "including VAT" establishes the basis, but the
  // rate itself must still be supplied (tax ownership, Stage 2 closure).
  const state = allInState('Repair work. Everything ₦35k including VAT at 7.5%.')
  assert.equal(state.suppliedAmounts[0].basis, 'vat-inclusive')

  const result = reconcileBoluSuppliedTotal({
    state,
    calculatedTotal: 35000,
    preTaxTotal: 32558.14,
    vatApplicable: true,
  })
  assert.equal(result.state.readyForProposal, true)
  assert.equal(result.state.clarification, null)
  assert.equal(result.state.suppliedAmounts[0].validation, 'consistent-with-calculation')
})

test('Gap B Test 4: a clarified answer is stored with provenance and not asked again', () => {
  let state = allInState('Repair work. Everything ₦35k. Labour and transport included.')
  let result = reconcileBoluSuppliedTotal({
    state,
    calculatedTotal: 37625,
    preTaxTotal: 35000,
    vatApplicable: true,
  })
  assert.equal(result.state.readyForProposal, false)
  assert.match(result.state.clarification!.question, /inclusive of VAT/i)

  state = turn(result.state, 'It includes VAT.', 't2').state
  const amount = state.suppliedAmounts[0]
  assert.equal(amount.basis, 'vat-inclusive')
  assert.equal(amount.basisProvenance, 'clarified')
  assert.equal(amount.basisSourceTurn, 't2')
  assert.equal(state.questions.some((question) => question.field === 'amountBasis'), false)

  result = reconcileBoluSuppliedTotal({
    state,
    calculatedTotal: 35000,
    preTaxTotal: 32558.14,
    vatApplicable: true,
  })
  assert.equal(result.state.readyForProposal, true)
  assert.equal(result.state.suppliedAmounts[0].validation, 'consistent-with-calculation')
})

test('Gap B Test 5: a changed amount invalidates only the affected basis', () => {
  let state = allInState('Repair work. Everything ₦35k. Labour and transport included.')
  state = reconcileBoluSuppliedTotal({
    state,
    calculatedTotal: 37625,
    preTaxTotal: 35000,
    vatApplicable: true,
  }).state
  state = turn(state, 'It includes VAT.', 't2').state
  assert.equal(state.suppliedAmounts[0].basis, 'vat-inclusive')
  assert.deepEqual([...state.serviceScope.includedActivities].sort(), ['labour', 'transportation'])

  state = turn(state, 'Actually make it 40k.', 't3').state
  assert.equal(state.suppliedAmounts[0].amount, 40000)
  assert.equal(state.suppliedAmounts[0].basis, null, 'the old basis no longer applies')
  assert.equal(state.suppliedAmounts[0].basisSourceTurn, null)
  assert.deepEqual(
    [...state.serviceScope.includedActivities].sort(),
    ['labour', 'transportation'],
    'unrelated clarified facts are kept',
  )

  const result = reconcileBoluSuppliedTotal({
    state,
    calculatedTotal: 43000,
    preTaxTotal: 40000,
    vatApplicable: true,
  })
  assert.equal(result.state.readyForProposal, false)
  assert.match(result.state.clarification!.question, /40,000.*inclusive of VAT/i)
})

// ─────────────────────────────────────────────────────────────────────────────
// Gap A - persistence from the commercial state
// ─────────────────────────────────────────────────────────────────────────────

interface Store {
  message: {
    id: string
    tenant_id: string
    proposal_payload: BoluProposal
    updated_at: string
  }
  persistedPayloads: unknown[]
}

function createStore(proposal: BoluProposal): Store {
  return {
    message: {
      id: 'msg-1',
      tenant_id: TENANT,
      proposal_payload: proposal,
      updated_at: '2026-01-01T00:00:00.000Z',
    },
    persistedPayloads: [],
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
    maybeSingle: async () => ({ data: updatePayload ? null : store.message, error: null }),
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
      throw new Error(`Unexpected table ${table}`)
    },
    rpc: async (name: string) => {
      if (name === '_prov_get_schema_name') return { data: 'entity_test_tenant', error: null }
      if (name === 'has_entity_permission') return { data: true, error: null }
      throw new Error(`Unexpected rpc ${name}`)
    },
  }
}

function saveDeps(store: Store): BoluSaveDependencies {
  return {
    resolveUser: async () => ({ user: { id: USER, email: 'user@example.com' }, token: 'token' }),
    getAdminClient: () => adminClientFor(store),
    getUserClient: () => ({}) as any,
    createTenantClient: (() => ({ isReady: true, schemaName: 'entity_test_tenant' })) as any,
    persistProposal: async (input) => {
      store.persistedPayloads.push(
        input.proposal.operationType === 'create-document' ? input.proposal.payload : null,
      )
      return { success: true, documentId: 'doc-1', documentNumber: 'INV-1' }
    },
  }
}

async function approvedProposalWithToken(proposal: BoluProposal): Promise<{
  proposal: BoluProposal
  token: string
}> {
  const approved = approveBoluProposal(proposal)
  const confirmed = recordGate2Confirmation(approved)
  assert.ok(confirmed)
  const jti = crypto.randomUUID()
  const withToken: BoluProposal = { ...confirmed, approvalTokenId: jti }
  const now = Math.floor(Date.now() / 1000)
  const token = await signApprovalToken(
    {
      v: 1,
      jti,
      proposalId: 'msg-1',
      proposalVersion: withToken.proposalVersion!,
      contentHash: withToken.contentHash!,
      gate: 'gate1',
      userId: USER,
      iat: now,
      exp: Math.floor(new Date(withToken.expiresAt).getTime() / 1000),
    },
    SECRET,
  )
  return { proposal: withToken, token }
}

test('Gap A: Gate 2 persists exactly one authorised home derived from the commercial state', async () => {
  // The model duplicates ₦35,000 as an item and as transportation.
  const modelPayload = {
    client_name: 'Tunde',
    items: [{ description: 'Repair work', quantity: 1, unit_price: 35000 }],
    transportation: 35000,
  }
  const built = buildInvoiceCreateProposal(modelPayload)
  const commercial = allInState()
  assert.equal(commercial.billableLines.length, 1)
  assert.equal(commercial.billableLines[0].home, 'item')

  const derived = deriveCommercialDocumentPayload({
    modelPayload: built.payload,
    commercialState: commercial,
  })
  assert.equal(derived.ok, true)
  if (!derived.ok) return

  assert.equal(derived.payload.items.length, 1)
  assert.equal(derived.payload.items[0].unit_price, 35000)
  assert.equal(derived.payload.transportation ?? 0, 0)
  assert.equal(derived.payload.extra_charges?.length ?? 0, 0)

  const proposal = ensureProposalIntegrity({
    ...built,
    payload: derived.payload,
    commercialState: commercial,
  })
  const { proposal: storedProposal, token } = await approvedProposalWithToken(proposal)
  const store = createStore(storedProposal)

  const response = await handleBoluSave(
    new Request('http://localhost/api/bolu-save', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        proposal: storedProposal,
        tenantId: TENANT,
        entityId: TENANT,
        proposalMessageId: 'msg-1',
        approvalToken: token,
      }),
    }),
    saveDeps(store),
  )

  assert.equal(response.status, 200)
  assert.equal(store.persistedPayloads.length, 1)
  const persisted = store.persistedPayloads[0] as any
  assert.equal(persisted.items.length, 1)
  assert.equal(persisted.items[0].unit_price, 35000)
  assert.equal(persisted.transportation ?? 0, 0)
})

test('Gap A: the real interpretation path blocks an unsupported model value', async () => {
  const tenantClient: any = {
    isReady: true,
    schemaName: 'entity_test_tenant',
    from: () => {
      const query: any = {
        select: () => query,
        is: () => query,
        or: () => query,
        ilike: () => query,
        limit: async () => ({ data: [], error: null }),
      }
      return query
    },
  }
  const rawText = `\`\`\`json
${JSON.stringify({
  bolu_operation: {
    operationType: 'create-document',
    documentFamily: 'invoice',
    payload: {
      client_name: 'Tunde',
      items: [{ description: 'Repair work', quantity: 1, unit_price: 35000 }],
      extra_charges: [{ label: 'Mystery', value: 10000, vatApplicable: false }],
    },
  },
})}
\`\`\``

  const interpretation = await interpretBoluProposal({
    rawText,
    tenantClient,
    canRead: () => true,
    userText: 'Repair work. Everything ₦35k.',
    enforceCommercialState: true,
  })
  assert.ok(interpretation.proposal, interpretation.finalText)
  const proposal = interpretation.proposal as any
  assert.equal(proposal.commercialState.readyForProposal, false)
  assert.ok(
    proposal.commercialState.questions.some(
      (question: any) => question.field === 'commercialDiscrepancy',
    ),
  )
  assert.equal(proposal.payload.items.length, 0, 'an unsupported value must not leak a billable line')
})

test('Gap A: an unsupported model financial value blocks instead of being dropped', () => {
  const built = buildInvoiceCreateProposal({
    client_name: 'Tunde',
    items: [{ description: 'Repair work', quantity: 1, unit_price: 35000 }],
    extra_charges: [{ label: 'Mystery', value: 10000, vatApplicable: false }],
  })
  const commercial = allInState()

  const derived = deriveCommercialDocumentPayload({
    modelPayload: built.payload,
    commercialState: commercial,
  })
  assert.equal(derived.ok, false)
  if (derived.ok) return
  assert.ok(derived.errors.some((error) => /10,000.*not represented/i.test(error)))
})
