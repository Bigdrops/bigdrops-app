/**
 * Clerk behaviour fix (2026-12-09): false commercial mismatch on multi-line
 * item lists, single-sentence real mismatches, and no permission question
 * before a Gate 1 proposal.
 *
 * Real functions only: the commercial interpreter/derivation, the proposal
 * engine, the prompt builder, and the conversation runtime with a scripted
 * provider.
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  boluApprovalQuestionIn,
  createBoluCommercialState,
  extractSuppliedAmounts,
  formatBoluCommercialMismatch,
  hasBoluDocumentRequest,
  interpretBoluCommercialTurn,
  isBoluProposalConsent,
} from '../../lib/ai-assistant/bolu-commercial-state'
import {
  parseColumnarCommercialLine,
  parseCommercialList,
} from '../../lib/ai-assistant/bolu-commercial-language'
import { deriveCommercialDocumentPayload } from '../../lib/ai-assistant/bolu-commercial-derivation'
import { interpretBoluProposal } from '../../lib/ai-assistant/bolu-proposal-engine'
import { buildBoluSystemPrompt } from '../../lib/ai-assistant/bolu-prompt'
import { createBoluRuntime } from '../../lib/ai-assistant/bolu-runtime'
import { buildBoluPageContext } from '../../lib/ai-assistant/bolu-context'

// ─────────────────────────────────────────────────────────────────────────────
// Fixtures
// ─────────────────────────────────────────────────────────────────────────────

const CENTURY_MESSAGE = [
  'Prepare a quotation for Century Mining.',
  '1. 1.5mm green cable - 3 rolls - 45,000 - 135,000',
  '2. 2.5mm red cable - 2 rolls - 78,000 - 156,000',
  '3. 4mm blue cable - 4 rolls - 120,000 - 480,000',
  '4. 60A changeover switch - 2 pcs - 85,000 - 170,000',
  '5. Distribution board - 3 pcs - 150,000 - 450,000',
  '6. Labour - 1 - 200,000 - 200,000',
  '7. Transportation - 1 - 50,000 - 50,000',
].join('\n')

const CENTURY_ITEMS = [
  { description: '1.5mm green cable', quantity: 3, unit_price: 45000 },
  { description: '2.5mm red cable', quantity: 2, unit_price: 78000 },
  { description: '4mm blue cable', quantity: 4, unit_price: 120000 },
  { description: '60A changeover switch', quantity: 2, unit_price: 85000 },
  { description: 'Distribution board', quantity: 3, unit_price: 150000 },
  { description: 'Labour', quantity: 1, unit_price: 200000 },
  { description: 'Transportation', quantity: 1, unit_price: 50000 },
]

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

function createProposalRuntime(text: string) {
  const providerMessages: Array<{ role: string; content: string }>[] = []
  let providerCalls = 0
  const runtime = createBoluRuntime({
    tenantClient: createQuietTenantClient(),
    entityId: 'ent-1',
    canRead: () => true,
    canWrite: () => true,
    providerAvailable: true,
    providerSend: async (request: any) => {
      providerCalls += 1
      providerMessages.push(request.messages)
      return {
        text,
        resolvedConnectionId: 'conn-test',
        resolvedModel: 'model-test',
        isFallback: false,
      }
    },
  })
  runtime.open(buildBoluPageContext('/invoices', 'contextual'))
  return {
    runtime,
    providerCalls: () => providerCalls,
    providerMessages,
  }
}

const envelope = (operation: unknown) =>
  `Here is the draft.\n\n\`\`\`json\n${JSON.stringify({ bolu_operation: operation })}\n\`\`\``

// ─────────────────────────────────────────────────────────────────────────────
// 1. Multi-line item lists populate the commercial state
// ─────────────────────────────────────────────────────────────────────────────

test('A columnar line (description, quantity, unit price, amount) is parsed without guessing', () => {
  assert.deepEqual(
    parseColumnarCommercialLine('1. 1.5mm green cable - 3 rolls - 45,000 - 135,000'),
    { description: '1.5mm green cable', quantity: 3, unitPrice: 45000, amount: 135000 },
  )
  // A line whose amount does not agree with quantity x unit price is rejected.
  assert.equal(parseColumnarCommercialLine('1.5mm green cable - 3 rolls - 45,000 - 140,000'), null)
  // A unit word after the quantity is accepted.
  assert.deepEqual(
    parseColumnarCommercialLine('60A changeover switch - 2 pcs - 85,000 - 170,000'),
    { description: '60A changeover switch', quantity: 2, unitPrice: 85000, amount: 170000 },
  )
})

test('A Century Mining style list of 7 item amounts populates 7 billable lines', () => {
  const turn = interpretBoluCommercialTurn({
    state: createBoluCommercialState(),
    text: CENTURY_MESSAGE,
    turnId: 't-century',
  })
  assert.equal(turn.state.billableLines.length, 7)
  assert.deepEqual(
    turn.state.billableLines.map((line) => [line.quantity, line.unitPrice]),
    [
      [3, 45000],
      [2, 78000],
      [4, 120000],
      [2, 85000],
      [3, 150000],
      [1, 200000],
      [1, 50000],
    ],
  )
  // No amount-role question is raised for a fully priced list.
  assert.equal(turn.state.questions.some((question) => question.field === 'amountRole'), false)
  // Every row's unit price, quantity and amount is recorded as user-supplied.
  for (const amount of [45000, 78000, 120000, 85000, 150000, 200000, 50000, 135000, 156000, 480000, 170000, 450000]) {
    assert.ok(
      turn.state.suppliedAmounts.some((entry) => entry.amount === amount && entry.provenance === 'supplied'),
      `amount ${amount} is recorded with provenance supplied`,
    )
  }
  // The list parser agrees with the columnar reading.
  const parsed = parseCommercialList(CENTURY_MESSAGE)
  assert.equal(parsed.entries.filter((entry) => entry.description && entry.amount != null).length, 7)
})

test('Century Mining style message produces a proposal with 7 lines and no mismatch text', async () => {
  assert.equal(extractSuppliedAmounts('3 rolls - 45,000 - 135,000').length, 2)

  const rawText = envelope({
    operationType: 'create-document',
    documentFamily: 'quotation',
    payload: { client_name: 'Century Mining', items: CENTURY_ITEMS },
  })
  const interpretation = await interpretBoluProposal({
    rawText,
    tenantClient: createQuietTenantClient(),
    canRead: () => true,
    userText: CENTURY_MESSAGE,
    enforceCommercialState: true,
  })
  assert.ok(interpretation.proposal, interpretation.finalText)
  const proposal = interpretation.proposal as any
  assert.equal(proposal.commercialState.readyForProposal, true)
  assert.equal(
    proposal.commercialState.questions.some((q: any) => q.field === 'commercialDiscrepancy'),
    false,
  )
  assert.equal(proposal.payload.items.length, 7)
  assert.deepEqual(
    proposal.payload.items.map((item: any) => [item.quantity, item.unit_price]),
    CENTURY_ITEMS.map((item) => [item.quantity, item.unit_price]),
  )
  assert.equal(proposal.clarification, undefined)
  assert.doesNotMatch(interpretation.finalText, /not represented|mismatch/i)
  assert.doesNotMatch(JSON.stringify(proposal.clarification ?? null), /not represented|mismatch/i)
})

// ─────────────────────────────────────────────────────────────────────────────
// 2. Real mismatch: invented amount still blocks, one sentence only
// ─────────────────────────────────────────────────────────────────────────────

test('An amount the user never wrote still blocks, as one short sentence naming the single amount', async () => {
  const userText = 'Prepare a quotation for Century Mining.\n1.5mm green cable - 3 rolls - 45,000 - 135,000'
  const rawText = envelope({
    operationType: 'create-document',
    documentFamily: 'quotation',
    payload: {
      client_name: 'Century Mining',
      items: [
        ...CENTURY_ITEMS.slice(0, 1),
        // ₦60,000 was never written by the user and is not in the state.
        { description: 'Mystery fee', quantity: 1, unit_price: 60000 },
      ],
    },
  })
  const interpretation = await interpretBoluProposal({
    rawText,
    tenantClient: createQuietTenantClient(),
    canRead: () => true,
    userText,
    enforceCommercialState: true,
  })
  const proposal = interpretation.proposal as any
  assert.ok(proposal)
  assert.equal(proposal.commercialState.readyForProposal, false)
  assert.equal(proposal.payload.items.length, 0, 'an invented value must not leak a billable line')

  const question = proposal.commercialState.questions.find((q: any) => q.field === 'commercialDiscrepancy')
  assert.ok(question, 'a discrepancy question is raised')
  // Exactly one sentence, naming the one invented amount.
  const sentenceCount = (question.question.match(/[.?!]/g) ?? []).length
  assert.equal(sentenceCount, 1, `expected one sentence, got: ${question.question}`)
  assert.match(question.question, /₦60,000/)
  assert.doesNotMatch(question.question, /135,000/)
  // The clarification shown to the user carries that same single sentence.
  const prompt = proposal.clarification?.questions?.[0]?.prompt as string
  assert.equal(prompt, question.question)
  assert.equal((prompt.match(/not represented/gi) ?? []).length, 1)
})

test('Several invented amounts collapse to one sentence, never repeated per amount', () => {
  const multiple = [
    'The items amount ₦60,000 is not represented in the approved commercial state.',
    'The items amount ₦70,000 is not represented in the approved commercial state.',
    'The items amount ₦80,000 is not represented in the approved commercial state.',
  ]
  const shown = formatBoluCommercialMismatch(multiple)
  assert.equal(shown, 'The items amount ₦60,000 is not represented in the approved commercial state.')
  assert.equal((shown.match(/[.?!]/g) ?? []).length, 1)
})

test('Derivation accepts amounts supplied in the user wording with provenance supplied, blocks others', () => {
  const turn = interpretBoluCommercialTurn({
    state: createBoluCommercialState(),
    text: CENTURY_MESSAGE,
    turnId: 't-century',
  })
  const state = turn.state
  const clean = deriveCommercialDocumentPayload({
    modelPayload: { client_name: 'Century Mining', items: CENTURY_ITEMS },
    commercialState: state,
    suppliedAmounts: state.suppliedAmounts.map((entry) => ({ amount: entry.amount, provenance: entry.provenance })),
    enforceTaxOwnership: true,
  })
  assert.equal(clean.ok, true)

  const injected = deriveCommercialDocumentPayload({
    modelPayload: {
      client_name: 'Century Mining',
      items: [...CENTURY_ITEMS, { description: 'Invented line', quantity: 1, unit_price: 99999 }],
    },
    commercialState: state,
    suppliedAmounts: state.suppliedAmounts.map((entry) => ({ amount: entry.amount, provenance: entry.provenance })),
    enforceTaxOwnership: true,
  })
  assert.equal(injected.ok, false)
  if (injected.ok) return
  assert.equal((injected.errors[0].match(/[.?!]/g) ?? []).length, 1)
  assert.match(injected.errors[0], /99,999/)
})

// ─────────────────────────────────────────────────────────────────────────────
// 3. No permission question before a Gate 1 proposal
// ─────────────────────────────────────────────────────────────────────────────

test('A create/prepare request with details goes straight to a proposal, with no confirmation question', async () => {
  const userText = [
    'Prepare a quotation for Century Mining, items:',
    CENTURY_MESSAGE,
  ].join('\n')
  assert.equal(hasBoluDocumentRequest(userText), true)

  const rawText = envelope({
    operationType: 'create-document',
    documentFamily: 'quotation',
    payload: { client_name: 'Century Mining', items: CENTURY_ITEMS },
  })
  const interpretation = await interpretBoluProposal({
    rawText,
    tenantClient: createQuietTenantClient(),
    canRead: () => true,
    userText,
    enforceCommercialState: true,
  })
  assert.equal(interpretation.hasOperation, true)
  const proposal = interpretation.proposal as any
  assert.ok(proposal)
  assert.equal(proposal.status, 'pending_approval')
  assert.equal(proposal.payload.items.length, 7)
  assert.equal(boluApprovalQuestionIn(interpretation.finalText), null)
  assert.doesNotMatch(interpretation.finalText, /please confirm that you want to create/i)
})

test('The document prompt tells Bolu to go straight to Gate 1 and never ask for permission', () => {
  const prompt = buildBoluSystemPrompt({ contextFacts: '', documentOperation: true })
  assert.match(prompt, /Go straight to the Gate 1 proposal/)
  assert.match(prompt, /Never ask the user to confirm that they want to create the document/)
  assert.match(prompt, /one question at a time/)
  // The chat prompt grows by no payload contract.
  const chatPrompt = buildBoluSystemPrompt({ contextFacts: '', documentOperation: false })
  assert.doesNotMatch(chatPrompt, /"bolu_operation"/)
})

test('Approval-question replies are recognised, financial questions are left alone', () => {
  assert.equal(
    boluApprovalQuestionIn('Here is what I have. Please confirm that you want to create this quotation.'),
    'Please confirm that you want to create this quotation.',
  )
  assert.equal(boluApprovalQuestionIn('Do you want me to proceed?'), 'Do you want me to proceed?')
  assert.equal(boluApprovalQuestionIn('What is the unit price for this item?'), null)
  assert.equal(boluApprovalQuestionIn('Is the total inclusive of VAT?'), null)
  assert.equal(boluApprovalQuestionIn('Here is the quotation.'), null)
})

test('Consent phrases are recognised and new instructions are not consent', () => {
  for (const text of ['Yes', 'yes, go ahead', "I've given my consent", 'go ahead', 'proceed']) {
    assert.equal(isBoluProposalConsent(text), true, text)
  }
  for (const text of ['no', 'ok thanks', 'yes, but make it 50k', 'cancel', 'change the price to 50,000']) {
    assert.equal(isBoluProposalConsent(text), false, text)
  }
})

test('"Yes, go ahead" after a proposal acts on the pending proposal with no new confirmation prompt', async () => {
  const providerText = envelope({
    operationType: 'create-document',
    documentFamily: 'quotation',
    payload: { client_name: 'Century Mining', items: CENTURY_ITEMS },
  })
  const { runtime, providerCalls } = createProposalRuntime(providerText)
  await runtime.submit(CENTURY_MESSAGE)

  const proposed = runtime.getState()
  assert.equal(proposed.status, 'awaiting_approval')
  const opId = proposed.activeProposal?.opId
  assert.ok(opId)
  assert.equal(providerCalls(), 1)

  // The user's typed reply acts on the pending proposal: the existing Gate 1
  // approval runs, no new provider turn happens, and nothing is saved.
  await runtime.submit('Yes, go ahead')

  const after = runtime.getState()
  assert.equal(providerCalls(), 1, 'a consent reply must not start another confirmation round')
  assert.equal(after.status, 'awaiting_save')
  assert.equal(after.activeProposal?.opId, opId)
  assert.equal(after.activeProposal?.status, 'approved_pending_save')
  assert.equal(after.error, null)
  const lastAssistant = [...after.messages].reverse().find((m) => m.role === 'assistant')
  assert.equal(boluApprovalQuestionIn(lastAssistant?.content ?? ''), null)
})

test('A model reply that only asks permission is never shown as the answer', async () => {
  const { runtime } = createProposalRuntime(
    'Please confirm that you want to create this quotation for Century Mining.',
  )
  await runtime.submit('Prepare a quotation for Century Mining, 50 bags of cement at 8,000 each.')
  const state = runtime.getState()
  const lastAssistant = [...state.messages].reverse().find((m) => m.role === 'assistant')
  assert.ok(lastAssistant)
  assert.doesNotMatch(lastAssistant.content, /please confirm that you want to create/i)
})

// ─────────────────────────────────────────────────────────────────────────────
// 4. The real pasted quotation table (production conversation, 2026-12-09)
// ─────────────────────────────────────────────────────────────────────────────

// The user pasted a markdown quotation table, not a dash-separated list. This
// is the shape the production conversation actually carried.
const PASTED_TABLE_MESSAGE = [
  '| SL | Material Description | Brand / Technical Specification | Lead Time | Qty | UOM | Unit Price (₦) | Total (₦) |',
  '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
  '| 1 | **22mm Extra Long Torx Type Spark Plug Socket – Thin Walled** | Heavy-Duty Cr-V Steel, Thin-Walled Deep Socket | In Stock (1–2 Days) | 2 | NOS | 18,500.00 | 37,000.00 |',
  '| 2 | **300Amp 4-Pole Changeover** | Eaton MEM Exel / ABB Equivalent, 300A, 4-Pole, 415V | In Stock (1–2 Days) | 2 | NOS | 875,000.00 | 1,750,000.00 |',
  '| 3 | **Changeover Switch 630 Amp** | Stanley / Eaton Equivalent, 630A, 4-Pole, 415V | In Stock (2–3 Days) | 2 | NOS | 1,550,000.00 | 3,100,000.00 |',
  '| 4 | **Motor Terminal Block Y2 160–180 (106 × 108mm)** | High-Grade Bakelite/Ceramic 6-Stud Board | In Stock (1–2 Days) | 5 | NOS | 30,000.00 | 150,000.00 |',
  '| 5 | **Curtain Pipe Full Length** | Heavy-Duty Stainless Steel / Coated Metal Curtain Rod | In Stock (1–2 Days) | 5 | NOS | 25,000.00 | 125,000.00 |',
  '| 6 | **Mop** | Commercial/Industrial Heavy-Duty Floor Mop | In Stock (1–2 Days) | 10 | NOS | 10,000.00 | 100,000.00 |',
  '| 7 | **Leister Heating Element 230V 1550W** | Leister Original / OEM Spec, 230V, 1550W | 3–5 Working Days | 2 | NOS | 95,000.00 | 190,000.00 |',
].join('\n')

const PASTED_TABLE_ITEMS = [
  { description: '22mm Extra Long Torx Type Spark Plug Socket – Thin Walled', quantity: 2, unit_price: 18500 },
  { description: '300Amp 4-Pole Changeover', quantity: 2, unit_price: 875000 },
  { description: 'Changeover Switch 630 Amp', quantity: 2, unit_price: 1550000 },
  { description: 'Motor Terminal Block Y2 160–180 (106 × 108mm)', quantity: 5, unit_price: 30000 },
  { description: 'Curtain Pipe Full Length', quantity: 5, unit_price: 25000 },
  { description: 'Mop', quantity: 10, unit_price: 10000 },
  { description: 'Leister Heating Element 230V 1550W', quantity: 2, unit_price: 95000 },
]

test('A pasted markdown quotation table populates 7 billable lines, not zero', () => {
  const turn = interpretBoluCommercialTurn({
    state: createBoluCommercialState(),
    text: PASTED_TABLE_MESSAGE,
    turnId: 't-table',
  })
  assert.equal(turn.state.billableLines.length, 7)
  assert.deepEqual(
    turn.state.billableLines.map((line) => [line.quantity, line.unitPrice]),
    [
      [2, 18500],
      [2, 875000],
      [2, 1550000],
      [5, 30000],
      [5, 25000],
      [10, 10000],
      [2, 95000],
    ],
  )
  assert.equal(turn.state.questions.length, 0)
  assert.equal(turn.state.readyForProposal, true)
  // Every row's unit price, quantity and total is recorded as user-supplied.
  for (const amount of [18500, 37000, 875000, 1750000, 1550000, 3100000, 30000, 150000, 25000, 125000, 10000, 100000, 95000, 190000]) {
    assert.ok(
      turn.state.suppliedAmounts.some((entry) => entry.amount === amount && entry.provenance === 'supplied'),
      `amount ${amount} is recorded with provenance supplied`,
    )
  }
})

test('The pasted table produces a proposal with 7 lines and no mismatch text', async () => {
  const rawText = envelope({
    operationType: 'create-document',
    documentFamily: 'quotation',
    payload: { client_name: 'Century Mining Company Ltd', items: PASTED_TABLE_ITEMS },
  })
  const interpretation = await interpretBoluProposal({
    rawText,
    tenantClient: createQuietTenantClient(),
    canRead: () => true,
    userText: PASTED_TABLE_MESSAGE,
    enforceCommercialState: true,
  })
  const proposal = interpretation.proposal as any
  assert.ok(proposal, interpretation.finalText)
  assert.equal(proposal.commercialState.readyForProposal, true)
  assert.equal(
    proposal.commercialState.questions.some((q: any) => q.field === 'commercialDiscrepancy'),
    false,
  )
  assert.equal(proposal.payload.items.length, 7)
  assert.equal(proposal.clarification, undefined)
  assert.doesNotMatch(JSON.stringify(proposal.clarification ?? null), /not represented|mismatch/i)
})

test('A table row whose total disagrees with quantity x unit price is not accepted', () => {
  const badTable = [
    '| Description | Qty | Unit Price | Total |',
    '| :--- | :--- | :--- | :--- |',
    '| Mop | 10 | 10,000.00 | 999,000.00 |',
  ].join('\n')
  const turn = interpretBoluCommercialTurn({
    state: createBoluCommercialState(),
    text: badTable,
    turnId: 't-bad-table',
  })
  assert.equal(turn.state.billableLines.length, 0)
})
