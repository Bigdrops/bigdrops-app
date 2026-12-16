import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { DecisionCard, type DecisionCardItem } from '@/components/ai-assistant/chat/DecisionCard'
import { ProposalCardView } from '@/components/ai-assistant/chat/assistant-chat-parts'
import { buildDocumentCreateProposal } from '@/lib/ai-assistant/bolu-operations'
import { buildCommercialRecommendations } from '@/lib/ai-assistant/bolu-commercial-language'
import { interpretBoluProposal } from '@/lib/ai-assistant/bolu-proposal-engine'

test('Pending clarification renders in DecisionCard and not inside ProposalCardView', () => {
  const proposal = buildDocumentCreateProposal('invoice', {
    client_name: 'Solwood industry Ltd',
    items: [{ description: '6w pot light', quantity: 2, unit_price: 5000 }],
  })
  proposal.clarification = {
    id: 'clarify-1',
    reason: 'Clarify payment terms.',
    questions: [
      {
        id: 'payment_terms',
        prompt: 'Which payment terms should apply?',
        options: [
          { id: 'net-30', label: 'Net 30' },
          { id: 'due-on-receipt', label: 'Due on Receipt' },
        ],
        allowFreeText: true,
      },
    ],
  }

  const cardHtml = renderToStaticMarkup(React.createElement(ProposalCardView, { proposal }))
  assert.doesNotMatch(cardHtml, /Which payment terms should apply\?/)
  assert.doesNotMatch(cardHtml, /Wording recommendations/i)
  assert.doesNotMatch(cardHtml, /Suggestions/i)

  const items: DecisionCardItem[] = [
    {
      id: 'payment_terms',
      kind: 'clarification',
      prompt: 'Which payment terms should apply?',
      options: [
        { id: 'net-30', label: 'Net 30', recommended: true },
        { id: 'due-on-receipt', label: 'Due on Receipt' },
      ],
      allowFreeText: true,
    },
  ]

  const decisionHtml = renderToStaticMarkup(
    React.createElement(DecisionCard, {
      items,
      onAnswerClarification: () => {},
      onApplySuggestion: () => {},
      onLater: () => {},
    }),
  )
  assert.match(decisionHtml, /Which payment terms should apply\?/)
  assert.match(decisionHtml, /Recommended/)
  assert.match(decisionHtml, /Something else\.\.\./)
  assert.match(decisionHtml, /Later/)
})

test('DecisionCard wires options to clarification handler and Later keeps proposal pending_approval', () => {
  const decisionCardSource = fs.readFileSync(
    path.resolve('src/components/ai-assistant/chat/DecisionCard.tsx'),
    'utf8',
  )
  const workspaceSource = fs.readFileSync(
    path.resolve('src/components/ai-assistant/chat/BoluChatWorkspace.tsx'),
    'utf8',
  )

  assert.match(decisionCardSource, /onAnswerClarification\(current\.id,\s*\{\s*optionId:\s*option\.id\s*\}\)/)
  assert.match(decisionCardSource, /onAnswerClarification\(current\.id,\s*\{\s*text:\s*clean\s*\}\)/)
  assert.match(decisionCardSource, /onClick=\{onLater\}/)
  assert.match(workspaceSource, /onLater=\{\(\) => setDeferredDecisionOpId\(activeProposal\.opId\)\}/)
  assert.match(workspaceSource, /onReopenDecisions=\{\(\) => setDeferredDecisionOpId\(null\)\}/)
})

test('With no model suggestions none show, and capitalisation-only wording recommendations are skipped', async () => {
  const rawText = [
    'Prepared an invoice draft for Solwood industry Ltd.',
    '```json',
    JSON.stringify({
      bolu_operation: {
        operationType: 'create-document',
        documentFamily: 'invoice',
        payload: {
          client_name: 'Solwood industry Ltd',
          items: [{ description: 'insulation tape', quantity: 2, unit_price: 1500 }],
        },
      },
    }),
    '```',
  ].join('\n')

  const result = await interpretBoluProposal({
    rawText,
    userText: 'Create invoice for Solwood industry Ltd: 2 insulation tape at 1500 each',
  })

  assert.equal(result.hasOperation, true)
  assert.ok(result.proposal && result.proposal.operationType === 'create-document')
  assert.equal(result.proposal.modelSuggestions, undefined)
  assert.equal(result.proposal.suggestions, undefined)
  assert.deepEqual(buildCommercialRecommendations([{ description: 'insulation tape' }]), [])
})

test('Model suggestions and followUpChips from bolu_operation are parsed without dashes', async () => {
  const rawText = [
    'Prepared an invoice draft.',
    '```json',
    JSON.stringify({
      bolu_operation: {
        operationType: 'create-document',
        documentFamily: 'invoice',
        payload: {
          client_name: 'Solwood industry Ltd',
          items: [{ description: '6w pot light', quantity: 4, unit_price: 5000 }],
        },
        suggestions: [
          {
            field: 'payment_terms',
            text: 'Set payment terms for this invoice?',
            options: [{ label: 'Net 30', recommended: true }, { label: 'Due on Receipt' }],
          },
        ],
        followUpChips: ['Add a delivery note', 'Set due date to next Friday'],
      },
    }),
    '```',
  ].join('\n')

  const result = await interpretBoluProposal({
    rawText,
    userText: 'Create invoice for Solwood industry Ltd: 4 6w pot light at 5000 each',
  })

  assert.ok(result.proposal && result.proposal.operationType === 'create-document')
  assert.equal(result.proposal.modelSuggestions?.length, 1)
  assert.equal(result.proposal.modelSuggestions?.[0].field, 'payment_terms')
  assert.equal(result.proposal.modelSuggestions?.[0].options?.[0].recommended, true)
  assert.deepEqual(result.followUpChips, ['Add a delivery note', 'Set due date to next Friday'])
})

test('DecisionCard render includes numbers, options, controls, and only supplied extras', () => {
  const handlers = {
    onAnswerClarification: () => {},
    onApplySuggestion: () => {},
    onLater: () => {},
  }

  const singleHtml = renderToStaticMarkup(
    React.createElement(DecisionCard, {
      ...handlers,
      items: [
        {
          id: 'client',
          kind: 'clarification',
          prompt: 'Which client should this invoice use?',
          options: [{ id: 'solwood', label: 'Solwood industry Ltd' }],
          allowFreeText: false,
        },
      ],
    }),
  )
  assert.match(singleHtml, /Which client should this invoice use\?/)
  assert.match(singleHtml, /Solwood industry Ltd/)
  assert.match(singleHtml, />1</)
  assert.match(singleHtml, /This changes the draft/)
  assert.match(singleHtml, /Later/)
  assert.doesNotMatch(singleHtml, /Recommended/)
  assert.doesNotMatch(singleHtml, /Something else\.\.\./)
  assert.doesNotMatch(singleHtml, /1 of 1/)
  assert.doesNotMatch(singleHtml, /Previous decision/)
  assert.doesNotMatch(singleHtml, /Next decision/)
  assert.doesNotMatch(singleHtml, /items need your input/)

  const multipleHtml = renderToStaticMarkup(
    React.createElement(DecisionCard, {
      ...handlers,
      items: [
        {
          id: 'payment_terms',
          kind: 'clarification',
          prompt: 'Which payment terms should apply?',
          options: [
            { id: 'net-30', label: 'Net 30', recommended: true },
            { id: 'receipt', label: 'Due on Receipt' },
          ],
          allowFreeText: true,
        },
        {
          id: 'title_suggestion',
          kind: 'suggestion',
          field: 'title',
          prompt: 'Set a clearer document title?',
          options: [{ id: 'site-invoice', label: 'Site invoice' }],
          allowFreeText: true,
        },
      ],
    }),
  )
  assert.match(multipleHtml, /Which payment terms should apply\?/)
  assert.match(multipleHtml, /Net 30/)
  assert.match(multipleHtml, /Due on Receipt/)
  assert.match(multipleHtml, /Something else\.\.\./)
  assert.match(multipleHtml, /1 of 2/)
  assert.match(multipleHtml, /Previous decision/)
  assert.match(multipleHtml, /Next decision/)
  assert.match(multipleHtml, /2 items need your input/)
  assert.match(multipleHtml, /Later/)
  assert.match(multipleHtml, /This changes the draft/)
  assert.equal((multipleHtml.match(/Recommended/g) ?? []).length, 1)
  assert.doesNotMatch(multipleHtml, /Set a clearer document title\?/)
  assert.ok(
    multipleHtml.indexOf('2 items need your input') < multipleHtml.indexOf('ac-decision-card'),
    'Status line must render above the decision card',
  )

  const totalChangeHtml = renderToStaticMarkup(
    React.createElement(DecisionCard, {
      ...handlers,
      items: [
        {
          id: 'discount_suggestion',
          kind: 'suggestion',
          field: 'discount',
          prompt: 'Apply a discount?',
          options: [{ id: 'five', label: '5 percent' }],
          allowFreeText: false,
        },
      ],
    }),
  )
  assert.match(totalChangeHtml, /Apply a discount\?/)
  assert.match(totalChangeHtml, /This changes discount and the total/)
  assert.doesNotMatch(totalChangeHtml, /Something else\.\.\./)
})

test('ProposalCardView markup contains no question text or suggestion text', () => {
  const proposal = buildDocumentCreateProposal('invoice', {
    client_name: 'Solwood industry Ltd',
    items: [{ description: '6w pot light', quantity: 2, unit_price: 5000 }],
  })
  proposal.clarification = {
    id: 'clarify-1',
    reason: 'Clarify payment terms.',
    questions: [
      {
        id: 'payment_terms',
        prompt: 'Which payment terms should apply?',
        options: [
          { id: 'net-30', label: 'Net 30 question option' },
          { id: 'due-on-receipt', label: 'Due on Receipt question option' },
        ],
        allowFreeText: true,
      },
    ],
  }
  proposal.modelSuggestions = [
    {
      id: 'suggestion-1',
      field: 'payment_terms',
      text: 'Add payment terms to this draft?',
      options: [
        { id: 'opt-1', label: 'Net 30 suggestion option', recommended: true },
        { id: 'opt-2', label: 'Due on Receipt suggestion option' },
      ],
    },
  ]
  proposal.suggestions = ['A fixed suggestion that must not render']

  const cardHtml = renderToStaticMarkup(React.createElement(ProposalCardView, { proposal }))
  assert.doesNotMatch(cardHtml, /Which payment terms should apply\?/)
  assert.doesNotMatch(cardHtml, /Net 30 question option/)
  assert.doesNotMatch(cardHtml, /Due on Receipt question option/)
  assert.doesNotMatch(cardHtml, /Add payment terms to this draft\?/)
  assert.doesNotMatch(cardHtml, /Net 30 suggestion option/)
  assert.doesNotMatch(cardHtml, /Due on Receipt suggestion option/)
  assert.doesNotMatch(cardHtml, /A fixed suggestion that must not render/)
  assert.doesNotMatch(cardHtml, /Suggestions/i)
  assert.doesNotMatch(cardHtml, /Wording recommendations/i)
})

test('Touched UI files and bolu-prompt.ts have no user-visible em or en dashes', () => {
  const files = [
    'src/components/ai-assistant/chat/DecisionCard.tsx',
    'src/components/ai-assistant/chat/BoluChatWorkspace.tsx',
    'src/components/ai-assistant/chat/assistant-chat-parts.tsx',
    'src/components/ai-assistant/chat/assistant-chat-panel.tsx',
    'src/lib/ai-assistant/bolu-prompt.ts',
  ]
  for (const rel of files) {
    const lines = fs.readFileSync(path.resolve(rel), 'utf8').split(/\r?\n/)
    let inJsxComment = false
    lines.forEach((line, idx) => {
      const trimmed = line.trim()
      if (trimmed.includes('{/*')) inJsxComment = true
      if (inJsxComment || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) {
        if (trimmed.includes('*/}')) inJsxComment = false
        return
      }
      assert.doesNotMatch(
        line,
        /[\u2013\u2014]/,
        `Unexpected em/en dash in ${rel}:${idx + 1}: ${trimmed}`,
      )
    })
  }
})
