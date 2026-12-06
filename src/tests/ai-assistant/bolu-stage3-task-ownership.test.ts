/**
 * Part A: task ownership and suspend/resume.
 * Real classifier, merge and resume functions.
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  approveBoluProposal,
  buildInvoiceCreateProposal,
  mergeDocumentCreateProposal,
} from '../../lib/ai-assistant/bolu-operations'
import { ensureProposalIntegrity } from '../../lib/ai-assistant/bolu-proposal-integrity'
import {
  classifyCreateTask,
  resumeBoluProposal,
  suspendBoluProposal,
} from '../../lib/ai-assistant/bolu-task-ownership'

const draft = () =>
  buildInvoiceCreateProposal({
    client_name: 'Tecno Power Solutions',
    items: [{ description: 'Repair work', quantity: 1, unit_price: 35000 }],
  })

test('a different customer starts a new task', () => {
  const result = classifyCreateTask({
    previous: draft(),
    nextClientName: 'Acme Industries',
    userText: 'Create an invoice for Acme Industries',
  })
  assert.equal(result.intent, 'new')
})

test('an explicit "another invoice" starts a new task', () => {
  const result = classifyCreateTask({
    previous: draft(),
    nextClientName: 'Tecno Power Solutions',
    userText: 'Make another invoice for Tecno Power Solutions',
  })
  assert.equal(result.intent, 'new')
})

test('a correction to the same customer merges', () => {
  const result = classifyCreateTask({
    previous: draft(),
    nextClientName: 'Tecno Power Solutions',
    userText: 'Actually add transport to that',
  })
  assert.equal(result.intent, 'merge')
})

test('a partial customer match asks instead of merging', () => {
  const result = classifyCreateTask({
    previous: draft(),
    nextClientName: 'Tecno Power',
    userText: 'Invoice for Tecno Power',
  })
  assert.equal(result.intent, 'ambiguous')
  assert.match(result.question!, /open draft for Tecno Power Solutions/i)
})

test('a later correction is not reverted by a correction that omits the field', () => {
  const first = draft()
  const corrected = mergeDocumentCreateProposal(first as any, {
    client_name: 'Tecno Power Solutions',
    items: [{ description: 'Repair work', quantity: 1, unit_price: 30000 }],
  })
  assert.equal((corrected as any).payload.items[0].unit_price, 30000)

  const later = mergeDocumentCreateProposal(corrected, {
    client_name: 'Tecno Power Solutions',
    items: [{ description: 'Repair work', quantity: 1, unit_price: 30000 }],
    notes: 'site visit included',
  })
  assert.equal((later as any).payload.items[0].unit_price, 30000)
  assert.equal((later as any).payload.notes, 'site visit included')
})

test('suspend then resume keeps a still-valid approval', () => {
  const approved = approveBoluProposal(draft())
  const suspended = suspendBoluProposal(approved)
  assert.equal(suspended.status, 'suspended')
  assert.equal(suspended.gate2Confirmation, null)

  const resumed = resumeBoluProposal(suspended)
  assert.equal(resumed.approvalValid, true)
  assert.equal(resumed.proposal.status, 'approved_pending_save')
})

test('resume invalidates an approval when the content changed while suspended', () => {
  const approved = approveBoluProposal(draft())
  const suspended = suspendBoluProposal(approved)
  const changed = ensureProposalIntegrity({
    ...suspended,
    payload: { ...(suspended as any).payload, notes: 'changed while suspended' },
  })

  const resumed = resumeBoluProposal(changed)
  assert.equal(resumed.approvalValid, false)
  assert.equal(resumed.proposal.status, 'pending_approval')
  assert.equal(resumed.proposal.gate1Approval, null)
})
