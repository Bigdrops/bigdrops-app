/**
 * bolu-proposal-engine.ts — Authoritative Shared Proposal Interpretation Engine
 *
 * Unifies proposal interpretation, input validation, snapshot resolution,
 * client resolution, and proposal construction across both:
 * 1. The in-memory runtime engine (`bolu-runtime.ts` / `bolu-reducer.ts`)
 * 2. The active React thread pipeline (`bolu-generation.ts` / `useBoluThread.ts`)
 *
 * Guarantees that production UI and automated test suites apply identical
 * business rules, snapshot guards, Gate 1 reviews, and fail-closed checks.
 */

import {
  parseStructuredOperationEnvelope,
  validateInvoiceCreateInput,
  validateInvoiceModifyInput,
  validateBoluAdvanceConfigInput,
  buildDocumentCreateProposal,
  mergeDocumentCreateProposal,
  buildInvoiceModifyProposal,
  buildBoluAdvanceConfigProposal,
  clarificationForClientResolution,
  computeAuthoritativeTotals,
  formatDeterministicDraftSummary,
  normalizeIssueDate,
  type BoluProposal,
  type BoluClientResolution,
  type BoluModelSuggestion,
} from './bolu-operations'
import { ensureProposalIntegrity } from './bolu-proposal-integrity'
import { classifyCreateTask } from './bolu-task-ownership'
import {
  formatBoluCommercialMismatch,
  interpretBoluCommercialTurn,
  reconcileBoluDiscountTiming,
  reconcileBoluSuppliedTotal,
} from './bolu-commercial-state'
import { deriveCommercialDocumentPayload } from './bolu-commercial-derivation'
import type { TenantClient } from '@/lib/tenantClient'
import {
  readBoluClient,
  searchBoluClients,
  readBoluInvoiceAdvanceConfig,
  readBoluModifySnapshot,
  resolveSignatoryForPresentation,
  resolveBankAccountForPresentation,
  type BoluClientMatch,
  type BoluReadAuthorization,
} from './bolu-data'


/**
 * Resolves a proposal's client against the tenant directory.
 *
 * Order: verify a model-supplied client_id, then search by name. Never invents
 * an ID. An ambiguous or missing client is returned as a resolution outcome so
 * the caller can retain the proposal and ask the user.
 */
export async function resolveProposalClient(input: {
  tenantClient?: TenantClient
  clientName: string
  clientId?: string | null
}): Promise<{ client: BoluClientMatch | null; resolution: BoluClientResolution }> {
  const { tenantClient, clientName, clientId } = input

  if (!tenantClient?.isReady) {
    return {
      client: null,
      resolution: { status: 'search_error', query: clientName, error: 'Business records are not available yet.' },
    }
  }

  try {
    // A model-supplied ID is only trusted after a read of that exact record.
    if (clientId) {
      const verified = await readBoluClient(tenantClient, clientId)
      if (verified) return { client: verified, resolution: { status: 'resolved', client: verified } }
    }

    const search = await searchBoluClients(tenantClient, clientName)
    switch (search.status) {
      case 'exact_match':
      case 'single_match':
        return { client: search.client, resolution: { status: 'resolved', client: search.client } }
      case 'ambiguous':
        return { client: null, resolution: { status: 'ambiguous', query: search.query, matches: search.matches } }
      case 'not_found':
        return { client: null, resolution: { status: 'not_found', query: search.query } }
      case 'search_error':
        return { client: null, resolution: { status: 'search_error', query: search.query, error: search.error } }
    }
  } catch {
    // A lookup failure is not an empty client directory.
    return {
      client: null,
      resolution: { status: 'search_error', query: clientName, error: 'Client lookup failed.' },
    }
  }
}

export interface InterpretBoluProposalInput {
  rawText: string
  tenantClient?: TenantClient
  canRead?: BoluReadAuthorization
  previousProposal?: BoluProposal | null
  previousProposalMessageId?: string | null
  /** The user's own wording for this turn, used for commercial-role state. */
  userText?: string
  /**
   * Earlier user messages of the same task, oldest first. Each is merged into
   * the commercial state before this turn so a multi-message task (items,
   * then a payment term) keeps every supplied amount in the state. Omitted,
   * the state is built from `userText` alone.
   */
  priorUserTexts?: string[]
  /**
   * Live-chat paths set this so every model financial value must be backed by
   * the commercial state, even when the state has no billable line yet.
   */
  enforceCommercialState?: boolean
}

export interface InterpretBoluProposalResult {
  hasOperation: boolean
  proposal: BoluProposal | null
  finalText: string
  mergedFromMessageId: string | null
  followUpChips?: string[]
  error?: string
}

const stripDashes = (text: string): string => text.replace(/—/g, ', ').replace(/–/g, '-')

/**
 * Bounded diagnostic metadata for a malformed operation envelope. It never
 * includes the raw payload, customer details, credentials or secret text.
 */
export function buildMalformedOperationDiagnostic(rawText: string, reason: string) {
  const text = String(rawText ?? '')
  const operationType = text.match(/"operationType"\s*:\s*"([A-Za-z0-9_-]{1,40})"/)
  return {
    reason: String(reason ?? 'Malformed structured operation JSON payload.').slice(0, 120),
    textLength: text.length,
    hasOperationEnvelope: /"bolu_operation"/.test(text),
    operationTypeHint: operationType ? operationType[1] : null,
  }
}

function parseModelSuggestions(raw: unknown): BoluModelSuggestion[] {
  if (!Array.isArray(raw)) return []
  const items: BoluModelSuggestion[] = []
  for (let i = 0; i < raw.length && items.length < 3; i += 1) {
    const entry = raw[i]
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const field = typeof record.field === 'string' ? stripDashes(record.field.trim()) : ''
    const text = typeof record.text === 'string' ? stripDashes(record.text.trim()) : ''
    if (!field || !text) continue
    const options = Array.isArray(record.options)
      ? record.options
          .map((opt, optIdx) => {
            if (typeof opt === 'string' && opt.trim()) {
              return { id: `opt-${optIdx}`, label: stripDashes(opt.trim()) }
            }
            if (opt && typeof opt === 'object') {
              const o = opt as Record<string, unknown>
              const label = typeof o.label === 'string' ? stripDashes(o.label.trim()) : ''
              if (!label) return null
              return {
                id: typeof o.id === 'string' && o.id.trim() ? o.id.trim() : `opt-${optIdx}`,
                label,
                ...(o.recommended === true ? { recommended: true } : {}),
                ...(typeof o.description === 'string' && o.description.trim()
                  ? { description: stripDashes(o.description.trim()) }
                  : {}),
              }
            }
            return null
          })
          .filter((opt): opt is NonNullable<typeof opt> => opt !== null)
      : undefined
    items.push({
      id: typeof record.id === 'string' && record.id.trim() ? record.id.trim() : `suggestion-${i}`,
      field,
      text,
      ...(options && options.length > 0 ? { options } : {}),
    })
  }
  return items
}

function parseFollowUpChips(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const chips: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const clean = stripDashes(entry.trim())
    if (!clean || clean.length > 120 || chips.includes(clean)) continue
    chips.push(clean)
    if (chips.length >= 3) break
  }
  return chips
}

/**
 * Authoritative interpretation of AI model output into a validated Bolu proposal.
 * Used identically by bolu-generation (live UI) and bolu-runtime (headless/tests).
 */
export async function interpretBoluProposal(
  input: InterpretBoluProposalInput,
): Promise<InterpretBoluProposalResult> {
  let finalText = input.rawText.replace(/—/g, ' - ').replace(/–/g, '-')
  let parsedProposal: BoluProposal | null = null
  let mergedFromMessageId: string | null = null
  const envelope = parseStructuredOperationEnvelope(finalText)

  if (!envelope.hasOperation) {
    return {
      hasOperation: false,
      proposal: null,
      finalText,
      mergedFromMessageId: null,
    }
  }

  if (envelope.error) {
    console.warn(
      '[bolu-proposal-engine] Malformed structured operation payload:',
      buildMalformedOperationDiagnostic(input.rawText, envelope.error),
    )
    return {
      hasOperation: true,
      proposal: null,
      // Never expose the model's raw text, malformed JSON or payload fragments.
      finalText: 'I could not prepare that document. Please try again.',
      mergedFromMessageId: null,
      error: envelope.error,
    }
  }

  if (!envelope.rawOperation) {
    return {
      hasOperation: true,
      proposal: null,
      finalText: 'I could not prepare that document. Please try again.',
      mergedFromMessageId: null,
    }
  }

  const rawOp = envelope.rawOperation as Record<string, unknown>
  const modelSuggestions = parseModelSuggestions(rawOp.suggestions)
  const followUpChips = parseFollowUpChips(rawOp.followUpChips)
  const opType = rawOp.operationType
  const documentFamily: 'invoice' | 'quotation' | null =
    rawOp.documentFamily === 'invoice' || rawOp.documentFamily === 'quotation'
      ? rawOp.documentFamily
      : null

  // Reject unsupported operation types
  if (opType !== 'create-document' && opType !== 'modify-document' && opType !== 'advance-invoice-config') {
    const errorMsg = `Unsupported operation type "${String(opType)}". Bolu supports creating and modifying documents, and Advance Invoice configuration on invoices.`
    return {
      hasOperation: true,
      proposal: null,
      finalText: errorMsg,
      mergedFromMessageId: null,
      error: errorMsg,
    }
  }

  // Reject unsupported document families
  if (opType !== 'advance-invoice-config' && !documentFamily) {
    const docFamilyRaw = String(rawOp.documentFamily ?? '')
    const errorMsg = `I detected a proposal for document family "${docFamilyRaw}", but Bolu currently only supports invoices and quotations.`
    return {
      hasOperation: true,
      proposal: null,
      finalText: errorMsg,
      mergedFromMessageId: null,
      error: errorMsg,
    }
  }

  // Case 1: Advance Invoice Configuration
  if (opType === 'advance-invoice-config') {
    const advPayload =
      rawOp.payload && typeof rawOp.payload === 'object' && !Array.isArray(rawOp.payload)
        ? (rawOp.payload as Record<string, unknown>)
        : {}
    const validation = validateBoluAdvanceConfigInput({ ...advPayload, documentFamily: 'invoice' })
    if (validation.valid && validation.data) {
      let snapshot = null as Awaited<ReturnType<typeof readBoluInvoiceAdvanceConfig>> | null
      if (input.tenantClient) {
        try {
          snapshot = await readBoluInvoiceAdvanceConfig(
            input.tenantClient,
            validation.data.targetDocumentId,
            input.canRead ?? (() => true),
          )
        } catch (advErr) {
          console.warn('[bolu-proposal-engine] Advance Invoice snapshot lookup failed:', advErr)
          snapshot = null
        }
      }
      if (snapshot) {
        const FIVE = ['suffix', 'mode', 'value', 'primary_label', 'secondary_label'] as const
        const oldValues: Partial<Record<(typeof FIVE)[number], string | number | null>> = {}
        for (const key of FIVE) oldValues[key] = snapshot.current[key] ?? null
        parsedProposal = buildBoluAdvanceConfigProposal({
          targetDocumentId: snapshot.id,
          targetDocumentNumber: snapshot.number,
          intent: validation.data.intent,
          newValues: validation.data.newValues,
          oldValues,
          current: snapshot.current,
          parent: {
            invoice_number: snapshot.number,
            issue_date: snapshot.issue_date,
            due_date: snapshot.due_date,
            total: snapshot.total,
          },
        })
      } else if (input.tenantClient) {
        finalText = `${finalText}\n\nI could not locate that parent invoice in your business records. I did not prepare an Advance Invoice proposal.`
      }
    } else {
      finalText = `${finalText}\n\nI could not prepare the Advance Invoice proposal:\n- ${validation.errors.join('\n- ')}`
    }
    return {
      hasOperation: true,
      proposal: parsedProposal ? ensureProposalIntegrity(parsedProposal) : null,
      finalText,
      mergedFromMessageId: null,
    }
  }

  // Case 2: Create Document
  if (opType === 'create-document' && documentFamily) {
    const validation = validateInvoiceCreateInput(rawOp.payload)
    if (validation.valid && validation.data) {
      // Gate 1 sees the supplied wording. Any improvement is offered as a
      // recommendation and applied only after the user accepts that exact
      // wording and approves the proposal.
      const suppliedPayload = validation.data
      const { client, resolution } = await resolveProposalClient({
        tenantClient: input.tenantClient,
        clientName: suppliedPayload.client_name,
        clientId: suppliedPayload.client_id,
      })
      const basePayload = client
        ? { ...suppliedPayload, client_id: client.id, client_name: client.name }
        : suppliedPayload
      const resolvedPayload = {
        ...basePayload,
        issue_date: normalizeIssueDate(basePayload.issue_date, input.userText),
      }

      const previous = input.previousProposal
      const taskClassification = classifyCreateTask({
        previous,
        nextClientName: resolvedPayload.client_name,
        userText: input.userText ?? '',
      })
      const correctsExistingDraft =
        taskClassification.intent === 'merge' &&
        previous?.operationType === 'create-document' &&
        previous.documentFamily === documentFamily

      const proposal = correctsExistingDraft
        ? mergeDocumentCreateProposal(previous, resolvedPayload, resolution)
        : buildDocumentCreateProposal(
            documentFamily,
            resolvedPayload,
            documentFamily === 'quotation' ? 'QTN-DRAFT' : 'INV-DRAFT',
            resolution,
          )

      if (taskClassification.intent === 'ambiguous' && taskClassification.question) {
        proposal.clarification = {
          id: 'task-ownership',
          reason: 'More than one open task could match this request.',
          questions: [{ id: 'task', prompt: taskClassification.question, options: [] }],
        }
        proposal.clarificationAnswers = undefined
        proposal.taskOwnershipAmbiguous = true
      }

      if (correctsExistingDraft) mergedFromMessageId = input.previousProposalMessageId ?? null

      // The builder attaches wording recommendations as `pending`. A
      // regenerated proposal therefore starts from supplied wording again: no
      // decision is assumed from an earlier turn.
      if (modelSuggestions.length > 0) {
        proposal.modelSuggestions = modelSuggestions
      }
      if (followUpChips.length > 0) {
        proposal.followUpChips = followUpChips
      }

      const clarification = clarificationForClientResolution(resolution)
      if (clarification) {
        proposal.clarificationAnswers = undefined
        proposal.clarification = clarification
        if (resolution.status === 'ambiguous') {
          const matchesList = resolution.matches.map((m) => `• ${m.name}`).join('\n')
          finalText = `${finalText}\n\nI found multiple clients matching "${validation.data.client_name}":\n${matchesList}\n\nPlease choose the client below.`
        } else if (resolution.status === 'not_found') {
          finalText = `${finalText}\n\nI couldn't find an existing client named "${validation.data.client_name}" in your business records. Search your client directory below or enter the exact name.`
        } else if (resolution.status === 'search_error') {
          finalText = `${finalText}\n\nI could not search your client directory just now, so no client is attached yet. The draft is kept. Try the client search again in a moment.`
        }
      }

      if (input.userText) {
        const previousCommercial =
          previous && previous.operationType === 'create-document'
            ? previous.commercialState
            : undefined
        // Earlier user messages of this task contribute to the same state, so
        // an amount supplied two messages ago is still the user's wording.
        const priorTexts = (input.priorUserTexts ?? [])
          .map((text) => String(text ?? '').trim())
          .filter(Boolean)
          // The current turn is interpreted on its own below; a caller that
          // passes the full thread must not have it replayed twice.
          .filter((text) => text !== String(input.userText ?? '').trim())
        let commercialState = previousCommercial ?? undefined
        // Earlier user messages of this task are the user's own wording, so an
        // amount given a message or two ago is still "supplied". Only replay
        // when there is no open draft whose commercial state already folded
        // those messages in; replaying over that state would duplicate lines.
        // Each replayed message gets its own position-based turn id.
        if (!previousCommercial) {
          for (let index = 0; index < priorTexts.length; index++) {
            commercialState = interpretBoluCommercialTurn({
              state: commercialState ?? null,
              text: priorTexts[index],
              turnId: `prior-${index + 1}`,
            }).state
          }
        }
        let commercial = interpretBoluCommercialTurn({
          state: commercialState ?? null,
          text: input.userText,
          turnId: `current-${priorTexts.length + 1}`,
        }).state
        const suppliedAmounts = commercial.suppliedAmounts.map((entry) => ({
          amount: entry.amount,
          provenance: entry.provenance,
        }))

        const allIn = [...commercial.suppliedAmounts]
          .reverse()
          .find((entry) => entry.interpretedRole === 'all-inclusive-total')
        if (allIn) {
          const preTax =
            proposal.computedTotals.subtotal +
            proposal.computedTotals.extraChargesTotal -
            proposal.computedTotals.discount
          commercial = reconcileBoluSuppliedTotal({
            state: commercial,
            calculatedTotal: proposal.computedTotals.total,
            preTaxTotal: preTax,
            vatApplicable: proposal.computedTotals.vat > 0,
            discountApplicable: proposal.computedTotals.discount > 0,
          }).state
        }

        if (input.enforceCommercialState && commercial.discountTiming === null && commercial.billableLines.some((line) => line.home === 'discount')) {
          const before = computeAuthoritativeTotals(proposal.payload.items, {
            globalVatPercent: proposal.payload.global_vat_percent ?? 0,
            discountType: proposal.payload.discount_type ?? 'fixed',
            discountTiming: 'before_tax',
            discountValue: proposal.payload.discount ?? 0,
          })
          const after = computeAuthoritativeTotals(proposal.payload.items, {
            globalVatPercent: proposal.payload.global_vat_percent ?? 0,
            discountType: proposal.payload.discount_type ?? 'fixed',
            discountTiming: 'after_tax',
            discountValue: proposal.payload.discount ?? 0,
          })
          commercial = reconcileBoluDiscountTiming({
            state: commercial,
            beforeTaxTotal: before.totalPayable,
            afterTaxTotal: after.totalPayable,
            preDiscountPayable: proposal.computedTotals.total + proposal.computedTotals.discount,
          }).state
        }

        // Billable content comes only from the commercial state. A model value
        // the state does not hold blocks the proposal instead of being dropped.
        // The legacy in-memory runtime does not opt in (Stage 5 owns it).
        if (commercial.billableLines.length > 0 || input.enforceCommercialState) {
          const derivation = deriveCommercialDocumentPayload({
            modelPayload: proposal.payload,
            commercialState: commercial,
            enforceTaxOwnership: input.enforceCommercialState === true,
            // Amounts the user actually wrote in this task (earlier messages
            // included) are accepted with provenance "supplied".
            suppliedAmounts,
          })
          if (derivation.ok) {
            proposal.payload = derivation.payload
            const totals = computeAuthoritativeTotals(derivation.payload.items, {
              globalVatPercent: derivation.payload.global_vat_percent ?? 7.5,
              discountType: derivation.payload.discount_type ?? 'percent',
              discountTiming: derivation.payload.discount_timing ?? 'before_tax',
              discountValue: derivation.payload.discount ?? 0,
              whtType: derivation.payload.wht_type ?? 'percent',
              whtValue: derivation.payload.wht ?? 0,
              extraCharges: derivation.payload.extra_charges ?? [],
              fixedCharges: {
                workmanship: derivation.payload.workmanship,
                transportation: derivation.payload.transportation,
                shipping: derivation.payload.shipping,
              },
            })
            proposal.computedTotals = {
              subtotal: totals.subtotal,
              vat: totals.vat,
              total: totals.totalPayable,
              wht: totals.wht,
              discount: totals.discount,
              extraChargesTotal: totals.extraChargesTotal,
              items: totals.items,
            }
          } else if (commercial.unpricedCandidates?.length > 0 && commercial.clarification) {
            commercial = {
              ...commercial,
              readyForProposal: false,
            }
          } else {
            const question = {
              id: 'commercial-discrepancy',
              field: 'commercialDiscrepancy',
              // One short sentence naming the single amount in question; the
              // remaining errors stay in the state for diagnostics only.
              question: formatBoluCommercialMismatch('errors' in derivation ? derivation.errors : []),
              material: true,
              resolved: false,
            }
            commercial = {
              ...commercial,
              questions: [...commercial.questions, question],
              clarification: question,
              readyForProposal: false,
            }
          }
        }

        proposal.commercialState = commercial

        if (!commercial.readyForProposal) {
          const hasDiscrepancy = commercial.questions.some(
            (question) => question.field === 'commercialDiscrepancy' && !question.resolved,
          )
          const hasMissingPriceItems = proposal.payload.items.some(
            (item) => item.pricingStatus === 'missing_price',
          )
          // Unpriced RFQs with zero priced lines stay empty until unit prices arrive;
          // when priced lines exist alongside missing_price items, preserve all extracted
          // items so Gate 1 / Preview never silently collapse to 0 items.
          const isUnpricedRfqOnly =
            commercial.billableLines.length === 0 && (commercial.unpricedCandidates?.length ?? 0) > 0
          if (isUnpricedRfqOnly || (hasDiscrepancy && !hasMissingPriceItems)) {
            proposal.payload = { ...proposal.payload, items: [] }
            const zero = computeAuthoritativeTotals([])
            proposal.computedTotals = {
              subtotal: zero.subtotal,
              vat: zero.vat,
              total: zero.totalPayable,
              wht: zero.wht,
              discount: zero.discount,
              extraChargesTotal: zero.extraChargesTotal,
              items: zero.items,
            }
          }
          if (commercial.clarification) {
            proposal.clarificationAnswers = undefined
            proposal.clarification = {
              id: commercial.clarification.id,
              reason: 'One detail is needed before I can prepare this document.',
              questions: [
                {
                  id: commercial.clarification.field,
                  prompt: commercial.clarification.question,
                  options: [],
                },
              ],
            }
          }
        }
      }

      parsedProposal = proposal
      if (
        parsedProposal.payload.items.some((item) => item.pricingStatus === 'missing_price') ||
        (parsedProposal.commercialState?.readyForProposal === false && parsedProposal.payload.items.length === 0)
      ) {
        const deterministic = formatDeterministicDraftSummary(parsedProposal)
        finalText = resolution.status === 'resolved' ? deterministic : `${deterministic}\n\n${finalText}`.trim()
      }
    } else {
      finalText = `${finalText}\n\nI attempted to prepare the ${documentFamily} creation proposal, but required details were invalid or missing:\n- ${validation.errors.join('\n- ')}`
    }
    return {
      hasOperation: true,
      proposal: parsedProposal ? ensureProposalIntegrity(parsedProposal) : null,
      finalText,
      mergedFromMessageId,
      ...(followUpChips.length > 0 ? { followUpChips } : {}),
    }
  }

  // Case 3: Modify Document
  if (opType === 'modify-document' && documentFamily) {
    const validation = validateInvoiceModifyInput(rawOp.payload, { documentFamily })
    if (validation.valid && validation.data) {
      let targetNum = documentFamily === 'quotation' ? 'QTN-TARGET' : 'INV-TARGET'
      let snapshot: Awaited<ReturnType<typeof readBoluModifySnapshot>> | null = null
      if (input.tenantClient) {
        try {
          snapshot = await readBoluModifySnapshot(
            input.tenantClient,
            documentFamily,
            validation.data.documentId,
            input.canRead ?? (() => true),
          )
        } catch (snapshotErr) {
          console.warn('[bolu-proposal-engine] Modification snapshot lookup failed:', snapshotErr)
          snapshot = null
        }
        if (!snapshot) {
          // Fail-closed: without persisted baseline the proposal cannot stale-gate the write
          finalText = `${finalText}\n\nI could not load the current ${documentFamily} with its saved items, so I did not prepare a change proposal. Reopen the document or try again.`
          return {
            hasOperation: true,
            proposal: null,
            finalText,
            mergedFromMessageId: null,
          }
        }
      }
      if (!input.tenantClient || snapshot) {
        let resolvedSignatory: { id: string; name: string; role: string } | null | undefined
        let resolvedBankAccount: { id: string; label: string } | null | undefined
        const presentationPatch = validation.data.presentationChange
        if (input.tenantClient && presentationPatch?.signatory) {
          const resolution = await resolveSignatoryForPresentation(input.tenantClient, presentationPatch.signatory)
          if (resolution.kind === 'resolved') {
            resolvedSignatory = { id: resolution.id, name: resolution.name, role: resolution.role }
          } else if (resolution.kind === 'ambiguous') {
            finalText = `${finalText}\n\nI found several signatories matching "${resolution.query}":\n${resolution.matches.map((m) => `• ${m.name}${m.role ? `, ${m.role}` : ''}`).join('\n')}\nTell me which one you mean.`
          } else if (resolution.kind === 'not_found') {
            finalText = `${finalText}\n\nI could not find a signatory named "${resolution.query}" in this business. Choose an existing signatory and try again.`
          } else {
            finalText = `${finalText}\n\nI could not check the signatory list just now, so I did not prepare the change. Please try again shortly.`
          }
        }
        if (input.tenantClient && presentationPatch?.pdfOutput?.bankAccountId) {
          const resolution = await resolveBankAccountForPresentation(input.tenantClient, presentationPatch.pdfOutput.bankAccountId)
          if (resolution.kind === 'resolved') {
            resolvedBankAccount = { id: resolution.id, label: resolution.label }
          } else if (resolution.kind === 'not_found') {
            finalText = `${finalText}\n\nI could not find that bank account in this business. Choose an existing account and try again.`
          } else {
            finalText = `${finalText}\n\nI could not check the bank accounts just now, so I did not prepare the change. Please try again shortly.`
          }
        }
        const signatoryFailed = Boolean(presentationPatch?.signatory) && resolvedSignatory === undefined
        const bankFailed = Boolean(presentationPatch?.pdfOutput?.bankAccountId) && resolvedBankAccount === undefined
        if (signatoryFailed || bankFailed) {
          parsedProposal = null
        } else {
          if (snapshot) targetNum = snapshot.documentNumber
          parsedProposal = buildInvoiceModifyProposal({
            targetDocumentId: validation.data.documentId,
            targetDocumentNumber: targetNum,
            documentFamily,
            field: validation.data.field,
            oldValue: validation.data.oldValue,
            newValue: validation.data.newValue,
            itemsChange: validation.data.items && validation.data.oldItems
              ? { oldItems: validation.data.oldItems, newItems: validation.data.items }
              : undefined,
            extraChargesChange: validation.data.extraChargesChange,
            calculationInputsChange: validation.data.calculationInputsChange,
            customFieldsChange: validation.data.customFieldsChange,
            groupsChange: validation.data.groupsChange,
            presentationChange: validation.data.presentationChange,
            attachmentsChange: validation.data.attachmentsChange,
            lifecycleChange: validation.data.lifecycleChange,
            resolvedSignatory,
            resolvedBankAccount,
            current: snapshot
              ? { document: snapshot.document, items: snapshot.items }
              : undefined,
          })

          const fieldErrors = parsedProposal.customFieldsChange?.errors ?? []
          const groupErrors = parsedProposal.groupsApplication?.errors ?? []
          const attachmentErrors = parsedProposal.attachmentsChange?.errors ?? []
          if (fieldErrors.length > 0 || groupErrors.length > 0 || attachmentErrors.length > 0) {
            finalText = `${finalText}\n\nI could not prepare that change after checking the saved ${documentFamily}:\n- ${[...fieldErrors, ...groupErrors, ...attachmentErrors].join('\n- ')}\n\nPlease check the details and try again.`
            parsedProposal = null
          }
        }
      }
    } else {
      finalText = `${finalText}\n\nI could not prepare that document change:\n- ${validation.errors.join('\n- ')}`
    }
    return {
      hasOperation: true,
      proposal: parsedProposal ? ensureProposalIntegrity(parsedProposal) : null,
      finalText,
      mergedFromMessageId: null,
      ...(followUpChips.length > 0 ? { followUpChips } : {}),
    }
  }

  return {
    hasOperation: true,
    proposal: null,
    finalText,
    mergedFromMessageId: null,
    ...(followUpChips.length > 0 ? { followUpChips } : {}),
  }
}
