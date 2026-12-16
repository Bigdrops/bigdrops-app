/**
 * Phase 3: server date grounding, deterministic issue_date repair, WhatsApp
 * job-sheet envelope replay, migration-verified client context, and bounded
 * per-instance turnId deduplication.
 */

import { describe, expect, it as test } from 'bun:test'

import {
  buildDocumentCreateProposal,
  normalizeIssueDate,
  validateInvoiceCreateInput,
} from '../../lib/ai-assistant/bolu-operations'
import { interpretBoluProposal } from '../../lib/ai-assistant/bolu-proposal-engine'
import { buildBoluSystemPrompt } from '../../lib/ai-assistant/bolu-prompt'
import {
  readRecentClientDocuments,
  resolveOperationFacts,
} from '../../lib/ai-assistant/bolu-data'
import { claimBoluTurnId } from '../../../api/bolu-chat'

const NOW = new Date('2026-12-17T09:00:00.000Z')

function tenantClient(options: { client?: Record<string, unknown>; docNotes?: string } = {}) {
  return {
    isReady: true,
    schemaName: 'entity_phase3_test',
    from(table: string) {
      const query: any = {
        select: () => query,
        is: () => query,
        or: () => query,
        ilike: () => query,
        eq: () => query,
        order: () => query,
        limit: async () => ({
          data:
            table === 'clients'
              ? [
                  options.client ?? {
                    id: 'cli-marconi',
                    name: 'Marconi Energy Ltd',
                    email: 'ops@marconi.ng',
                    phone: '08012345678',
                    contact_person: 'Chidi Okafor',
                    address: '4 Marconi Street',
                    city: 'Port Harcourt',
                    state: 'Rivers',
                  },
                ]
              : table === 'invoices' || table === 'quotations'
                ? [
                    {
                      id: `doc-${table}`,
                      invoice_number: table === 'invoices' ? 'INV-2026-001' : undefined,
                      quotation_number: table === 'quotations' ? 'QTN-2026-001' : undefined,
                      invoice_title: 'Previous genset service',
                      quotation_title: 'Previous genset quote',
                      client_name: 'Marconi Energy Ltd',
                      issue_date: '2026-11-02',
                      total: 76000,
                      notes: options.docNotes ?? 'Exhaust flex replaced; revisit insulation wrap on next visit.',
                    },
                  ]
                : [],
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

describe('server date grounding and issue_date normalization', () => {
  test('runtime date is injected into the system prompt', () => {
    const prompt = buildBoluSystemPrompt({
      contextFacts: '',
      documentOperation: true,
      runtimeDate: '2026-12-17',
    })
    expect(prompt).toContain('Current runtime date (YYYY-MM-DD): 2026-12-17')
    expect(buildBoluSystemPrompt({ contextFacts: '', documentOperation: false })).toMatch(
      /Current runtime date \(YYYY-MM-DD\): \d{4}-\d{2}-\d{2}/,
    )
  })

  test('stale and missing dates are corrected; explicit historical dates are preserved', () => {
    expect(normalizeIssueDate('2025-12-16', 'Write invoice for 4 marconi', NOW)).toBe('2026-12-17')
    expect(normalizeIssueDate(undefined, 'Write invoice for 4 marconi', NOW)).toBe('2026-12-17')
    expect(normalizeIssueDate('not-a-date', 'Write invoice', NOW)).toBe('2026-12-17')
    expect(normalizeIssueDate('2025-12-16', 'Backdated to 2025-12-16 please', NOW)).toBe('2025-12-16')
    expect(normalizeIssueDate('2025-12-16', 'Use last year\'s date of 2025-12-16', NOW)).toBe('2025-12-16')
    expect(normalizeIssueDate('2026-11-01', 'Write invoice', NOW)).toBe('2026-11-01')
  })
})

describe('WhatsApp "4 marconi" structured-envelope replay', () => {
  const whatsappText = [
    'Write invoice for Marconi Energy Ltd',
    '4 marconi',
    '60kva genset exhaust system repair',
    'Exhaust flex 25k',
    'Insulation wrap 6k',
    'Welding work 45k',
    '2 trip Transportation 20k',
  ].join('\n')

  const recordedModelText = `\`\`\`json\n${JSON.stringify({
    bolu_operation: {
      operationType: 'create-document',
      documentFamily: 'invoice',
      payload: {
        client_name: 'Marconi Energy Ltd',
        title: '4 marconi - 60kva genset exhaust system repair',
        issue_date: '2025-12-16',
        notes: [
          { type: 'paragraph', children: [{ text: '4 marconi / 60kva genset exhaust system repair' }] },
        ],
        items: [
          { description: 'Exhaust flex', quantity: 1, unit_price: 25000 },
          { description: 'Insulation wrap', quantity: 1, unit_price: 6000 },
          { description: 'Welding work', quantity: 1, unit_price: 45000 },
        ],
        extra_charges: [{ name: 'Transportation (2 Trips)', amount: 20000, withTax: false }],
      },
      followUpChips: ['Add site note', 'Check VAT/WHT', 'Set payment terms'],
    },
  })}\n\`\`\``

  test('interpretBoluProposal builds a clean Turn 1 draft from the recorded model envelope', async () => {
    const interpretation = await interpretBoluProposal({
      rawText: recordedModelText,
      tenantClient: tenantClient(),
      canRead: () => true,
      userText: whatsappText,
    })
    expect(interpretation.hasOperation).toBe(true)
    expect(interpretation.proposal).not.toBeNull()

    const proposal = interpretation.proposal as any
    expect(proposal.operationType).toBe('create-document')
    expect(proposal.documentFamily).toBe('invoice')
    expect(proposal.payload.title).toContain('60kva genset exhaust system repair')
    expect(Array.isArray(proposal.payload.notes)).toBe(true)
    expect(proposal.payload.notes[0].children[0].text).toContain('4 marconi')
    expect(proposal.payload.items.map((item: any) => item.unit_price)).toEqual([25000, 6000, 45000])
    expect(proposal.payload.items.every((item: any) => item.pricingStatus === 'priced')).toBe(true)
    expect(proposal.payload.extra_charges).toEqual([
      { label: 'Transportation (2 Trips)', value: 20000, vatApplicable: false },
    ])
    expect(proposal.payload.issue_date).toBe(new Date().toISOString().slice(0, 10))
    expect(proposal.followUpChips).toEqual(['Add site note', 'Check VAT/WHT', 'Set payment terms'])
    expect(interpretation.finalText).not.toMatch(/Company is Which company/i)
  })

  test('buildDocumentCreateProposal keeps the three repair items and non-taxable transport charge', () => {
    const validation = validateInvoiceCreateInput({
      client_name: 'Marconi Energy Ltd',
      title: '4 marconi - 60kva genset exhaust system repair',
      issue_date: '2025-12-16',
      notes: [{ type: 'paragraph', children: [{ text: '4 marconi / 60kva genset exhaust system repair' }] }],
      items: [
        { description: 'Exhaust flex', quantity: 1, unit_price: 25000 },
        { description: 'Insulation wrap', quantity: 1, unit_price: 6000 },
        { description: 'Welding work', quantity: 1, unit_price: 45000 },
      ],
      extra_charges: [{ name: 'Transportation (2 Trips)', amount: 20000, withTax: false }],
    })
    expect(validation.valid).toBe(true)
    const proposal = buildDocumentCreateProposal('invoice', validation.data)
    expect(proposal.payload.items).toHaveLength(3)
    expect(proposal.payload.items.map((item) => item.unit_price)).toEqual([25000, 6000, 45000])
    expect(proposal.payload.extra_charges).toEqual([
      { label: 'Transportation (2 Trips)', value: 20000, vatApplicable: false },
    ])
    expect(proposal.computedTotals.extraChargesTotal).toBe(20000)
  })
})

describe('migration-verified client and recent document context', () => {
  test('client address columns and document notes are surfaced in contextFacts', async () => {
    const client = tenantClient({ docNotes: 'Exhaust flex replaced; revisit insulation wrap.' })
    const recent = await readRecentClientDocuments(client, 'cli-marconi')
    expect(recent.invoices[0].notes).toBe('Exhaust flex replaced; revisit insulation wrap.')

    const facts = await resolveOperationFacts({
      text: 'Write invoice for Marconi Energy Ltd with exhaust flex',
      tenantClient: client,
      pageContext: {} as any,
      canRead: () => true,
    })
    expect(facts).not.toBeNull()
    const text = facts?.kind === 'message' ? facts.text : JSON.stringify(facts)
    expect(text).toContain('4 Marconi Street')
    expect(text).toContain('Port Harcourt')
    expect(text).toContain('Rivers')
    expect(text).toContain('Exhaust flex replaced')
  })
})

describe('bounded per-instance turnId deduplication', () => {
  test('a turnId is claimed once, expires after TTL, and the map is size capped', () => {
    expect(claimBoluTurnId(null)).toBe(true)
    expect(claimBoluTurnId('phase3-a', 1000)).toBe(true)
    expect(claimBoluTurnId('phase3-a', 1001)).toBe(false)
    expect(claimBoluTurnId('phase3-a', 1000 + 5 * 60 * 1000)).toBe(true)

    for (let index = 0; index < 500; index += 1) {
      expect(claimBoluTurnId(`phase3-cap-${index}`, 20000)).toBe(true)
    }
    expect(claimBoluTurnId('phase3-cap-0', 20001)).toBe(false)
    expect(claimBoluTurnId('phase3-overflow', 20002)).toBe(true)
    expect(claimBoluTurnId('phase3-cap-0', 20003)).toBe(true)
  })
})
