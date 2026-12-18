/**
 * Phase 4: contextual model suggestions, phantom-draft guard, unpriced header
 * drafting, and prose-to-operation switching.
 */

import { describe, expect, it as test } from 'bun:test'

import { interpretBoluProposal } from '../../lib/ai-assistant/bolu-proposal-engine'
import { buildBoluSystemPrompt } from '../../lib/ai-assistant/bolu-prompt'
import {
  claimsDocumentDraftWithoutOperation,
  extractStreamTextFromSse,
  guardPhantomDraftStream,
  isBoluDocumentDraftRequest,
  PHANTOM_DRAFT_FALLBACK_TEXT,
  PHANTOM_DRAFT_RETRY_INSTRUCTION,
} from '../../../api/bolu-chat'

function tenantClient() {
  return {
    isReady: true,
    schemaName: 'entity_phase4_test',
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
                  {
                    id: 'cli-breeze',
                    name: 'Breeze',
                    email: 'ops@breeze.ng',
                    phone: '08012345678',
                    contact_person: 'Mujay',
                    address: '4 Marconi Street',
                    city: 'Port Harcourt',
                    state: 'Rivers',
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

const THINKING_THROUGH_TURN = 'I have a business task I need help thinking through.'

const WHATSAPP_SHEET = [
  '[16/12, 20:23] Mujay: Write invoice for 4 marconi',
  '60kva genset exhaust system repair',
  'Exhaust flex 25k',
  'Insulation wrap 6k',
  'Welding work 45k',
  '2 trip Transportation 20k',
  '[16/12, 21:14] Mujay: Urgent',
  '[16/12, 21:14] BIGDROPS: Which company',
  '[16/12, 21:15] Mujay: Breeze',
].join('\n')

const MODEL_CHIPS = [
  'Add a site note for Breeze genset repair',
  'Check VAT/WHT on this repair invoice',
  'Set payment terms for Breeze',
]

const RECORDED_TURN_TWO_ENVELOPE = `\`\`\`json\n${JSON.stringify({
  bolu_operation: {
    operationType: 'create-document',
    documentFamily: 'invoice',
    payload: {
      client_name: 'Breeze',
      title: '4 marconi - 60kva genset exhaust system repair',
      issue_date: '2026-12-17',
      notes: [
        {
          type: 'paragraph',
          children: [{ text: '4 marconi / 60kva genset exhaust system repair' }],
        },
      ],
      items: [
        { description: 'Exhaust flex', quantity: 1, unit_price: 25000 },
        { description: 'Insulation wrap', quantity: 1, unit_price: 6000 },
        { description: 'Welding work', quantity: 1, unit_price: 45000 },
      ],
      extra_charges: [{ name: 'Transportation (2 Trips)', amount: 20000, withTax: false }],
    },
    followUpChips: MODEL_CHIPS,
  },
})}\n\`\`\``

function sseResult(text: string): any {
  const frame = `data: ${JSON.stringify({
    choices: [{ delta: { content: text }, finish_reason: 'stop' }],
  })}\n\ndata: [DONE]\n\n`
  return {
    ok: true,
    requestStartedAt: Date.now(),
    response: new Response(frame, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
    }),
  }
}

async function resultText(result: any): Promise<string> {
  return extractStreamTextFromSse(await result.response.text())
}

describe('Phase 4 contextual suggestions', () => {
  test('model followUpChips are parsed, validated, and free of freight templates', async () => {
    const interpretation = await interpretBoluProposal({
      rawText: RECORDED_TURN_TWO_ENVELOPE,
      tenantClient: tenantClient(),
      canRead: () => true,
      userText: WHATSAPP_SHEET,
      priorUserTexts: [THINKING_THROUGH_TURN],
      enforceCommercialState: true,
    })
    const proposal = interpretation.proposal as any
    expect(proposal).not.toBeNull()
    expect(interpretation.followUpChips).toEqual(MODEL_CHIPS)
    expect(proposal.followUpChips).toEqual(MODEL_CHIPS)
    expect(interpretation.followUpChips?.some((chip: string) => /freight|shipment/i.test(chip))).toBe(false)
  })

  test('full multi-turn transcript produces the Turn 2 draft with title, notes, 3 items, Transportation and chips', async () => {
    expect(isBoluDocumentDraftRequest([
      { role: 'user', content: THINKING_THROUGH_TURN },
      { role: 'assistant', content: 'Go ahead and describe it. I will help you work through it.' },
      { role: 'user', content: WHATSAPP_SHEET },
    ])).toBe(true)

    const interpretation = await interpretBoluProposal({
      rawText: RECORDED_TURN_TWO_ENVELOPE,
      tenantClient: tenantClient(),
      canRead: () => true,
      userText: WHATSAPP_SHEET,
      priorUserTexts: [THINKING_THROUGH_TURN],
      enforceCommercialState: true,
    })
    expect(interpretation.hasOperation).toBe(true)
    const proposal = interpretation.proposal as any
    expect(proposal).not.toBeNull()
    expect(proposal.operationType).toBe('create-document')
    expect(proposal.documentFamily).toBe('invoice')
    expect(proposal.payload.title).toContain('60kva genset exhaust system repair')
    expect(proposal.payload.title).toContain('4 marconi')
    expect(JSON.stringify(proposal.payload.notes)).toContain('60kva genset exhaust system repair')
    expect(proposal.payload.items).toHaveLength(3)
    expect(proposal.payload.items.map((item: any) => item.unit_price)).toEqual([25000, 6000, 45000])
    expect(proposal.payload.items.every((item: any) => item.pricingStatus === 'priced')).toBe(true)
    expect(proposal.payload.extra_charges).toEqual([
      { label: 'Transportation (2 Trips)', value: 20000, vatApplicable: false },
    ])
    expect(proposal.payload.issue_date).toBe('2026-12-17')
    expect(interpretation.followUpChips).toEqual(MODEL_CHIPS)
    expect(interpretation.finalText).not.toMatch(/Company is Which company/i)
  })
})

describe('Phase 4 phantom-draft guard', () => {
  test('detects drafted/created/ready prose only when bolu_operation is absent', () => {
    expect(claimsDocumentDraftWithoutOperation('The invoice for 4 marconi is drafted with the following items: - 60kva genset exhaust system repair')).toBe(true)
    expect(claimsDocumentDraftWithoutOperation('I have prepared the invoice for Breeze.')).toBe(true)
    expect(claimsDocumentDraftWithoutOperation('There is no invoice yet. Nothing has been created or saved.')).toBe(false)
    expect(claimsDocumentDraftWithoutOperation(`The invoice is drafted.\n\`\`\`json\n{"bolu_operation":{"operationType":"create-document"}}\n\`\`\``)).toBe(false)
  })

  test('phantom prose triggers exactly one retry and returns the repaired envelope', async () => {
    const messages = [
      { role: 'system' as const, content: 'system prompt' },
      { role: 'user' as const, content: WHATSAPP_SHEET },
    ]
    let retries = 0
    const guarded = await guardPhantomDraftStream({
      first: sseResult('The invoice for 4 marconi is drafted with the following items: - Exhaust flex, amount 25000'),
      messages,
      retry: async (retryMessages) => {
        retries += 1
        const retryInstruction = retryMessages[retryMessages.length - 1]?.content
        expect(retryInstruction).toBe(PHANTOM_DRAFT_RETRY_INSTRUCTION)
        expect(retryInstruction).toContain('bolu_operation')
        expect(retryInstruction).toContain('title')
        expect(retryInstruction).toContain('extra_charges')
        expect(retryInstruction).toContain('withTax')
        return sseResult(RECORDED_TURN_TWO_ENVELOPE)
      },
    })
    expect(retries).toBe(1)
    const text = await resultText(guarded)
    expect(text).toContain('"bolu_operation"')
    expect(text).toContain('followUpChips')
  })

  test('retry that still omits bolu_operation is replaced with an honest fallback', async () => {
    const messages = [{ role: 'user' as const, content: WHATSAPP_SHEET }]
    let retries = 0
    const guarded = await guardPhantomDraftStream({
      first: sseResult('The invoice for 4 marconi is drafted with the following items.'),
      messages,
      retry: async () => {
        retries += 1
        return sseResult('The invoice for Breeze is ready and has been drafted.')
      },
    })
    expect(retries).toBe(1)
    const text = await resultText(guarded)
    expect(text).toBe(PHANTOM_DRAFT_FALLBACK_TEXT)
    expect(text).not.toMatch(/is drafted|has been drafted|drafted with/i)
    expect(text).toMatch(/try again|could not/i)
  })

  test('non-phantom prose does not consume a retry', async () => {
    const messages = [{ role: 'user' as const, content: WHATSAPP_SHEET }]
    let retries = 0
    const honest = sseResult('There is no invoice yet. Which company should I use?')
    const guarded = await guardPhantomDraftStream({
      first: honest,
      messages,
      retry: async () => {
        retries += 1
        return sseResult('unexpected retry')
      },
    })
    expect(retries).toBe(0)
    expect(await resultText(guarded)).toBe('There is no invoice yet. Which company should I use?')
  })
})

describe('Phase 4 prompt rules', () => {
  test('prompt requires title/notes for unpriced headings, immediate drafting, and prose-to-operation switching', () => {
    const prompt = buildBoluSystemPrompt({
      contextFacts: '',
      documentOperation: true,
      runtimeDate: '2026-12-17',
    })
    expect(prompt).toContain('opening "thinking through" turn never locks the thread into prose')
    expect(prompt).toContain('single unpriced scope or equipment heading above multiple priced lines')
    expect(prompt).toContain('MUST be placed in "title" and rich-text "notes"')
    expect(prompt).toContain('Never turn it into a blocking unit_price: null question')
    expect(prompt).toContain('include a non-blocking follow-up chip offering to promote it to a billable line')
    expect(prompt).toContain('Always include 2 or 3 short "followUpChips"')
    expect(prompt).toContain('Never flatten several items into one inline')
  })
})
