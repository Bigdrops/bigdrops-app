/**
 * Stage 2 closure: tax-rate ownership and discount timing.
 *
 * Real commercial interpreter, real derivation and real Calculations.ts.
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createBoluCommercialState,
  interpretBoluCommercialTurn,
  reconcileBoluDiscountTiming,
  type BoluCommercialState,
} from '../../lib/ai-assistant/bolu-commercial-state'
import { deriveCommercialDocumentPayload } from '../../lib/ai-assistant/bolu-commercial-derivation'
import { computeAuthoritativeTotals } from '../../lib/ai-assistant/bolu-operations'

function turn(state: BoluCommercialState, text: string, turnId: string) {
  return interpretBoluCommercialTurn({ state, text, turnId })
}

function vatRate(state: BoluCommercialState): number | null | undefined {
  return state.taxInputs.find((entry) => entry.taxType === 'vat')?.rate
}

// ─────────────────────────────────────────────────────────────────────────────
// Tax ownership
// ─────────────────────────────────────────────────────────────────────────────

test('an explicitly supplied VAT rate is preserved with provenance', () => {
  const state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k. VAT 7.5%.', 't1').state
  const vat = state.taxInputs.find((entry) => entry.taxType === 'vat')
  assert.equal(vat?.rate, 7.5)
  assert.equal(vat?.applicability, 'applies')
  assert.equal(vat?.sourceTurn, 't1')
  assert.ok(vat?.provenance)
})

test('previously established tax information is reused', () => {
  let state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k. VAT 7.5%.', 't1').state
  state = turn(state, 'Add transport fee ₦5k.', 't2').state
  assert.equal(vatRate(state), 7.5)
})

test('a model-invented VAT rate is rejected as an authoritative input', () => {
  const state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k.', 't1').state
  const derived = deriveCommercialDocumentPayload({
    modelPayload: {
      client_name: 'Tunde',
      items: [{ description: 'Repair work', quantity: 1, unit_price: 35000 }],
      global_vat_percent: 7.5,
    },
    commercialState: state,
    enforceTaxOwnership: true,
  })
  assert.equal(derived.ok, false)
  if (!derived.ok) assert.ok(derived.errors.some((error) => /VAT rate 7\.5% is not established/i.test(error)))
})

test('a model-invented WHT value is rejected', () => {
  const state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k.', 't1').state
  const derived = deriveCommercialDocumentPayload({
    modelPayload: {
      client_name: 'Tunde',
      items: [{ description: 'Repair work', quantity: 1, unit_price: 35000 }],
      wht: 5,
      wht_type: 'percent',
    },
    commercialState: state,
    enforceTaxOwnership: true,
  })
  assert.equal(derived.ok, false)
  if (!derived.ok) assert.ok(derived.errors.some((error) => /WHT value 5 is not established/i.test(error)))
})

test('VAT applicability without a rate produces one focused question', () => {
  const state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k including VAT.', 't1').state
  const vat = state.taxInputs.find((entry) => entry.taxType === 'vat')
  assert.equal(vat?.applicability, 'applies')
  assert.equal(vat?.rate, null)
  assert.equal(state.readyForProposal, false)
  assert.match(state.clarification!.question, /VAT rate/i)
  assert.equal(state.questions.filter((question) => question.material && !question.resolved).length, 1)
})

test('changing the tax instruction invalidates the affected clarification', () => {
  let state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k including VAT.', 't1').state
  assert.equal(state.readyForProposal, false)
  state = turn(state, 'Actually no VAT.', 't2').state
  const vat = state.taxInputs.find((entry) => entry.taxType === 'vat')
  assert.equal(vat?.applicability, 'does-not-apply')
  assert.equal(vat?.rate, 0)
  assert.equal(state.questions.some((question) => question.field === 'tax:vat' && !question.resolved), false)
})

test('tax effects remain owned by Calculations.ts', () => {
  const state = turn(createBoluCommercialState(), 'Cement 100k. VAT 7.5%.', 't1').state
  const derived = deriveCommercialDocumentPayload({
    modelPayload: {
      client_name: 'Tunde',
      items: [{ description: 'Cement', quantity: 1, unit_price: 100000 }],
      global_vat_percent: 7.5,
    },
    commercialState: state,
    enforceTaxOwnership: true,
  })
  assert.equal(derived.ok, true)
  if (!derived.ok) return

  const totals = computeAuthoritativeTotals(derived.payload.items, {
    globalVatPercent: derived.payload.global_vat_percent,
  })
  assert.equal(totals.vat, 7500)
  assert.equal(totals.totalPayable, 107500)
  assert.equal((derived.payload as any).total, undefined)
})

// ─────────────────────────────────────────────────────────────────────────────
// Discount timing
// ─────────────────────────────────────────────────────────────────────────────

test('explicit discount timing is preserved', () => {
  const state = turn(
    createBoluCommercialState(),
    'Repair work. Everything ₦35k. Discount 10% after VAT.',
    't1',
  ).state
  assert.equal(state.discountTiming, 'after_tax')
  assert.ok(state.billableLines.some((line) => line.home === 'discount'))
})

test('previously clarified discount timing is reused', () => {
  let state = turn(
    createBoluCommercialState(),
    'Repair work. Everything ₦35k. Discount 10% after VAT.',
    't1',
  ).state
  state = turn(state, 'Add transport fee ₦5k.', 't2').state
  assert.equal(state.discountTiming, 'after_tax')
})

test('unknown timing that changes the payable amount blocks readiness with a question', () => {
  const state = turn(
    createBoluCommercialState(),
    'Repair work. Everything ₦35k. Discount 10%.',
    't1',
  ).state
  assert.equal(state.discountTiming, null)

  const result = reconcileBoluDiscountTiming({
    state,
    beforeTaxTotal: 100000,
    afterTaxTotal: 95000,
  })
  assert.equal(result.state.readyForProposal, false)
  assert.match(result.state.clarification!.question, /before VAT.*after VAT/i)
})

test('a non-material timing ambiguity does not ask', () => {
  const state = turn(
    createBoluCommercialState(),
    'Repair work. Everything ₦35k. Discount 10%.',
    't1',
  ).state
  const result = reconcileBoluDiscountTiming({
    state,
    beforeTaxTotal: 100000,
    afterTaxTotal: 100000,
  })
  assert.equal(result.state.clarification, null)
  assert.equal(result.state.readyForProposal, true)
})

test('changing the discount amount invalidates the prior timing', () => {
  let state = turn(
    createBoluCommercialState(),
    'Repair work. Everything ₦35k. Discount 10% after VAT.',
    't1',
  ).state
  assert.equal(state.discountTiming, 'after_tax')
  state = turn(state, 'Actually discount 5k.', 't2').state
  assert.equal(state.discountTiming, null)
})

test('changing the tax treatment invalidates the prior timing', () => {
  let state = turn(
    createBoluCommercialState(),
    'Repair work. Everything ₦35k. Discount 10% after VAT.',
    't1',
  ).state
  assert.equal(state.discountTiming, 'after_tax')
  state = turn(state, 'VAT 0%.', 't2').state
  assert.equal(state.discountTiming, null)
})
