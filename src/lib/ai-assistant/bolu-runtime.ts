import { type BoluPageContext, type BoluRecordReference } from './bolu-context'
import { extractBoluSearchTerm, getAvailableBoluCapabilities, matchBoluIntent } from './bolu-capabilities'
import {
  readBoluContextFacts,
  readBoluInvoice,
  readBoluQuotation,
  resolveOperationFacts,
  searchBoluInvoices,
  searchBoluQuotations,
  type BoluReadAuthorization,
  type BoluWriteAuthorization,
} from './bolu-data'
import { sendBoluProviderRequest } from './bolu-transport'
import type { TenantClient } from '@/lib/tenantClient'
import {
  isProposalStale,
  summarizeProposalDraftItems,
} from './bolu-operations'
import {
  interpretBoluProposal,
} from './bolu-proposal-engine'
import { boluApprovalQuestionIn, isBoluProposalConsent } from './bolu-commercial-state'
// Architecture note: buildBoluAdvanceConfigProposal and proposal interpretation
// are unified in bolu-proposal-engine for both bolu-runtime and bolu-generation.
import {
  persistInvoiceCreation,
  persistInvoiceModification,
  persistQuotationModification,
  persistAdvanceInvoiceConfig,
  type BoluOperationExecutionResult,
} from './bolu-document-service'
import {
  buildProviderMessages,
  factsAsPrompt,
  formatFactAnswer,
} from './bolu-formatting'
import {
  boluConversationReducer,
  createBoluConversationState,
  nextRequestId,
  type BoluMessage,
  type BoluRuntimeAction,
  type BoluRuntimeState,
  type BoluRuntimeStatus,
} from './bolu-reducer'

export type {
  BoluMessage,
  BoluRuntimeAction,
  BoluRuntimeState,
  BoluRuntimeStatus,
}
export {
  boluConversationReducer,
  createBoluConversationState,
}

export type BoluRuntimeDependencies = {
  tenantClient: TenantClient
  entityId?: string | null
  canRead: BoluReadAuthorization
  canWrite: BoluWriteAuthorization
  providerAvailable: boolean
  providerSend?: typeof sendBoluProviderRequest
}

export function createBoluRuntime(dependencies: BoluRuntimeDependencies) {
  let state: BoluRuntimeState | null = null
  let abortController: AbortController | null = null
  const listeners = new Set<(next: BoluRuntimeState) => void>()

  const notify = () => {
    if (state) listeners.forEach((listener) => listener(state as BoluRuntimeState))
  }
  const dispatch = (action: BoluRuntimeAction) => {
    if (!state) return
    state = boluConversationReducer(state, action)
    notify()
  }
  const approvePendingProposal = (opId?: string) => {
    if (!state?.activeProposal) return
    if (opId && state.activeProposal.opId !== opId) return
    if (isProposalStale(state.activeProposal)) {
      dispatch({ type: 'ERROR', requestId: state.activeRequestId ?? 0, message: 'This proposal has expired. Please propose again.' })
      return
    }
    if (!summarizeProposalDraftItems(state.activeProposal).isGate1Ready) {
      dispatch({
        type: 'ERROR',
        requestId: state.activeRequestId ?? 0,
        message: 'Complete missing item prices or pending questions before approving.',
      })
      return
    }
    dispatch({ type: 'GATE1_APPROVE', opId })
  }

  return {
    getState: () => state,
    subscribe(listener: (next: BoluRuntimeState) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    open(context: BoluPageContext) {
      if (!state) {
        state = createBoluConversationState(context)
        notify()
      } else {
        dispatch({ type: 'REOPEN', context })
      }
    },
    applyContext() {
      dispatch({ type: 'APPLY_CONTEXT' })
    },
    async submit(text: string) {
      const clean = text.trim()
      if (!state || !clean) return
      // Gate 1 and Gate 2 are tap-only: typed "yes" / "go ahead" never auto-approves.
      // When a proposal is awaiting Gate 1 or Gate 2, remind the user to tap the card button.
      const pending = state.activeProposal
      if (
        pending &&
        (pending.status === 'pending_approval' || pending.status === 'approved_pending_save') &&
        isBoluProposalConsent(clean)
      ) {
        dispatch({ type: 'TAP_CONSENT_REMINDER', userText: clean })
        return
      }
      if (state.status !== 'idle') return
      const requestId = nextRequestId()
      dispatch({ type: 'SUBMIT', text: clean, requestId })

      let verifiedFacts: Awaited<ReturnType<typeof readBoluContextFacts>> | null = null
      let factAnswer = ''

      try {
        const capability = matchBoluIntent(clean, state.context)

        // Write/mutation intents still hydrate relevant business records.
        if (!capability) {
          verifiedFacts = await resolveOperationFacts({
            text: clean,
            tenantClient: dependencies.tenantClient,
            pageContext: state.context,
            canRead: dependencies.canRead,
          })
        }

        // Read intent lookup
        if (capability) {
          const current = state
          const intentContext: BoluPageContext = {
            ...current.context,
            filters: { ...current.context.filters, query: extractBoluSearchTerm(clean) },
          }
          const isDiscovery = capability === 'search-invoices' || capability === 'search-quotations'
          if (isDiscovery && intentContext.filters.query.length >= 2) {
            const search = capability === 'search-quotations' ? searchBoluQuotations : searchBoluInvoices
            const matches = await search(
              dependencies.tenantClient,
              intentContext.filters.query,
              dependencies.canRead,
            )
            if (matches.records.length === 1) {
              const only = matches.records[0]
              if (only.kind === 'invoice') {
                const invoice = await readBoluInvoice(dependencies.tenantClient, only.id, dependencies.canRead)
                const facts = invoice
                  ? { kind: 'records' as const, records: [invoice], hasMore: false }
                  : { kind: 'records' as const, records: [], hasMore: false }
                dispatch({ type: 'RESULT', requestId, content: formatFactAnswer(facts, clean), records: facts })
                return
              }
              dispatch({
                type: 'RESULT',
                requestId,
                content: formatFactAnswer(
                  { kind: 'records', records: matches.records, hasMore: matches.hasMore },
                  clean,
                ),
                records: { kind: 'records', records: matches.records, hasMore: matches.hasMore },
              })
              return
            }
            dispatch({
              type: 'RESULT',
              requestId,
              content: matches.records.length
                ? 'I found several matching records. Choose one below to continue with that record.'
                : 'I could not find a matching record. Try a document number or customer name.',
              records: { kind: 'records', records: matches.records, hasMore: matches.hasMore },
            })
            return
          }

          const facts = await readBoluContextFacts(
            dependencies.tenantClient,
            capability,
            intentContext,
            dependencies.canRead,
          )
          verifiedFacts = facts
          factAnswer = formatFactAnswer(facts, clean)

          if (!dependencies.providerAvailable || !dependencies.providerSend) {
            dispatch({ type: 'RESULT', requestId, content: factAnswer, records: facts })
            return
          }
        }

        // Provider invocation
        if (!dependencies.providerAvailable || !dependencies.providerSend) {
          dispatch({
            type: 'RESULT',
            requestId,
            content: 'Bolu is available in offline mode. I can retrieve business records and verify invoices, but automated proposals require a provider.',
          })
          return
        }

        const current = state
        abortController = new AbortController()
        const providerMessages = buildProviderMessages(current.messages)

        dispatch({ type: 'STATUS', status: 'sending' })

        // One authoritative instruction source: the server prompt supplies all
        // instructions. The client sends verified facts only, so a second, stale
        // instruction block cannot drift from the server contract.
        const factsPrompt = verifiedFacts ? factsAsPrompt(verifiedFacts) : ''

        const response = await dependencies.providerSend({
          messages: providerMessages,
          contextFacts: factsPrompt,
          signal: abortController.signal,
          onDelta: (delta) => dispatch({ type: 'DELTA', requestId, delta }),
        })

        // Inspect response for structured operation
        // Earlier user messages of this task still count as the user's own
        // wording, so an amount given a few messages ago is not flagged. The
        // current message is already dispatched and is the turn being
        // interpreted now; it is not repeated in the prior list.
        const priorUserTexts = state.messages
          .filter((message) => message.role === 'user')
          .map((message) => message.content)
          .filter((content) => content.trim().length > 0)
          .slice(0, -1)
        const interpretation = await interpretBoluProposal({
          rawText: response.text,
          tenantClient: dependencies.tenantClient,
          canRead: dependencies.canRead,
          previousProposal: state.activeProposal,
          userText: clean,
          priorUserTexts,
        })

        if (interpretation.hasOperation) {
          dispatch({
            type: 'RESULT',
            requestId,
            content: interpretation.finalText,
            proposal: interpretation.proposal ?? undefined,
          })
          return
        }

        // Standard text response. A reply that only asks for permission to
        // create the document is never shown: creating when asked is the
        // instruction, and approval belongs to the Gate 1 card.
        const approvalQuestion = boluApprovalQuestionIn(response.text)
        const plainText = approvalQuestion
          ? response.text
              .split(/(?<=[?.!])\s+|\n+/)
              .map((sentence) => sentence.trim())
              .filter((sentence) => sentence && sentence !== approvalQuestion)
              .join(' ') ||
            'I have prepared nothing yet. Tell me the customer and the items, and I will prepare the draft for your approval.'
          : response.text
        dispatch({ type: 'RESULT', requestId, content: plainText, records: verifiedFacts ?? undefined })
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          dispatch({ type: 'RESULT', requestId, content: 'I stopped that request.' })
          return
        }
        if (verifiedFacts) {
          dispatch({
            type: 'RESULT',
            requestId,
            content: `${factAnswer}\n\nThe AI service is unavailable, so this is the verified record information only.`,
            records: verifiedFacts,
          })
          return
        }
        dispatch({
          type: 'ERROR',
          requestId,
          message: error instanceof Error ? error.message : 'Bolu could not answer this request.',
        })
      }
    },
    async suggest(suggestionId: string) {
      if (!state || state.status !== 'idle') return
      const suggestions = getAvailableBoluCapabilities(state.context)
      if (!suggestions.length) return
      await this.submit(suggestionId)
    },
    async searchRecords(term: string, kind: 'invoice' | 'quotation' = 'invoice') {
      if (!state) return
      dispatch({ type: 'STATUS', status: 'searching' })
      try {
        const result = kind === 'invoice'
          ? await searchBoluInvoices(dependencies.tenantClient, term, dependencies.canRead)
          : await searchBoluQuotations(dependencies.tenantClient, term, dependencies.canRead)
        dispatch({ type: 'PICKER_RESULTS', records: result.records, hasMore: result.hasMore })
      } catch (error) {
        if (state) {
          state = {
            ...state,
            status: 'idle',
            error: error instanceof Error ? error.message : 'Record search failed.',
          }
          notify()
        }
      }
    },
    async selectRecord(reference: BoluRecordReference) {
      if (!state) return
      const nextContext = {
        ...state.context,
        record: reference,
      }
      state = { ...state, context: nextContext, pendingContext: null }
      notify()
      await this.submit(reference.kind === 'invoice' ? 'Explain this invoice' : 'Show this quotation status')
    },
    approveProposal(opId?: string) {
      approvePendingProposal(opId)
    },
    rejectProposal(opId?: string) {
      if (!state?.activeProposal) return
      if (opId && state.activeProposal.opId !== opId) return
      dispatch({ type: 'GATE1_REJECT', opId })
    },
    async confirmSave(opId?: string) {
      if (!state?.activeProposal) return
      if (opId && state.activeProposal.opId !== opId) return
      if (state.activeProposal.status !== 'approved_pending_save') return

      const proposal = state.activeProposal
      dispatch({ type: 'GATE2_START_SAVE', opId })
      if (!state || state.status !== 'saving' || !state.activeProposal) return
      const confirmedProposal = state.activeProposal

      let execResult: BoluOperationExecutionResult
      if (confirmedProposal.operationType === 'create-document') {
        execResult = await persistInvoiceCreation(
          dependencies.tenantClient,
          confirmedProposal,
          dependencies.canWrite,
          dependencies.canRead,
          dependencies.entityId,
        )
      } else if (confirmedProposal.operationType === 'advance-invoice-config') {
        execResult = await persistAdvanceInvoiceConfig(
          dependencies.tenantClient,
          confirmedProposal,
          dependencies.canWrite,
          dependencies.canRead,
        )
      } else if (confirmedProposal.documentFamily === 'quotation') {
        execResult = await persistQuotationModification(
          dependencies.tenantClient,
          confirmedProposal,
          dependencies.canWrite,
          dependencies.canRead,
          dependencies.entityId,
        )
      } else {
        execResult = await persistInvoiceModification(
          dependencies.tenantClient,
          confirmedProposal,
          dependencies.canWrite,
          dependencies.canRead,
          dependencies.entityId,
        )
      }

      if (execResult.success) {
        dispatch({ type: 'GATE2_SAVE_SUCCESS', result: execResult, operationType: confirmedProposal.operationType })
      } else {
        dispatch({ type: 'GATE2_SAVE_FAILURE', error: execResult.error || 'Failed to save document' })
      }
    },
    cancelSave() {
      dispatch({ type: 'GATE2_CANCEL_SAVE' })
    },
    stop() {
      abortController?.abort()
      abortController = null
      dispatch({ type: 'STOP' })
    },
  }
}

