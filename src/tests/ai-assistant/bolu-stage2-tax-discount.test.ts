/**
 * Stage 2 closure: tax-rate ownership and discount timing.
 *
 * Real commercial interpreter, real derivation and real Calculations.ts.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  createBoluCommercialState,
  describeBoluTaxState,
  interpretBoluCommercialTurn,
  reconcileBoluDiscountTiming,
  type BoluCommercialState,
} from '../../lib/ai-assistant/bolu-commercial-state'
import { deriveCommercialDocumentPayload } from '../../lib/ai-assistant/bolu-commercial-derivation'
import { buildInvoiceCreateProposal, computeAuthoritativeTotals } from '../../lib/ai-assistant/bolu-operations'
import { ProposalCardView } from '../../components/ai-assistant/chat/assistant-chat-parts'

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

test('a model-invented VAT rate is ignored in favour of the default', () => {
  const state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k.', 't1').state
  const derived = deriveCommercialDocumentPayload({
    modelPayload: {
      client_name: 'Tunde',
      items: [{ description: 'Repair work', quantity: 1, unit_price: 35000 }],
      global_vat_percent: 5,
    },
    commercialState: state,
    enforceTaxOwnership: true,
  })
  assert.equal(derived.ok, true)
  if (!derived.ok) return
  assert.equal(derived.payload.global_vat_percent, 7.5)
  assert.ok(derived.warnings.some((warning) => /VAT 5%.*ignored/i.test(warning)))
})

test('a model-invented WHT value is ignored', () => {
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
  assert.equal(derived.ok, true)
  if (!derived.ok) return
  assert.equal(derived.payload.wht, 0)
  assert.ok(derived.warnings.some((warning) => /WHT 5.*ignored/i.test(warning)))
})

test('VAT applicability without a rate uses the standard default', () => {
  const state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k including VAT.', 't1').state
  const vat = state.taxInputs.find((entry) => entry.taxType === 'vat')
  assert.equal(vat?.applicability, 'applies')
  assert.equal(vat?.rate, 7.5)
  assert.equal(state.readyForProposal, true)
  assert.equal(state.questions.some((question) => question.field.startsWith('tax:')), false)
})

test('changing the tax instruction updates the stored tax state', () => {
  let state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k including VAT.', 't1').state
  assert.equal(state.taxInputs.find((entry) => entry.taxType === 'vat')?.rate, 7.5)
  state = turn(state, 'Actually no VAT.', 't2').state
  const vat = state.taxInputs.find((entry) => entry.taxType === 'vat')
  assert.equal(vat?.applicability, 'does-not-apply')
  assert.equal(vat?.rate, 0)
  assert.equal(state.questions.some((question) => question.field === 'tax:vat' && !question.resolved), false)
})

test('tax effects remain owned by Calculations.ts', () => {
  const state = turn(createBoluCommercialState(), 'Cement 100k. VAT 7.5%. No WHT.', 't1').state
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

// ─────────────────────────────────────────────────────────────────────────────
// Tax state distinctions
// ─────────────────────────────────────────────────────────────────────────────

test('unknown, explicit zero, not applicable and confirmed rate stay distinct', () => {
  assert.equal(describeBoluTaxState(createBoluCommercialState(), 'vat'), 'unknown')

  const zero = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k. VAT 0%.', 't1').state
  assert.equal(describeBoluTaxState(zero, 'vat'), 'explicit-zero')

  const notApplicable = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k. No VAT.', 't1').state
  assert.equal(describeBoluTaxState(notApplicable, 'vat'), 'not-applicable')

  const confirmed = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k. VAT 7.5%.', 't1').state
  assert.equal(describeBoluTaxState(confirmed, 'vat'), 'confirmed-rate')
})

test('a model-invented exemption is ignored in favour of the VAT default', () => {
  const state = turn(createBoluCommercialState(), 'Repair work. Everything ₦35k.', 't1').state
  const derived = deriveCommercialDocumentPayload({
    modelPayload: {
      client_name: 'Tunde',
      items: [{ description: 'Repair work', quantity: 1, unit_price: 35000 }],
      global_vat_percent: 0,
    },
    commercialState: state,
    enforceTaxOwnership: true,
  })
  assert.equal(derived.ok, true)
  if (!derived.ok) return
  assert.equal(derived.payload.global_vat_percent, 7.5)
  assert.ok(derived.warnings.some((warning) => /VAT 0%.*ignored/i.test(warning)))
})

test('irrelevant tax treatment produces no question', () => {
  const state = turn(createBoluCommercialState(), 'Hello, what can you do?', 't1').state
  assert.equal(state.questions.some((question) => question.field.startsWith('tax:')), false)
})

// ─────────────────────────────────────────────────────────────────────────────
// Preview disclosure (real financial-breakdown component)
// ─────────────────────────────────────────────────────────────────────────────

function previewProposal(
  timing: 'before_tax' | 'after_tax',
  provenance: 'supplied' | 'clarified' | null,
  vatPercent?: number,
) {
  const proposal = buildInvoiceCreateProposal({
    client_name: 'Tunde',
    items: [{ description: 'Repair work', quantity: 1, unit_price: 35000 }],
    discount: 1000,
    discount_type: 'fixed',
    discount_timing: timing,
    ...(vatPercent !== undefined ? { global_vat_percent: vatPercent } : {}),
  })
  proposal.commercialState = {
    ...createBoluCommercialState(),
    taxInputs: vatPercent !== undefined
      ? [{
          id: 'tax-vat',
          taxType: 'vat',
          rate: vatPercent,
          rateType: 'percent',
          applicability: 'applies',
          provenance: 'supplied',
          sourceTurn: 't1',
          clarificationOutstanding: false,
        }]
      : [],
    billableLines: [{
      id: 'discount-1',
      description: 'Discount',
      quantity: 1,
      unitPrice: 1000,
      source: 'user',
      suggestionId: null,
      home: 'discount',
      amount: 1000,
      chargeLabel: null,
      vatApplicable: false,
      fixedChargeKind: null,
      discountType: 'fixed',
      discountTiming: timing,
    }],
    discountTiming: timing,
    discountTimingProvenance: provenance,
  }
  return proposal
}

test('preview discloses user-supplied discount timing as an instruction', () => {
  const html = renderToStaticMarkup(
    createElement(ProposalCardView, { proposal: previewProposal('before_tax', 'clarified') }),
  )
  assert.match(html, /Discount applied before VAT\./)
  assert.doesNotMatch(html, /default; not confirmed/)
})

test('preview labels a defaulted discount timing as unconfirmed', () => {
  const html = renderToStaticMarkup(
    createElement(ProposalCardView, { proposal: previewProposal('before_tax', null) }),
  )
  assert.match(html, /Discount applied before VAT \(default; not confirmed\)\./)
})

test('preview labels the default VAT rate as the standard rate', () => {
  const html = renderToStaticMarkup(
    createElement(ProposalCardView, { proposal: previewProposal('before_tax', 'clarified') }),
  )
  assert.match(html, /VAT \(7\.5%\) - standard rate/)
})

test('preview labels a user-supplied VAT rate as the user rate', () => {
  const html = renderToStaticMarkup(
    createElement(ProposalCardView, { proposal: previewProposal('before_tax', 'clarified', 5) }),
  )
  assert.match(html, /VAT \(5%\) - your rate/)
})
