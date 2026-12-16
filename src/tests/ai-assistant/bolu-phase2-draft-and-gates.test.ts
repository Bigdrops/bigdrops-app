/**
 * Phase 2 regression suite:
 * 1. Non-destructive DraftProposal normalization (priced items preserved when another has unit_price: null).
 * 2. Deterministic chat draft summary matching DraftProposal items & missing-price state.
 * 3. Single Gate 1 readiness + direct DecisionCard patching (Something else... & options).
 * 4. Tap-only Gate 1 & Gate 2 consent (typed "yes" never auto-approves).
 * 5. Active chat follow-up on Reject Changes with draft context retained.
 */

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  applyProposalFieldPatch,
  buildDocumentCreateProposal,
  formatDeterministicDraftSummary,
  summarizeProposalDraftItems,
  validateInvoiceItems,
} from '../../lib/ai-assistant/bolu-operations'
import {
  boluConversationReducer,
  createBoluConversationState,
} from '../../lib/ai-assistant/bolu-reducer'
import { createBoluRuntime } from '../../lib/ai-assistant/bolu-runtime'
import { buildBoluPageContext } from '../../lib/ai-assistant/bolu-context'

function createMockTenantClient() {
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
        order: () => query,
        limit: async () => ({
          data: [{ id: 'cli-1', name: 'Century Mining', email: null, phone: null, contact_person: null }],
          error: null,
        }),
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => ({ data: null, error: null }),
      }
      return query
    },
    rpc: async () => ({ data: null, error: null }),
  } as any
}

test('validateInvoiceItems preserves priced lines alongside unit_price: null with pricingStatus', () => {
  const result = validateInvoiceItems([
    { description: 'Copper cable 2.5mm', quantity: 10, unit_price: 5000 },
    { description: 'PVC conduit 1.5m', quantity: 4, unit_price: null },
  ])
  assert.equal(result.valid, true)
  assert.equal(result.data.length, 2)
  assert.equal(result.data[0].pricingStatus, 'priced')
  assert.equal(result.data[0].unit_price, 5000)
  assert.equal(result.data[1].pricingStatus, 'missing_price')
  assert.equal(result.data[1].unit_price, 0)
})

test('formatDeterministicDraftSummary narrates priced and missing-price items accurately', () => {
  const validation = validateInvoiceItems([
    { description: 'Copper cable 2.5mm', quantity: 10, unit_price: 5000 },
    { description: 'PVC conduit 1.5m', quantity: 4, unit_price: null },
  ])
  const proposal = buildDocumentCreateProposal('quotation', {
    client_name: 'Century Mining',
    items: validation.data,
  })
  const summary = formatDeterministicDraftSummary(proposal)
  assert.match(summary, /Quotation draft for Century Mining \(2 items\)/)
  assert.match(summary, /Copper cable 2\.5mm \(10 × ₦5,000\)/)
  assert.match(summary, /PVC conduit 1\.5m \(4 × missing unit price\)/)
  assert.match(summary, /Provide the missing unit price\(s\) before approving/)
})

test('Gate 1 readiness blocks on 0 priced items, missing_price items, or active clarification, and DecisionCard patch resolves directly', () => {
  const validation = validateInvoiceItems([
    { description: 'Copper cable 2.5mm', quantity: 10, unit_price: 5000 },
    { description: 'PVC conduit 1.5m', quantity: 4, unit_price: null },
  ])
  const proposal = buildDocumentCreateProposal('invoice', {
    client_name: 'Century Mining',
    items: validation.data,
  })

  // Missing price blocks Gate 1
  const blockedSummary = summarizeProposalDraftItems(proposal)
  assert.equal(blockedSummary.pricedItems.length, 1)
  assert.equal(blockedSummary.missingPriceItems.length, 1)
  assert.equal(blockedSummary.isGate1Ready, false)

  // Empty items blocks Gate 1
  const emptyProposal = buildDocumentCreateProposal('invoice', {
    client_name: 'Century Mining',
    items: [],
  })
  assert.equal(summarizeProposalDraftItems(emptyProposal).isGate1Ready, false)

  // Active Needs you clarification blocks Gate 1
  const clarifiedProposal = {
    ...buildDocumentCreateProposal('invoice', {
      client_name: 'Century Mining',
      items: [{ description: 'Copper cable', quantity: 10, unit_price: 5000, pricingStatus: 'priced' }],
    }),
    clarification: {
      id: 'vat-q',
      reason: 'Confirm VAT',
      questions: [{ id: 'global_vat_percent', prompt: 'Apply 7.5% VAT?', options: [] }],
    },
  }
  assert.equal(summarizeProposalDraftItems(clarifiedProposal).isGate1Ready, false)

  // Direct DecisionCard patch ("Something else..." / quick option) resolves missing_price and updates totals
  const patched = applyProposalFieldPatch(proposal, { field: 'unitPrice', value: '2500' })
  const readySummary = summarizeProposalDraftItems(patched)
  assert.equal(readySummary.pricedItems.length, 2)
  assert.equal(readySummary.missingPriceItems.length, 0)
  assert.equal(readySummary.isGate1Ready, true)
  assert.equal(patched.computedTotals.subtotal, 60000)
})

test('typed "yes" never auto-approves Gate 1 or Gate 2, and Reject Changes emits an active follow-up', async () => {
  const providerResponse = `\`\`\`json\n${JSON.stringify({
    bolu_operation: {
      operationType: 'create-document',
      documentFamily: 'invoice',
      payload: {
        client_id: 'cli-1',
        client_name: 'Century Mining',
        items: [{ description: 'Copper cable', quantity: 10, unit_price: 5000 }],
      },
    },
  })}\n\`\`\``

  const runtime = createBoluRuntime({
    tenantClient: createMockTenantClient(),
    canRead: () => true,
    canWrite: () => true,
    providerAvailable: true,
    providerSend: async () => ({
      text: providerResponse,
      resolvedConnectionId: 'conn-1',
      resolvedModel: 'mock-model',
      isFallback: false,
    }),
  })

  runtime.open(buildBoluPageContext('/dashboard/invoices/new', 'contextual'))
  await runtime.submit('Prepare an invoice for Century Mining for 10 pieces of Copper cable at ₦5,000 each')

  let state = runtime.getState()!
  assert.equal(state.status, 'awaiting_approval')
  const opId = state.activeProposal?.opId
  assert.ok(opId)

  // Typing "yes" must NOT approve Gate 1
  await runtime.submit('yes')
  state = runtime.getState()!
  assert.equal(state.status, 'awaiting_approval')
  assert.equal(state.activeProposal?.status, 'pending_approval')
  assert.match(state.messages[state.messages.length - 1].content, /tap Approve Changes/i)

  // Tapping Approve Changes (Gate 1) moves to Gate 2; typing "yes" must NOT trigger Gate 2 save
  runtime.approveProposal(opId)
  state = runtime.getState()!
  assert.equal(state.status, 'awaiting_save')
  assert.equal(state.activeProposal?.status, 'approved_pending_save')

  await runtime.submit('yes')
  state = runtime.getState()!
  assert.equal(state.status, 'awaiting_save')
  assert.equal(state.activeProposal?.status, 'approved_pending_save')

  // Reject Changes emits active assistant follow-up while retaining draft context in messages
  runtime.open(buildBoluPageContext('/dashboard/invoices/new', 'contextual'))
  await runtime.submit('Prepare another invoice for Century Mining for 10 pieces of Copper cable at ₦5,000 each')
  const opId2 = runtime.getState()!.activeProposal?.opId
  runtime.rejectProposal(opId2)
  const rejectedState = runtime.getState()!
  assert.equal(rejectedState.status, 'idle')
  assert.equal(rejectedState.activeProposal, null)
  const lastAssistant = [...rejectedState.messages].reverse().find((m) => m.role === 'assistant')
  assert.match(lastAssistant?.content ?? '', /Changes rejected\. What would you like me to change/i)
  assert.ok(
    rejectedState.messages.some((m) => m.proposal?.opId === opId2),
    'rejected draft context remains in messages for revision',
  )
})

test('0-priced-item draft cannot be approved through UI guard, approveGate1 hook, reducer, or approvePendingProposal', async () => {
  const missingOnlyValidation = validateInvoiceItems([
    { description: 'PVC conduit 1.5m', quantity: 4, unit_price: null },
  ])
  const missingOnlyProposal = buildDocumentCreateProposal('invoice', {
    client_name: 'Century Mining',
    items: missingOnlyValidation.data,
  })
  const emptyProposal = buildDocumentCreateProposal('invoice', {
    client_name: 'Century Mining',
    items: [],
  })

  // 1. UI guard: isGate1Ready is false for 0 priced items, and all three UI surfaces wire it to disabled
  assert.equal(summarizeProposalDraftItems(missingOnlyProposal).pricedItems.length, 0)
  assert.equal(summarizeProposalDraftItems(missingOnlyProposal).isGate1Ready, false)
  assert.equal(summarizeProposalDraftItems(emptyProposal).isGate1Ready, false)

  for (const uiPath of [
    'src/components/ai-assistant/chat/assistant-chat-panel.tsx',
    'src/components/ai-assistant/chat/assistant-chat-parts.tsx',
    'src/components/ai-assistant/AssistantSheet.tsx',
  ]) {
    const src = readFileSync(join(process.cwd(), uiPath), 'utf8')
    assert.match(src, /!summarizeProposalDraftItems\([^)]*\)\.isGate1Ready/)
  }

  // 2. Hook guard: useBoluThread.ts approveGate1 enforces isGate1Ready before /api/bolu-approve
  const hookSrc = readFileSync(
    join(process.cwd(), 'src/lib/ai-assistant/hooks/useBoluThread.ts'),
    'utf8',
  )
  assert.match(hookSrc, /!summarizeProposalDraftItems\(effectiveProposal\)\.isGate1Ready/)

  // 3. Reducer guard: GATE1_APPROVE refuses to transition a 0-priced-item draft to awaiting_save
  const baseState = {
    ...createBoluConversationState(buildBoluPageContext('/dashboard/invoices/new', 'contextual')),
    status: 'awaiting_approval' as const,
    activeProposal: missingOnlyProposal,
  }
  const reduced = boluConversationReducer(baseState, {
    type: 'GATE1_APPROVE',
    opId: missingOnlyProposal.opId,
  })
  assert.equal(reduced.status, 'awaiting_approval')
  assert.equal(reduced.activeProposal?.status, 'pending_approval')
  assert.match(reduced.error ?? '', /missing item prices/i)

  // 4. Runtime approvePendingProposal guard: approveProposal refuses 0-priced-item draft
  const unpricedResponse = `\`\`\`json\n${JSON.stringify({
    bolu_operation: {
      operationType: 'create-document',
      documentFamily: 'invoice',
      payload: {
        client_id: 'cli-1',
        client_name: 'Century Mining',
        items: [{ description: 'PVC conduit 1.5m', quantity: 4, unit_price: null }],
      },
    },
  })}\n\`\`\``
  const runtime = createBoluRuntime({
    tenantClient: createMockTenantClient(),
    canRead: () => true,
    canWrite: () => true,
    providerAvailable: true,
    providerSend: async () => ({
      text: unpricedResponse,
      resolvedConnectionId: 'conn-1',
      resolvedModel: 'mock-model',
      isFallback: false,
    }),
  })
  runtime.open(buildBoluPageContext('/dashboard/invoices/new', 'contextual'))
  await runtime.submit('Prepare an invoice for Century Mining for PVC conduit 1.5m')
  const beforeApprove = runtime.getState()!
  assert.equal(beforeApprove.status, 'awaiting_approval')
  runtime.approveProposal(beforeApprove.activeProposal?.opId)
  const afterApprove = runtime.getState()!
  assert.equal(afterApprove.status, 'awaiting_approval')
  assert.equal(afterApprove.activeProposal?.status, 'pending_approval')
})
