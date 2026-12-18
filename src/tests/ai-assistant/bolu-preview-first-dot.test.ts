/**
 * Preview-First Draft UX — real production helpers.
 *
 * Tests the exported pure helpers from BoluChatWorkspace and the AssistantHeader
 * component markup to verify the dot/ring renders correctly.
 */
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it as test } from 'bun:test'

import { getDraftPreviewKey, isPreviewUnseen } from '../../components/ai-assistant/chat/BoluChatWorkspace'
import { AssistantHeader } from '../../components/ai-assistant/chat/assistant-chat-chrome'
import { summarizeProposalDraftItems } from '../../lib/ai-assistant/bolu-operations'

// ---------------------------------------------------------------------------
// getDraftPreviewKey — stable key derivation
// ---------------------------------------------------------------------------
describe('getDraftPreviewKey', () => {
  const baseProposal = {
    status: 'pending_approval' as const,
    payload: {
      client_name: 'Breeze Ltd',
      title: 'Genset repair',
      items: [{ description: 'Exhaust flex', quantity: 1, unit_price: 25000 }],
      extra_charges: [{ name: 'Transportation (2 Trips)', amount: 20000, withTax: false }],
    },
    updatedAt: '2026-12-17T10:00:00Z',
  }

  test('returns a non-null string for a pending_approval draft', () => {
    const key = getDraftPreviewKey(baseProposal)
    expect(key).not.toBeNull()
    expect(typeof key).toBe('string')
  })

  test('returns null for null proposal', () => {
    expect(getDraftPreviewKey(null)).toBeNull()
  })

  test('returns null when proposal has no payload (advance-config shape)', () => {
    expect(getDraftPreviewKey({ status: 'pending_approval' } as any)).toBeNull()
  })

  test('returns null for a non-actionable status (filed)', () => {
    expect(getDraftPreviewKey({ ...baseProposal, status: 'filed' })).toBeNull()
  })

  test('key changes when item price changes', () => {
    const k1 = getDraftPreviewKey(baseProposal)
    const k2 = getDraftPreviewKey({
      ...baseProposal,
      payload: {
        ...baseProposal.payload,
        items: [{ description: 'Exhaust flex', quantity: 1, unit_price: 30000 }],
      },
    })
    expect(k1).not.toBe(k2)
  })

  test('key changes when extra_charges change', () => {
    const k1 = getDraftPreviewKey(baseProposal)
    const k2 = getDraftPreviewKey({
      ...baseProposal,
      payload: { ...baseProposal.payload, extra_charges: [] },
    })
    expect(k1).not.toBe(k2)
  })

  test('key changes when updatedAt changes (re-draft)', () => {
    const k1 = getDraftPreviewKey(baseProposal)
    const k2 = getDraftPreviewKey({ ...baseProposal, updatedAt: '2026-12-17T11:00:00Z' })
    expect(k1).not.toBe(k2)
  })

  test('approved_pending_save status also yields a key', () => {
    const key = getDraftPreviewKey({ ...baseProposal, status: 'approved_pending_save' })
    expect(key).not.toBeNull()
  })
})

// ---------------------------------------------------------------------------
// isPreviewUnseen — dot visibility logic
// ---------------------------------------------------------------------------
describe('isPreviewUnseen', () => {
  const KEY = 'pending_approval|Breeze Ltd|Genset repair|...'

  test('true: draft exists, panel closed, key not yet seen', () => {
    expect(isPreviewUnseen(KEY, null, false)).toBe(true)
  })

  test('false: panel is open (user is looking at it)', () => {
    expect(isPreviewUnseen(KEY, null, true)).toBe(false)
  })

  test('false: seenPreviewKey matches current key', () => {
    expect(isPreviewUnseen(KEY, KEY, false)).toBe(false)
  })

  test('true: draft updated after panel was last opened (keys differ)', () => {
    expect(isPreviewUnseen(KEY, 'old-key', false)).toBe(true)
  })

  test('false: no active document (null key)', () => {
    expect(isPreviewUnseen(null, null, false)).toBe(false)
  })

  test('false: null key even when panel is closed and no seen key', () => {
    expect(isPreviewUnseen(null, 'some-old-key', false)).toBe(false)
  })

  test('thread reset: after clearing seenPreviewKey to null, unseen is true when panel closed', () => {
    // Simulate: seenPreviewKey reset to null on thread switch
    const seenAfterReset: string | null = null
    expect(isPreviewUnseen(KEY, seenAfterReset, false)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// AssistantHeader — component markup
// Verify the dot <span> and ring class appear/disappear correctly, with no
// mojibake in aria-label.
// ---------------------------------------------------------------------------
describe('AssistantHeader markup', () => {
  const baseProps = {
    onOpenSettings: () => undefined,
    onOpenContext: () => undefined,
    contextOpen: false,
    showContext: true,
  }

  test('hasUnseenPreview=false: PanelRight is size-4, no dot span, plain aria-label', () => {
    const html = renderToStaticMarkup(
      React.createElement(AssistantHeader, { ...baseProps, hasUnseenPreview: false }),
    )
    // Icon stays size-4
    expect(html).toContain('size-4')
    // No dot span
    expect(html).not.toContain('motion-safe:animate-pulse')
    expect(html).not.toContain('ring-[var(--ac-primary)]')
    // Plain aria-label (no draft-updated text)
    expect(html).toContain('Open Document Preview')
    expect(html).not.toContain('draft updated')
    // No mojibake
    expect(html).not.toContain('\u00b0')   // degree sign °
    expect(html).not.toContain('\ufffd')   // replacement character
    expect(html).not.toContain('shadow-glow')
  })

  test('hasUnseenPreview=true: size-4 icon, sibling dot span renders, ring class renders, updated aria-label, no mojibake', () => {
    const html = renderToStaticMarkup(
      React.createElement(AssistantHeader, { ...baseProps, hasUnseenPreview: true }),
    )
    // Icon stays size-4 (not overridden)
    expect(html).toContain('size-4')
    // Dot span with pulse
    expect(html).toContain('motion-safe:animate-pulse')
    // Ring on the button
    expect(html).toContain('ring-2')
    expect(html).toContain('ring-[var(--ac-primary)]')
    // Updated aria-label — the em dash (U+2014) in the string
    expect(html).toContain('draft updated')
    // No mojibake characters
    expect(html).not.toContain('\u00b0')
    expect(html).not.toContain('\ufffd')
    expect(html).not.toContain('shadow-glow')
    // Dot bg color via ac-primary
    expect(html).toContain('bg-[var(--ac-primary)]')
  })
})

// ---------------------------------------------------------------------------
// Gate 1 blocking: missing_price items block isGate1Ready
// ---------------------------------------------------------------------------
describe('Gate 1 missing_price guard (via summarizeProposalDraftItems)', () => {
  test('all priced: isGate1Ready true', () => {
    const proposal = {
      operationType: 'create-document' as const,
      status: 'pending_approval' as const,
      payload: {
        client_name: 'Breeze Ltd',
        items: [
          { description: 'Exhaust flex', quantity: 1, unit_price: 25000, pricingStatus: 'priced' },
          { description: 'Insulation wrap', quantity: 1, unit_price: 6000, pricingStatus: 'priced' },
        ],
      },
    } as any
    const summary = summarizeProposalDraftItems(proposal)
    expect(summary.isGate1Ready).toBe(true)
    expect(summary.missingPriceItems.length).toBe(0)
  })

  test('one missing_price: isGate1Ready false', () => {
    const proposal = {
      operationType: 'create-document' as const,
      status: 'pending_approval' as const,
      payload: {
        client_name: 'Breeze Ltd',
        items: [
          { description: 'Exhaust flex', quantity: 1, unit_price: 0, pricingStatus: 'missing_price' },
          { description: 'Insulation wrap', quantity: 1, unit_price: 6000, pricingStatus: 'priced' },
        ],
      },
    } as any
    const summary = summarizeProposalDraftItems(proposal)
    expect(summary.isGate1Ready).toBe(false)
    expect(summary.missingPriceItems.length).toBe(1)
  })

  test('all missing_price: isGate1Ready false, pricedItems empty', () => {
    const proposal = {
      operationType: 'create-document' as const,
      status: 'pending_approval' as const,
      payload: {
        client_name: 'Breeze Ltd',
        items: [
          { description: 'Item A', quantity: 1, unit_price: 0, pricingStatus: 'missing_price' },
          { description: 'Item B', quantity: 2, unit_price: 0, pricingStatus: 'missing_price' },
        ],
      },
    } as any
    const summary = summarizeProposalDraftItems(proposal)
    expect(summary.isGate1Ready).toBe(false)
    expect(summary.pricedItems.length).toBe(0)
    expect(summary.missingPriceItems.length).toBe(2)
  })
})
