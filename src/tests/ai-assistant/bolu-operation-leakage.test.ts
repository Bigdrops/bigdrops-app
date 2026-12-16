/**
 * Defect 3 regression: malformed structured-operation payloads must never reach
 * persisted or rendered assistant content, and diagnostics must not expose
 * secrets or customer data.
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import { interpretBoluProposal } from '../../lib/ai-assistant/bolu-proposal-engine'
import { cleanAssistantProse } from '../../components/ai-assistant/chat/assistant-chat-thread'

const SAFE_MESSAGE = 'I could not prepare that document. Please try again.'

const MALFORMED_RAW = [
  'I checked the request.',
  '',
  '```json',
  '{',
  '  "bolu_operation": {',
  '    "operationType": "create-document",',
  '    "documentFamily": "invoice",',
  '    "payload": {',
  '      "client_name": "Secret Customer Ltd",',
  '      "api_key": "sk-live-secret-key-999",',
  '      "authorization": "Bearer super-secret-token",',
  '      "items": [ // missing comma',
  '    }',
  '}',
  '```',
  '',
  'Please try again.',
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

test('malformed structured operation returns only the safe user message', async () => {
  const interpretation = await interpretBoluProposal({
    rawText: MALFORMED_RAW,
    tenantClient: createQuietTenantClient(),
    canRead: () => true,
    userText: 'Create an invoice for Secret Customer Ltd',
    enforceCommercialState: true,
  })

  assert.equal(interpretation.hasOperation, true)
  assert.equal(interpretation.proposal, null)
  assert.equal(interpretation.finalText, SAFE_MESSAGE)
  assert.doesNotMatch(interpretation.finalText, /bolu_operation/)
  assert.doesNotMatch(interpretation.finalText, /operationType/)
  assert.doesNotMatch(interpretation.finalText, /Secret Customer/)
  assert.doesNotMatch(interpretation.finalText, /sk-live-secret/)
  assert.doesNotMatch(interpretation.finalText, /\{/)
})

test('malformed operation diagnostic is bounded and exposes no secrets or customer data', async () => {
  const originalWarn = console.warn
  const logs: string[] = []
  console.warn = ((...args: unknown[]) => {
    logs.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' '))
  }) as typeof console.warn
  try {
    await interpretBoluProposal({
      rawText: MALFORMED_RAW,
      tenantClient: createQuietTenantClient(),
      canRead: () => true,
      userText: 'Create an invoice for Secret Customer Ltd',
      enforceCommercialState: true,
    })
  } finally {
    console.warn = originalWarn
  }

  assert.ok(logs.length > 0, 'a diagnostic record must be logged for debugging')
  const joined = logs.join('\n')
  assert.match(joined, /Malformed structured operation JSON payload/)
  assert.doesNotMatch(joined, /sk-live-secret-key-999/)
  assert.doesNotMatch(joined, /super-secret-token/)
  assert.doesNotMatch(joined, /Secret Customer Ltd/)
  assert.doesNotMatch(joined, /Bearer\s+/)
  assert.ok(joined.length < 500, 'the diagnostic record must stay bounded')
})

test('renderer removes malformed fenced operation payloads and keeps safe surrounding prose', () => {
  const rendered = cleanAssistantProse(MALFORMED_RAW)
  assert.match(rendered, /I checked the request\./)
  assert.match(rendered, /Please try again\./)
  assert.doesNotMatch(rendered, /bolu_operation/)
  assert.doesNotMatch(rendered, /operationType/)
  assert.doesNotMatch(rendered, /Secret Customer/)
  assert.doesNotMatch(rendered, /\{/)
})

test('renderer fails closed on an unclosed malformed operation fence', () => {
  const unclosed = [
    'Here is the safe introduction.',
    '',
    '```json',
    '{"bolu_operation": {"operationType": "create-document", "payload": {"client_name": "Acme"',
  ].join('\n')
  const rendered = cleanAssistantProse(unclosed)
  assert.equal(rendered, 'Here is the safe introduction.')
  assert.doesNotMatch(rendered, /\{/)
  assert.doesNotMatch(rendered, /operationType|bolu_operation|Acme/)
})

test('renderer removes raw unfenced operation JSON objects and keeps safe prose', () => {
  const raw = [
    'Draft explanation before the payload.',
    '{"bolu_operation": {"operationType": "create-document", "payload": {"client_name": "Acme Ltd"}}}',
    'Draft explanation after the payload.',
  ].join('\n')
  const rendered = cleanAssistantProse(raw)
  assert.match(rendered, /Draft explanation before the payload\./)
  assert.match(rendered, /Draft explanation after the payload\./)
  assert.doesNotMatch(rendered, /\{/)
  assert.doesNotMatch(rendered, /operationType|bolu_operation|Acme Ltd/)
})

test('renderer keeps explanatory prose that only mentions operationType or bolu_operation', () => {
  const prose = 'The bolu_operation envelope carries an operationType field. It is not shown in chat.'
  assert.equal(cleanAssistantProse(prose), prose)
})
