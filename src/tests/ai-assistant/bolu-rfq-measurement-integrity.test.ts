/**
 * Defect 1 regression: technical measurements must never become monetary
 * amounts, and an unpriced RFQ table stays unpriced and asks for unit prices.
 *
 * These tests call the real commercial-state and commercial-language parsers.
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createBoluCommercialState,
  extractSuppliedAmounts,
  interpretBoluCommercialTurn,
} from '../../lib/ai-assistant/bolu-commercial-state'
import {
  parseCommercialList,
  parseMarkdownCommercialTable,
  parseCommercialAmount,
} from '../../lib/ai-assistant/bolu-commercial-language'
import { interpretBoluProposal } from '../../lib/ai-assistant/bolu-proposal-engine'

const RFQ_TABLE = [
  '| # | Description | Unit | Qty |',
  '|---|-------------|------|-----|',
  '| 1 | Copper cable 2.5mm | metre | 20 |',
  '| 2 | PVC conduit 1.5m | length | 10 |',
].join('\n')

function createQuietTenantClient() {
  return {
    isReady: true,
    schemaName: 'entity_test_tenant',
    from: () => {
      const query: any = {
        select: () => query,
        is: () => query,
        or: () => query,
        ilike: () => query,
        eq: () => query,
        limit: async () => ({ data: [], error: null }),
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => ({ data: null, error: null }),
      }
      return query
    },
    rpc: async () => ({ data: null, error: null }),
  } as any
}

// ─────────────────────────────────────────────────────────────────────────────
// Measurements are not money
// ─────────────────────────────────────────────────────────────────────────────

test('measurement tokens with unit suffixes are not monetary amounts', () => {
  for (const measurement of [
    '2.5mm',
    '1.5m',
    '2.5m',
    '1.5 m',
    '2.5mm²',
    '2.5 sqmm',
    '1.5cm',
    '1.5mtr',
    '1.5metre',
    '1.5 meter',
    '20kg',
    '5mm cable',
    'PVC conduit 1.5m',
  ]) {
    assert.deepEqual(
      extractSuppliedAmounts(measurement),
      [],
      `${measurement} must not become a monetary amount`,
    )
  }
})

test('legitimate monetary expressions and currency formats still work', () => {
  assert.deepEqual(extractSuppliedAmounts('₦32,000'), [32000])
  assert.deepEqual(extractSuppliedAmounts('15k'), [15000])
  assert.deepEqual(extractSuppliedAmounts('2,500'), [2500])
  assert.deepEqual(extractSuppliedAmounts('₦2.5m'), [2500000])
  assert.deepEqual(extractSuppliedAmounts('Invoice for 20 pieces of 4mm cable at ₦2,500 each.'), [2500])
  assert.equal(parseCommercialAmount('15k'), 15000)
  assert.equal(parseCommercialAmount('₦32,000'), 32000)
})

// ─────────────────────────────────────────────────────────────────────────────
// Unpriced RFQ table
// ─────────────────────────────────────────────────────────────────────────────

test('an RFQ table without a price column is parsed as unpriced rows with null prices', () => {
  const parsed = parseMarkdownCommercialTable(RFQ_TABLE) as any
  assert.ok(Array.isArray(parsed.unpricedRows), 'the table parser must expose unpriced rows')
  assert.equal(parsed.unpricedRows.length, 2)
  assert.deepEqual(
    parsed.unpricedRows.map((row: any) => ({
      description: row.description,
      unit: row.unit,
      quantity: row.quantity,
      unitPrice: row.unitPrice,
      amount: row.amount,
    })),
    [
      { description: 'Copper cable 2.5mm', unit: 'metre', quantity: 20, unitPrice: null, amount: null },
      { description: 'PVC conduit 1.5m', unit: 'length', quantity: 10, unitPrice: null, amount: null },
    ],
  )
  assert.equal(parsed.rows.length, 0, 'an unpriced table must not produce priced rows')
})

test('an RFQ table without prices preserves rows, keeps prices null, and asks for unit prices', () => {
  const turn = interpretBoluCommercialTurn({
    state: createBoluCommercialState(),
    text: RFQ_TABLE,
    turnId: 't-rfq',
  })
  const state = turn.state as any

  assert.equal(state.billableLines.length, 0, 'no billable line may be created from an unpriced RFQ')
  assert.ok(Array.isArray(state.unpricedCandidates), 'state must keep unpriced candidates')
  assert.equal(state.unpricedCandidates.length, 2)
  for (const row of state.unpricedCandidates) {
    assert.equal(row.unitPrice, null)
    assert.equal(row.amount, null)
  }
  assert.deepEqual(
    state.unpricedCandidates.map((row: any) => [row.description, row.unit, row.quantity]),
    [
      ['Copper cable 2.5mm', 'metre', 20],
      ['PVC conduit 1.5m', 'length', 10],
    ],
  )
  assert.equal(state.readyForProposal, false)
  const materialQuestions = state.questions.filter((question: any) => question.material && !question.resolved)
  assert.equal(materialQuestions.length, 1, 'exactly one focused question is asked')
  assert.match(materialQuestions[0].question, /unit price/i)
  assert.match(turn.response ?? '', /unit price/i)
  assert.equal(
    state.suppliedAmounts.some((entry: any) => entry.amount === 1500000 || entry.amount === 2500000),
    false,
    'measurements inside description or unit cells must not become supplied amounts',
  )
})

test('descriptions containing 2.5mm or 1.5m never produce a price in a billable proposal', async () => {
  for (const userText of ['Supply Copper cable 2.5mm', 'PVC conduit 1.5m']) {
    const turn = interpretBoluCommercialTurn({
      state: createBoluCommercialState(),
      text: userText,
      turnId: `t-${userText.length}`,
    })
    const state = turn.state as any
    assert.equal(state.billableLines.length, 0)
    assert.equal(
      state.suppliedAmounts.some((entry: any) => entry.amount === 1500000 || entry.amount === 2500000),
      false,
    )
  }

  const rawText = `Here is the draft.\n\n\`\`\`json\n${JSON.stringify({
    bolu_operation: {
      operationType: 'create-document',
      documentFamily: 'quotation',
      payload: {
        client_name: 'Century Mining',
        items: [{ description: 'Copper cable 2.5mm', quantity: 20, unit_price: 2500000 }],
      },
    },
  })}\n\`\`\``
  const interpretation = await interpretBoluProposal({
    rawText,
    tenantClient: createQuietTenantClient(),
    canRead: () => true,
    userText: RFQ_TABLE,
    enforceCommercialState: true,
  })
  const proposal = interpretation.proposal as any
  assert.ok(proposal, interpretation.finalText)
  assert.equal(proposal.commercialState.readyForProposal, false)
  assert.equal(proposal.payload.items.length, 0, 'the RFQ must not become ready for billing')
  assert.match(proposal.clarification?.questions?.[0]?.prompt ?? '', /unit price/i)
})

test('existing explicitly priced table format still produces priced rows', () => {
  const pricedTable = [
    '| Description | Qty | Unit Price | Total |',
    '| :--- | :--- | :--- | :--- |',
    '| Mop | 10 | 10,000.00 | 100,000.00 |',
  ].join('\n')
  const parsed = parseMarkdownCommercialTable(pricedTable) as any
  assert.equal(parsed.rows.length, 1)
  assert.deepEqual(parsed.rows[0], {
    description: 'Mop',
    quantity: 10,
    unitPrice: 10000,
    amount: 100000,
  })
  const list = parseCommercialList(pricedTable)
  assert.equal(list.descriptions.length, 1)
  assert.equal(list.descriptions[0].amount, 100000)

  const turn = interpretBoluCommercialTurn({
    state: createBoluCommercialState(),
    text: pricedTable,
    turnId: 't-priced',
  })
  assert.equal(turn.state.billableLines.length, 1)
  assert.equal(turn.state.billableLines[0].unitPrice, 10000)
  assert.equal(turn.state.readyForProposal, true)
})
