/**
 * Stage 2: commercial interpretation and suggestion state.
 *
 * These cases call the real commercial-state functions and the real proposal /
 * calculation functions. They do not match source text.
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  acceptBoluSuggestion,
  createBoluCommercialState,
  findDuplicateBillableAmounts,
  interpretBoluCommercialTurn,
  reconcileBoluSuppliedTotal,
  type BoluCommercialState,
} from '../../lib/ai-assistant/bolu-commercial-state'
import {
  approveBoluProposal,
  buildInvoiceCreateProposal,
  computeAuthoritativeTotals,
  validateInvoiceCreateInput,
  type BoluProposal,
} from '../../lib/ai-assistant/bolu-operations'
import {
  ensureProposalIntegrity,
  hasValidGate1Approval,
} from '../../lib/ai-assistant/bolu-proposal-integrity'

function turn(state: BoluCommercialState, text: string, turnId: string) {
  return interpretBoluCommercialTurn({ state, text, turnId })
}

type CreateProposal = Extract<BoluProposal, { operationType: 'create-document' }>
function asCreate(proposal: BoluProposal): CreateProposal {
  assert.equal(proposal.operationType, 'create-document')
  return proposal as CreateProposal
}

// ─────────────────────────────────────────────────────────────────────────────
// T1 - Tecno four-turn anchor
// ─────────────────────────────────────────────────────────────────────────────

test('T1: the Tecno amount stays ambiguous through turn 2 and resolves on turn 3', () => {
  let state = createBoluCommercialState()

  let result = turn(state, 'Repair work on hostel 60kva genset / Labour and transport 35k', 't1')
  state = result.state
  assert.equal(state.readyForProposal, false)
  assert.ok(state.clarification, 'turn 1 must ask')
  assert.equal(state.billableLines.length, 0, 'no financial line before the role is resolved')
  assert.equal(state.suppliedAmounts.length, 1)
  assert.equal(state.suppliedAmounts[0].amount, 35000)
  assert.equal(state.suppliedAmounts[0].interpretedRole, 'unresolved')

  result = turn(state, "That's all.", 't2')
  state = result.state
  assert.equal(state.readyForProposal, false, 'turn 2 does not resolve the amount role')
  assert.ok(state.clarification, 'the clarification stays active after turn 2')
  assert.equal(state.billableLines.length, 0, 'no proposal after turn 2')

  result = turn(state, "It's everything. For 35k.", 't3')
  state = result.state
  assert.equal(state.readyForProposal, true)
  assert.equal(state.clarification, null)
  assert.equal(state.billableLines.length, 1)
  assert.equal(state.billableLines[0].unitPrice, 35000)
  assert.equal(state.suppliedAmounts[0].provenance, 'clarified')
  assert.equal(state.suppliedAmounts[0].interpretedRole, 'all-inclusive-total')
  assert.deepEqual([...state.serviceScope.includedActivities].sort(), ['labour', 'transportation'])

  result = turn(state, "Bro everything together. What's the difference between generator repair and labour. It's a service invoice.", 't4')
  state = result.state
  assert.equal(state.billableLines.length, 1, 'turn 4 must not split the service')
  assert.equal(state.readyForProposal, true)
})

// ─────────────────────────────────────────────────────────────────────────────
// T2 / T3 - act without asking
// ─────────────────────────────────────────────────────────────────────────────

test('T2: an explicit all-in amount is clear and produces one service line', () => {
  const result = turn(
    createBoluCommercialState(),
    'Prepare an invoice for Tecno. Repair work on the hostel 60kVA generator. Everything ₦35k.',
    't1',
  )
  assert.equal(result.state.readyForProposal, true)
  assert.equal(result.state.clarification, null)
  assert.equal(result.state.billableLines.length, 1)
  assert.equal(result.state.billableLines[0].unitPrice, 35000)
  assert.equal(result.state.billableLines[0].quantity, 1)
  assert.doesNotMatch(result.state.billableLines[0].description, /tecno/i)
  assert.equal(
    result.state.billableLines.some((line) => /\blabour\b|\btransport/i.test(line.description)),
    false,
    'no invented labour/transport lines',
  )
})

test('T3: a unit price with a quantity is clear', () => {
  const result = turn(
    createBoluCommercialState(),
    'Invoice for 20 pieces of 4mm cable at ₦2,500 each.',
    't1',
  )
  assert.equal(result.state.readyForProposal, true)
  assert.equal(result.state.clarification, null)
  assert.equal(result.state.billableLines.length, 1)
  assert.equal(result.state.billableLines[0].quantity, 20)
  assert.equal(result.state.billableLines[0].unitPrice, 2500)
  assert.match(result.state.billableLines[0].description, /4mm cable/i)
})

// ─────────────────────────────────────────────────────────────────────────────
// T4 - ask when the role is material
// ─────────────────────────────────────────────────────────────────────────────

test('T4: an amount attached to activities asks one focused role question', () => {
  const result = turn(
    createBoluCommercialState(),
    'Generator repair, labour and transport ₦35k.',
    't1',
  )
  assert.equal(result.state.readyForProposal, false)
  assert.equal(result.state.billableLines.length, 0)
  assert.ok(result.state.clarification)
  assert.match(result.state.clarification.question, /complete|total|only|additional/i)
  assert.equal(
    result.state.questions.filter((question) => !question.resolved && question.material).length,
    1,
    'one focused question',
  )

  // Gate 1 cannot approve a proposal whose commercial role is unresolved.
  const proposal = buildInvoiceCreateProposal({
    client_name: 'Tunde',
    items: [{ description: 'Generator repair', quantity: 1, unit_price: 35000 }],
  })
  proposal.commercialState = result.state
  const blocked = approveBoluProposal(proposal)
  assert.equal(blocked.status, 'pending_approval')
  assert.equal(blocked.gate1Approval, null)
})

// ─────────────────────────────────────────────────────────────────────────────
// T5 / T6 - suggestions never become billable without an explicit action
// ─────────────────────────────────────────────────────────────────────────────

test('T5: a service request acts, and offers non-billable suggestions', () => {
  const result = turn(
    createBoluCommercialState(),
    'Prepare a quotation for supply and installation of CCTV.',
    't1',
  )
  assert.equal(result.state.readyForProposal, true, 'the request itself is actionable')
  assert.equal(result.state.billableLines.length, 0)
  const offered = result.state.suggestions.filter((suggestion) => suggestion.status === 'offered')
  assert.ok(offered.length >= 3)
  assert.ok(offered.some((suggestion) => /install/i.test(suggestion.description)))
  assert.ok(offered.some((suggestion) => /cabl/i.test(suggestion.description)))
  assert.ok(offered.some((suggestion) => /config/i.test(suggestion.description)))
  assert.ok(offered.every((suggestion) => suggestion.amount === null))
})

test('T6: a suggestion becomes billable only through the explicit action, with a user amount', () => {
  const base = turn(
    createBoluCommercialState(),
    'Prepare a quotation for supply and installation of CCTV.',
    't1',
  ).state
  const suggestion = base.suggestions.find((entry) => entry.status === 'offered')
  assert.ok(suggestion)

  const accepted = acceptBoluSuggestion({
    state: base,
    suggestionId: suggestion.id,
    turnId: 't2',
    amount: 15000,
  })
  assert.equal(accepted.state.billableLines.length, 1)
  assert.equal(accepted.state.billableLines[0].unitPrice, 15000)
  assert.equal(accepted.state.billableLines[0].suggestionId, suggestion.id)
  const stored = accepted.state.suggestions.find((entry) => entry.id === suggestion.id)
  assert.equal(stored?.status, 'accepted')
  assert.equal(stored?.promotedByTurn, 't2')

  // Without a user amount, the suggestion cannot become a billable line.
  const withoutAmount = acceptBoluSuggestion({
    state: base,
    suggestionId: suggestion.id,
    turnId: 't3',
  })
  assert.equal(withoutAmount.state.billableLines.length, 0)
  assert.equal(withoutAmount.state.readyForProposal, false)
  assert.ok(withoutAmount.state.clarification)
})

// ─────────────────────────────────────────────────────────────────────────────
// T7 / T8 - missing and conflicting values are surfaced
// ─────────────────────────────────────────────────────────────────────────────

test('T7: a missing unit price is asked for, never replaced with zero', () => {
  const result = turn(createBoluCommercialState(), 'Quote for 5 cable trays.', 't1')
  assert.equal(result.state.readyForProposal, false)
  assert.equal(result.state.billableLines.length, 0)
  assert.ok(result.state.clarification)
  assert.match(result.state.clarification.question, /price/i)
})

test('T8: a supplied total that disagrees with the calculation blocks readiness', () => {
  let state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k.', 't1').state
  assert.equal(state.billableLines.length, 1)
  state = {
    ...state,
    billableLines: [{ ...state.billableLines[0], unitPrice: 45000 }],
  }

  const result = reconcileBoluSuppliedTotal({ state, calculatedTotal: 45000 })
  assert.equal(result.state.readyForProposal, false)
  assert.equal(result.state.suppliedAmounts[0].validation, 'conflicts-with-calculation')
  assert.ok(result.state.clarification)
  assert.match(result.state.clarification.question, /35,000|45,000/)
  assert.equal(result.state.billableLines[0].unitPrice, 45000, 'no invented discount or adjustment')
})

// ─────────────────────────────────────────────────────────────────────────────
// T9 - one billable home per amount
// ─────────────────────────────────────────────────────────────────────────────

test('T9: the same amount as a line and a fixed charge is rejected', () => {
  const duplicates = findDuplicateBillableAmounts({
    itemAmounts: [35000],
    extraChargeAmounts: [],
    fixedChargeAmounts: [35000],
  })
  assert.equal(duplicates.length, 1)
  assert.deepEqual([...duplicates[0].homes].sort(), ['fixed-charges', 'items'])

  const validation = validateInvoiceCreateInput({
    client_name: 'Tunde',
    items: [{ description: 'Repair work', quantity: 1, unit_price: 35000 }],
    transportation: 35000,
  })
  assert.equal(validation.valid, false)
  assert.ok(validation.errors.some((error) => /more than once|duplicate/i.test(error)))
})

// ─────────────────────────────────────────────────────────────────────────────
// T10 - non-material detail does not cause friction
// ─────────────────────────────────────────────────────────────────────────────

test('T10: an optional missing PO number does not block the proposal', () => {
  const result = turn(
    createBoluCommercialState(),
    'Invoice for 2 solar panels at 50k each. No PO number.',
    't1',
  )
  assert.equal(result.state.readyForProposal, true)
  assert.equal(result.state.questions.length, 0)
  assert.equal(result.state.billableLines.length, 1)
  assert.equal(result.state.billableLines[0].quantity, 2)
})

// ─────────────────────────────────────────────────────────────────────────────
// T11 / T12 - calculation ownership and approval invalidation
// ─────────────────────────────────────────────────────────────────────────────

test('T11: preview totals come from Calculations.ts, and model totals are stripped', () => {
  const items = [{ description: 'Salt', quantity: 2, unit_price: 15000 }]
  const proposal = buildInvoiceCreateProposal({ client_name: 'Tunde', items })
  const expected = computeAuthoritativeTotals(items)

  assert.equal(proposal.computedTotals.subtotal, expected.subtotal)
  assert.equal(proposal.computedTotals.total, expected.totalPayable)
  assert.equal(proposal.computedTotals.vat, expected.vat)

  const validation = validateInvoiceCreateInput({
    client_name: 'Tunde',
    items,
    total: 999999,
    subtotal: 1,
    vat: 2,
  })
  assert.equal(validation.valid, true)
  assert.equal((validation.data as any).total, undefined)
  assert.equal((validation.data as any).subtotal, undefined)
  assert.equal((validation.data as any).vat, undefined)
})

test('T12: a commercial change after approval invalidates the prior approval', () => {
  const proposal = buildInvoiceCreateProposal({
    client_name: 'Tunde',
    items: [{ description: 'Salt', quantity: 1, unit_price: 15000 }],
  })
  const approved = approveBoluProposal(proposal)
  assert.ok(hasValidGate1Approval(approved))

  const changed = ensureProposalIntegrity({
    ...approved,
    payload: { ...asCreate(approved).payload, transportation: 5000 },
  })
  assert.notEqual(changed.contentHash, approved.contentHash)
  assert.equal(changed.proposalVersion, (approved.proposalVersion ?? 1) + 1)
  assert.equal(changed.gate1Approval, null)
  assert.equal(changed.gate2Confirmation, null)
})
