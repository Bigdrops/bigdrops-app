/**
 * bolu-commercial-state.ts - commercial role and suggestion state for Bolu.
 *
 * Every statement that carries an amount is kept in exactly one role:
 * service scope, billable line, supplied amount, or calculated amount.
 * Supplied amounts are assertions, never additional billing inputs.
 *
 * The model may annotate the meaning of an amount, but this module owns
 * preservation: original amount, provenance, source turn, interpreted role
 * and validation status. Calculated values are never produced here.
 */

import { parseCommercialAmount } from './bolu-commercial-language'

export const BOLU_STANDARD_VAT_RATE = 7.5
/** PENDING CONFIRMATION: ₦1,000 or 1% of pre-discount payable, whichever is greater. */
export const DISCOUNT_TIMING_MATERIALITY_NAIRA_FLOOR = 1000
export const DISCOUNT_TIMING_MATERIALITY_RATE = 0.01

export type BoluAmountRole =
  | 'unresolved'
  | 'all-inclusive-total'
  | 'component'
  | 'unit-price'
  | 'line-price'
  | 'other'

export type BoluAmountProvenance = 'supplied' | 'clarified'
export type BoluAmountValidation = 'unvalidated' | 'consistent-with-calculation' | 'conflicts-with-calculation'
export type BoluAmountBasis = 'unknown' | 'vat-inclusive' | 'vat-exclusive' | 'discount-applied'
export type BoluBillableHome = 'item' | 'extra-charge' | 'fixed-charge' | 'discount'
export type BoluDiscountTiming = 'before_tax' | 'after_tax'

export interface BoluTaxInput {
  id: string
  taxType: 'vat' | 'wht'
  /** Percent for VAT and percentage WHT; naira amount for fixed WHT. */
  rate: number | null
  rateType: 'percent' | 'fixed'
  applicability: 'applies' | 'does-not-apply' | 'unknown'
  provenance: 'supplied' | 'clarified' | null
  sourceTurn: string | null
  clarificationOutstanding: boolean
}

export interface BoluSuppliedAmount {
  id: string
  amount: number
  provenance: BoluAmountProvenance
  sourceTurn: string
  sourceText: string
  interpretedRole: BoluAmountRole
  validation: BoluAmountValidation
  /** Clarified VAT/discount basis for this amount, never guessed from proximity. */
  basis: BoluAmountBasis | null
  basisProvenance: BoluAmountProvenance | null
  basisSourceTurn: string | null
}

export interface BoluBillableLine {
  id: string
  description: string
  quantity: number
  unitPrice: number
  source: 'user' | 'suggestion'
  suggestionId: string | null
  /** Exactly one billable home for this amount. */
  home: BoluBillableHome
  /** Amount for non-item homes; items use quantity x unitPrice. */
  amount: number | null
  chargeLabel: string | null
  vatApplicable: boolean
  fixedChargeKind: 'workmanship' | 'transportation' | 'shipping' | null
  discountType: 'fixed' | 'percent' | null
  discountTiming: 'before_tax' | 'after_tax' | null
}

export interface BoluCommercialSuggestion {
  id: string
  kind: 'line' | 'scope'
  description: string
  amount: number | null
  status: 'offered' | 'accepted' | 'dismissed'
  promotedByTurn: string | null
}

export interface BoluCommercialQuestion {
  id: string
  field: string
  question: string
  material: boolean
  resolved: boolean
}

export interface BoluCommercialState {
  serviceScope: {
    serviceDescription: string | null
    includedActivities: string[]
    excludedActivities: string[]
  }
  suppliedAmounts: BoluSuppliedAmount[]
  billableLines: BoluBillableLine[]
  suggestions: BoluCommercialSuggestion[]
  questions: BoluCommercialQuestion[]
  clarification: BoluCommercialQuestion | null
  readyForProposal: boolean
  /** Activities seen in the conversation but not yet confirmed as included. */
  mentionedActivities: string[]
  /** Last turn that changed the commercial state. */
  lastTurnId: string | null
  /** Explicit VAT/WHT ownership and provenance. */
  taxInputs: BoluTaxInput[]
  /** Established discount timing, or null when it still needs a decision. */
  discountTiming: BoluDiscountTiming | null
  discountTimingProvenance: 'supplied' | 'clarified' | null
  discountTimingSourceTurn: string | null
}

export interface BoluCommercialTurnResult {
  state: BoluCommercialState
  response: string | null
  acted: boolean
}

export function createBoluCommercialState(): BoluCommercialState {
  return {
    serviceScope: {
      serviceDescription: null,
      includedActivities: [],
      excludedActivities: [],
    },
    suppliedAmounts: [],
    billableLines: [],
    suggestions: [],
    questions: [],
    clarification: null,
    readyForProposal: true,
    mentionedActivities: [],
    lastTurnId: null,
    taxInputs: [],
    discountTiming: null,
    discountTimingProvenance: null,
    discountTimingSourceTurn: null,
  }
}

function cloneState(state: BoluCommercialState): BoluCommercialState {
  return {
    ...state,
    serviceScope: {
      ...state.serviceScope,
      includedActivities: [...state.serviceScope.includedActivities],
      excludedActivities: [...state.serviceScope.excludedActivities],
    },
    suppliedAmounts: state.suppliedAmounts.map((entry) => ({ ...entry })),
    billableLines: state.billableLines.map((entry) => ({ ...entry })),
    suggestions: state.suggestions.map((entry) => ({ ...entry })),
    questions: state.questions.map((entry) => ({ ...entry })),
    mentionedActivities: [...state.mentionedActivities],
    taxInputs: state.taxInputs.map((entry) => ({ ...entry })),
  }
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}

function makeLine(
  input: Partial<BoluBillableLine> & Pick<BoluBillableLine, 'id' | 'description' | 'quantity' | 'unitPrice' | 'source'>,
): BoluBillableLine {
  return {
    suggestionId: null,
    home: 'item',
    amount: null,
    chargeLabel: null,
    vatApplicable: false,
    fixedChargeKind: null,
    discountType: null,
    discountTiming: null,
    ...input,
  }
}

function refreshReadiness(state: BoluCommercialState): void {
  state.clarification =
    state.questions.find((question) => !question.resolved && question.material) ?? null
  state.readyForProposal = state.clarification === null
}

function upsertQuestion(state: BoluCommercialState, question: BoluCommercialQuestion): boolean {
  const existing = state.questions.find((entry) => entry.field === question.field)
  if (existing) {
    if (existing.resolved) {
      existing.resolved = false
      existing.question = question.question
      return true
    }
    return false
  }
  state.questions.push(question)
  return true
}

function formatNaira(value: number): string {
  return `₦${value.toLocaleString('en-US')}`
}

const ACTIVITY_PATTERNS: Array<[RegExp, string]> = [
  [/\blabour\b|\blabor\b/i, 'labour'],
  [/\btransportation\b|\btransport\b/i, 'transportation'],
  [/\binstallation\b|\binstall\b/i, 'installation'],
  [/\bconfiguration\b|\bconfig\b/i, 'configuration'],
  [/\bcabling\b/i, 'cabling'],
]

function extractActivities(text: string): string[] {
  return unique(
    ACTIVITY_PATTERNS.filter(([pattern]) => pattern.test(text)).map(([, label]) => label),
  )
}

/**
 * Extracts monetary tokens only. Measurements (`60kVA`, `4mm`), quantities
 * (`20 pieces`) and bare counts (`5 cable trays`) are not amounts.
 */
function extractAmounts(text: string): Array<{ amount: number; raw: string }> {
  const pattern = /(?:₦|N)?\s?(\d[\d,]*(?:\.\d+)?)\s*(k|m)?/gi
  const amounts: Array<{ amount: number; raw: string }> = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    const raw = match[0].trim()
    const numberText = match[1]
    const suffix = (match[2] ?? '').toLowerCase()
    const after = text.slice(match.index + match[0].length)
    if (/^\s*va\b/i.test(after)) continue
    if (!suffix && /^\s*(?:kva|kv|hz|mm|cm|kg|g|ml|l|pcs|pieces|units?|trays?|days?|%)/i.test(after)) continue
    const hasMoneyShape =
      /[₦#]/.test(raw) ||
      suffix === 'k' ||
      suffix === 'm' ||
      /,/.test(numberText) ||
      /\./.test(numberText)
    if (!hasMoneyShape && !/^\s*(?:[.,;!?)]|$)/.test(after)) continue
    const amount = parseCommercialAmount(`${numberText}${suffix}`)
    if (amount !== null) amounts.push({ amount, raw })
  }
  return amounts
}

function extractQuantity(text: string): number {
  const explicit = text.match(
    /\b(\d+)\s+(?:[a-z]+\s+){0,2}(?:pieces?|pcs|units?|trays?|panels?|items?|bags?|boxes?|cartons?|rolls?|packs?|sets?|pairs?|kg|kilograms?|metres?|meters?|litres?|liters?)\b/i,
  )
  if (explicit) return Number(explicit[1])
  return 1
}

function removeRequestPrefix(text: string): string {
  return text
    .replace(/^\s*(?:please\s+)?(?:prepare|create|make|write|draft|issue)\s+(?:an?\s+)?(?:invoice|quotation|quote)\s+for\s+[^.]*\.\s*/i, '')
    .replace(/^\s*(?:invoice|quotation|quote)\s+for\s+/i, '')
    .replace(/^\s*(?:please\s+)?(?:prepare|create|make|write|draft|issue)\s+(?:an?\s+)?(?:invoice|quotation|quote)\s+(?:for\s+)?/i, '')
}

function cleanDescription(text: string): string {
  return text
    .replace(/[₦N]?\s?\d[\d,]*(?:\.\d+)?\s*[kKmM]\b/g, ' ')
    .replace(/[₦#]\s?\d[\d,]*(?:\.\d+)?/g, ' ')
    .replace(/\b(?:at|@)\s+\d[\d,]*(?:\.\d+)?\b/gi, ' ')
    .replace(/[₦#]/g, ' ')
    .replace(/\b(everything|all in|all-in|altogether|together|total|each)\b/gi, ' ')
    .replace(/^\s*\d+\s*(?:pieces?|pcs|units?|trays?|panels?|items?|bags?|boxes?|cartons?|rolls?|packs?|sets?|pairs?)\s+(?:of\s+)?/i, ' ')
    .replace(/\bno\s+po\s+number\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:.-]+|[\s,;:.-]+$/g, '')
}

function extractServiceDescription(text: string): string | null {
  const withoutRequest = removeRequestPrefix(text)
  const segments = withoutRequest
    .split(/[\/\n]|(?<=\.)\s+/)
    .map((segment) => segment.trim())
    .filter(Boolean)

  for (const segment of segments) {
    if (extractAmounts(segment).length > 0) continue
    if (/^(?:that's all|it'?s\b|bro\b|what'?s the difference|no po number)/i.test(segment)) continue
    const cleaned = cleanDescription(segment)
    if (cleaned) return cleaned
  }

  let cleaned = cleanDescription(withoutRequest)
  cleaned = cleaned.replace(/,?\s*(?:labour|labor|transport(?:ation)?)\b.*$/i, ' ').trim()
  return cleaned || null
}

function isServiceLike(text: string): boolean {
  return /\brepair\b|\binstallation\b|\binstall\b|\bservice\b|\bmaintenance\b|\bsupply and installation\b/i.test(text)
}

function isGoodsLike(text: string): boolean {
  if (isServiceLike(text)) return false
  return /\btrays?\b|\bpanels?\b|\bcables?\b|\bsalt\b|\bcharcoal\b|\bcement\b|\bbags?\b|\bitems?\b|\bgoods?\b/i.test(text)
}

function detectStatedBasis(text: string): BoluAmountBasis | null {
  if (/\b(?:after|with|including)\s+(?:the\s+)?discount\b|\bdiscount\s+(?:applied|included)\b/i.test(text)) {
    return 'discount-applied'
  }
  if (/\b(?:inclusive|includes?|including|with)\s+(?:of\s+)?vat\b|\bvat\s+inclusive\b|\binc\.?\s*vat\b/i.test(text)) {
    return 'vat-inclusive'
  }
  if (/\b(?:exclusive|excludes?|excluding|before|plus)\s+(?:of\s+)?vat\b|\bvat\s+exclusive\b|\bex\.?\s*vat\b/i.test(text)) {
    return 'vat-exclusive'
  }
  return null
}

interface ExplicitCharge {
  home: BoluBillableHome
  label: string
  amount: number
  vatApplicable: boolean
  fixedChargeKind: BoluBillableLine['fixedChargeKind']
  discountType: BoluBillableLine['discountType']
}

function parseAmountToken(raw: string): number | null {
  return parseCommercialAmount(raw.replace(/[₦N]/gi, '').trim())
}

function applyTaxStatement(
  state: BoluCommercialState,
  taxType: 'vat' | 'wht',
  update: { rate?: number | null; rateType?: 'percent' | 'fixed'; applicability?: BoluTaxInput['applicability'] },
  turnId: string,
): boolean {
  const existing = state.taxInputs.find((entry) => entry.taxType === taxType)
  const rawRate = update.rate !== undefined ? update.rate : existing?.rate ?? null
  const nextApplicability = update.applicability ?? existing?.applicability ?? 'unknown'
  // DECISION: VAT applies by default at the code's standard rate when the user
  // says VAT applies without naming a rate. WHT still needs an explicit rate.
  const nextRate =
    taxType === 'vat' && nextApplicability === 'applies' && rawRate === null
      ? BOLU_STANDARD_VAT_RATE
      : rawRate
  const changed =
    !existing ||
    existing.rate !== nextRate ||
    existing.applicability !== nextApplicability

  if (existing) {
    existing.rate = nextRate
    existing.rateType = update.rateType ?? existing.rateType
    existing.applicability = nextApplicability
    existing.provenance = 'clarified'
    existing.sourceTurn = turnId
    existing.clarificationOutstanding = false
  } else {
    state.taxInputs.push({
      id: `tax-${taxType}`,
      taxType,
      rate: nextRate,
      rateType: update.rateType ?? 'percent',
      applicability: nextApplicability,
      provenance: 'supplied',
      sourceTurn: turnId,
      clarificationOutstanding: false,
    })
  }
  state.questions = state.questions.filter((question) => question.field !== `tax:${taxType}`)
  return changed
}

/** Reads only explicit tax statements. It never assumes a statutory rate. */
function applyTaxStatements(state: BoluCommercialState, text: string, turnId: string): boolean {
  let changed = false
  const vatRate =
    text.match(/(\d+(?:\.\d+)?)\s*%\s*(?:vat|value added tax)\b/i) ??
    text.match(/\b(?:vat|value added tax)\b\D{0,12}(\d+(?:\.\d+)?)\s*%/i)
  const noVat = /\b(?:no|without|remove|exclude|excluding|exclusive of)\s+(?:the\s+)?vat\b|\bvat\s+(?:does not apply|not applicable|off)\b/i.test(text)
  const yesVat = /\b(?:including|inclusive of|plus|with|add)\s+(?:the\s+)?vat\b|\bvat\s+(?:applies|is applicable|on)\b/i.test(text)

  if (noVat) {
    changed = applyTaxStatement(state, 'vat', { rate: 0, applicability: 'does-not-apply' }, turnId) || changed
  } else if (vatRate) {
    changed = applyTaxStatement(state, 'vat', { rate: Number(vatRate[1]), applicability: 'applies' }, turnId) || changed
  } else if (yesVat) {
    changed = applyTaxStatement(state, 'vat', { applicability: 'applies' }, turnId) || changed
  }

  const whtRate =
    text.match(/(\d+(?:\.\d+)?)\s*%\s*wht\b/i) ??
    text.match(/\bwht\b\D{0,12}(\d+(?:\.\d+)?)\s*%/i)
  const noWht = /\b(?:no|without|remove)\s+wht\b|\bwht\s+(?:does not apply|not applicable)\b/i.test(text)
  if (noWht) {
    changed = applyTaxStatement(state, 'wht', { rate: 0, applicability: 'does-not-apply' }, turnId) || changed
  } else if (whtRate) {
    changed = applyTaxStatement(state, 'wht', { rate: Number(whtRate[1]), applicability: 'applies', rateType: 'percent' }, turnId) || changed
  }

  return changed
}

function applyDiscountTiming(state: BoluCommercialState, text: string, turnId: string): boolean {
  let timing: BoluDiscountTiming | null = null
  if (/\b(?:before|prior to)\s+(?:vat|tax)\b|\bdiscount\s+(?:is\s+)?(?:applied\s+)?before\b/i.test(text)) {
    timing = 'before_tax'
  } else if (/\bafter\s+(?:vat|tax)\b|\bdiscount\s+(?:is\s+)?(?:applied\s+)?after\b/i.test(text)) {
    timing = 'after_tax'
  }
  if (!timing) return false
  const changed = state.discountTiming !== timing
  state.discountTiming = timing
  state.discountTimingProvenance = 'clarified'
  state.discountTimingSourceTurn = turnId
  state.questions = state.questions.filter((question) => question.field !== 'discountTiming')
  return changed
}

/**
 * Decides whether unknown discount timing needs a question. Both totals must
 * come from Calculations.ts; this function only compares them.
 */
export function reconcileBoluDiscountTiming(input: {
  state: BoluCommercialState
  beforeTaxTotal: number
  afterTaxTotal: number
  /** Payable before the discount, used for the 1% materiality floor. */
  preDiscountPayable?: number
}): BoluCommercialTurnResult {
  const state = cloneState(input.state)
  const hasDiscount = state.billableLines.some((line) => line.home === 'discount')
  if (!hasDiscount) {
    state.questions = state.questions.filter((question) => question.field !== 'discountTiming')
    refreshReadiness(state)
    return { state, response: null, acted: false }
  }
  if (state.discountTiming) {
    state.questions = state.questions.filter((question) => question.field !== 'discountTiming')
    refreshReadiness(state)
    return { state, response: null, acted: true }
  }

  // DECISION (pending user confirmation): material when the payable difference
  // is at least ₦1,000 or 1% of the pre-discount payable, whichever is greater.
  const preDiscountPayable = input.preDiscountPayable ?? Math.max(input.beforeTaxTotal, input.afterTaxTotal)
  const materialThreshold = Math.max(
    DISCOUNT_TIMING_MATERIALITY_NAIRA_FLOOR,
    preDiscountPayable * DISCOUNT_TIMING_MATERIALITY_RATE,
  )
  const material = Math.abs(input.beforeTaxTotal - input.afterTaxTotal) >= materialThreshold
  if (material) {
    upsertQuestion(state, {
      id: 'discount-timing',
      field: 'discountTiming',
      question: `Should the discount be applied before VAT (payable ${formatNaira(input.beforeTaxTotal)}) or after VAT (payable ${formatNaira(input.afterTaxTotal)})?`,
      material: true,
      resolved: false,
    })
  } else {
    // No financial difference: record the existing document convention rather
    // than leaving the calculation to choose silently.
    state.discountTiming = 'before_tax'
  }

  refreshReadiness(state)
  return { state, response: state.clarification?.question ?? null, acted: !material }
}

/**
 * Only explicitly framed charges become billable homes. "Labour and transport
 * 35k" is deliberately not a transportation charge; "transport fee 5k" is.
 */
function extractExplicitCharges(text: string): ExplicitCharge[] {
  const charges: ExplicitCharge[] = []
  const amount = '([₦N]?\\s?\\d[\\d,]*(?:\\.\\d+)?\\s*[kKmM]?)'

  for (const match of text.matchAll(new RegExp(`\\b(workmanship|transport(?:ation)?|shipping)\\s+(?:fee|charge)\\s*(?:of\\s*)?${amount}`, 'gi'))) {
    const value = parseAmountToken(match[2])
    if (value === null) continue
    const kind = match[1].toLowerCase().startsWith('transport')
      ? 'transportation'
      : (match[1].toLowerCase() as 'workmanship' | 'shipping')
    charges.push({
      home: 'fixed-charge',
      label: kind,
      amount: value,
      vatApplicable: false,
      fixedChargeKind: kind,
      discountType: null,
    })
  }

  for (const match of text.matchAll(new RegExp(`\\b(installation|handling|delivery|service|configuration)\\s+(?:fee|charge)\\s*(?:of\\s*)?${amount}`, 'gi'))) {
    const value = parseAmountToken(match[2])
    if (value === null) continue
    charges.push({
      home: 'extra-charge',
      label: `${match[1][0].toUpperCase()}${match[1].slice(1).toLowerCase()}`,
      amount: value,
      vatApplicable: false,
      fixedChargeKind: null,
      discountType: null,
    })
  }

  for (const match of text.matchAll(new RegExp(`\\bplus\\s+(labour|transport(?:ation)?)\\s*${amount}`, 'gi'))) {
    const value = parseAmountToken(match[2])
    if (value === null) continue
    const isTransport = match[1].toLowerCase().startsWith('transport')
    charges.push({
      home: isTransport ? 'fixed-charge' : 'extra-charge',
      label: isTransport ? 'transportation' : 'Labour',
      amount: value,
      vatApplicable: false,
      fixedChargeKind: isTransport ? 'transportation' : null,
      discountType: null,
    })
  }

  const percentDiscount =
    text.match(/\b(\d+(?:\.\d+)?)\s*%\s*(?:discount|off)\b/i) ??
    text.match(/\bdiscount\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*%/i)
  if (percentDiscount) {
    charges.push({
      home: 'discount',
      label: 'Discount',
      amount: Number(percentDiscount[1]),
      vatApplicable: false,
      fixedChargeKind: null,
      discountType: 'percent',
    })
  } else {
    const fixedDiscount = text.match(new RegExp(`\\bdiscount\\s*(?:of\\s*)?${amount}`, 'i'))
    const value = fixedDiscount ? parseAmountToken(fixedDiscount[1]) : null
    if (value !== null) {
      charges.push({
        home: 'discount',
        label: 'Discount',
        amount: value,
        vatApplicable: false,
        fixedChargeKind: null,
        discountType: 'fixed',
      })
    }
  }

  return charges
}

function offerServiceSuggestions(state: BoluCommercialState): void {
  const suggestions: Array<{ id: string; description: string }> = [
    { id: 'suggest-installation', description: 'Installation labour' },
    { id: 'suggest-cabling', description: 'Cabling and materials' },
    { id: 'suggest-configuration', description: 'Configuration and testing' },
  ]
  for (const entry of suggestions) {
    if (state.suggestions.some((suggestion) => suggestion.id === entry.id)) continue
    state.suggestions.push({
      id: entry.id,
      kind: 'line',
      description: entry.description,
      amount: null,
      status: 'offered',
      promotedByTurn: null,
    })
  }
}

export function interpretBoluCommercialTurn(input: {
  state?: BoluCommercialState | null
  text: string
  turnId?: string
  /** The model may propose a meaning; deterministic code records it verbatim. */
  modelRoleHint?: BoluAmountRole | null
}): BoluCommercialTurnResult {
  const state = cloneState(input.state ?? createBoluCommercialState())
  const text = String(input.text ?? '')
  const turnId = input.turnId ?? `turn-${state.suppliedAmounts.length + state.billableLines.length + 1}`
  const amounts = extractAmounts(text)
  const activities = extractActivities(text)
  const quantity = extractQuantity(text)
  const allIn = /\b(everything|all in|all-in|altogether|together)\b/i.test(text)
  const unitSignal = /\b(each|per unit|per piece)\b|@/i.test(text)
  const serviceDescription = extractServiceDescription(text)
  const statedBasis = detectStatedBasis(text)
  let newQuestion = false

  if (statedBasis) {
    const target =
      [...state.suppliedAmounts].reverse().find((entry) => entry.interpretedRole === 'all-inclusive-total') ??
      state.suppliedAmounts[state.suppliedAmounts.length - 1]
    if (target) {
      target.basis = statedBasis
      target.basisProvenance = 'clarified'
      target.basisSourceTurn = turnId
      state.questions = state.questions.filter((question) => question.field !== 'amountBasis')
    }
  }

  if (serviceDescription && !state.serviceScope.serviceDescription) {
    state.serviceScope.serviceDescription = serviceDescription
  }
  state.mentionedActivities = unique([...state.mentionedActivities, ...activities])

  for (const charge of extractExplicitCharges(text)) {
    const id = `charge-${charge.home}-${charge.label}-${charge.amount}`
    if (state.billableLines.some((line) => line.id === id)) continue
    if (charge.home === 'discount') {
      const existingDiscount = state.billableLines.find((line) => line.home === 'discount')
      if (existingDiscount) {
        if (existingDiscount.amount !== charge.amount || existingDiscount.discountType !== charge.discountType) {
          existingDiscount.amount = charge.amount
          existingDiscount.unitPrice = charge.amount
          existingDiscount.discountType = charge.discountType
          state.discountTiming = null
          state.discountTimingProvenance = null
          state.discountTimingSourceTurn = null
          state.questions = state.questions.filter((question) => question.field !== 'discountTiming')
        }
        continue
      }
    }
    state.billableLines.push(makeLine({
      id,
      description: charge.label,
      quantity: 1,
      unitPrice: charge.amount,
      source: 'user',
      home: charge.home,
      amount: charge.amount,
      chargeLabel: charge.home === 'extra-charge' ? charge.label : null,
      vatApplicable: charge.vatApplicable,
      fixedChargeKind: charge.fixedChargeKind,
      discountType: charge.discountType,
      discountTiming: charge.home === 'discount' ? 'before_tax' : null,
    }))
  }

  const taxChanged = applyTaxStatements(state, text, turnId)
  const timingStated = applyDiscountTiming(state, text, turnId)
  if (taxChanged && !timingStated && state.discountTiming) {
    // A changed tax treatment can change which discount timing is correct.
    state.discountTiming = null
    state.discountTimingProvenance = null
    state.discountTimingSourceTurn = null
  }

  const correctionSignal = /\b(actually|instead|change|make it|update)\b/i.test(text)
  const discountOnly =
    /\bdiscount\b/i.test(text) &&
    !/\b(?:repair|service|item|goods|invoice line)\b/i.test(text)
  const existingAllIn = [...state.suppliedAmounts]
    .reverse()
    .find((entry) => entry.interpretedRole === 'all-inclusive-total')

  if (correctionSignal && amounts.length === 1 && existingAllIn) {
    // A changed amount is a new instruction: the old VAT/discount basis no
    // longer describes it, but unrelated clarified facts are kept.
    existingAllIn.amount = amounts[0].amount
    existingAllIn.provenance = 'clarified'
    existingAllIn.basis = null
    existingAllIn.basisProvenance = null
    existingAllIn.basisSourceTurn = null
    existingAllIn.validation = 'unvalidated'
    const itemLine = state.billableLines.find((line) => line.home === 'item')
    if (itemLine) itemLine.unitPrice = amounts[0].amount
  } else if (allIn) {
    const amountEntry = amounts[amounts.length - 1]
    if (amountEntry) {
      for (const entry of state.suppliedAmounts) {
        if (entry.interpretedRole === 'all-inclusive-total' && entry.amount !== amountEntry.amount) {
          entry.basis = null
          entry.basisProvenance = null
          entry.basisSourceTurn = null
          entry.validation = 'unvalidated'
        }
      }
      const existing = [...state.suppliedAmounts]
        .reverse()
        .find((entry) => entry.amount === amountEntry.amount)
      if (existing) {
        existing.provenance = 'clarified'
        existing.interpretedRole = 'all-inclusive-total'
        if (statedBasis) {
          existing.basis = statedBasis
          existing.basisProvenance = 'clarified'
          existing.basisSourceTurn = turnId
        }
      } else {
        state.suppliedAmounts.push({
          id: `supplied-${turnId}-${state.suppliedAmounts.length + 1}`,
          amount: amountEntry.amount,
          provenance: 'supplied',
          sourceTurn: turnId,
          sourceText: text,
          interpretedRole: 'all-inclusive-total',
          validation: 'unvalidated',
          basis: statedBasis,
          basisProvenance: statedBasis ? 'clarified' : null,
          basisSourceTurn: statedBasis ? turnId : null,
        })
      }
      state.serviceScope.includedActivities = unique([
        ...state.serviceScope.includedActivities,
        ...state.mentionedActivities,
      ])
      const description = state.serviceScope.serviceDescription ?? 'Service'
      state.billableLines = [
        ...state.billableLines.filter((line) => line.home !== 'item'),
        makeLine({
          id: `line-${turnId}-service`,
          description,
          quantity: 1,
          unitPrice: amountEntry.amount,
          source: 'user',
        }),
      ]
      state.questions = state.questions.filter((question) => question.field !== 'amountRole')
    }
  } else if (unitSignal && amounts.length === 1) {
    const amountEntry = amounts[0]
    state.suppliedAmounts.push({
      id: `supplied-${turnId}-${state.suppliedAmounts.length + 1}`,
      amount: amountEntry.amount,
      provenance: 'supplied',
      sourceTurn: turnId,
      sourceText: text,
      interpretedRole: 'unit-price',
      validation: 'unvalidated',
      basis: null,
      basisProvenance: null,
      basisSourceTurn: null,
    })
    state.billableLines.push(makeLine({
      id: `line-${turnId}-1`,
      description: serviceDescription ?? cleanDescription(text) ?? 'Item',
      quantity,
      unitPrice: amountEntry.amount,
      source: 'user',
    }))
    state.questions = state.questions.filter((question) => question.field !== 'amountRole')
  } else if (amounts.length > 0 && !discountOnly) {
    const amountEntry = amounts[amounts.length - 1]
    const role: BoluAmountRole = activities.length > 0 ? 'unresolved' : 'line-price'
    const previousAllIn = [...state.suppliedAmounts]
      .reverse()
      .find((entry) => entry.interpretedRole === 'all-inclusive-total')
    if (previousAllIn && previousAllIn.amount !== amountEntry.amount) {
      previousAllIn.basis = null
      previousAllIn.basisProvenance = null
      previousAllIn.basisSourceTurn = null
      previousAllIn.validation = 'unvalidated'
    }
    state.suppliedAmounts.push({
      id: `supplied-${turnId}-${state.suppliedAmounts.length + 1}`,
      amount: amountEntry.amount,
      provenance: 'supplied',
      sourceTurn: turnId,
      sourceText: text,
      interpretedRole: input.modelRoleHint ?? role,
      validation: 'unvalidated',
      basis: null,
      basisProvenance: null,
      basisSourceTurn: null,
    })

    if (activities.length > 0) {
      newQuestion = upsertQuestion(state, {
        id: `amount-role-${turnId}`,
        field: 'amountRole',
        question: `Is ${formatNaira(amountEntry.amount)} the complete price, or only the ${activities.join(' and ')} component?`,
        material: true,
        resolved: false,
      })
    } else {
      state.billableLines.push(makeLine({
        id: `line-${turnId}-1`,
        description: serviceDescription ?? cleanDescription(text) ?? 'Item',
        quantity,
        unitPrice: amountEntry.amount,
        source: 'user',
      }))
    }
  } else {
    const description = serviceDescription ?? ''
    if (isServiceLike(text)) {
      offerServiceSuggestions(state)
    } else if (isGoodsLike(text) && quantity > 0) {
      newQuestion = upsertQuestion(state, {
        id: `missing-price-${turnId}`,
        field: 'unitPrice',
        question: `What is the unit price for ${description || 'this item'}?`,
        material: true,
        resolved: false,
      })
    }
  }

  state.lastTurnId = turnId
  refreshReadiness(state)
  return {
    state,
    response: newQuestion ? state.clarification?.question ?? null : null,
    acted: newQuestion === false,
  }
}

export function acceptBoluSuggestion(input: {
  state: BoluCommercialState
  suggestionId: string
  turnId: string
  amount?: number | null
  description?: string
}): BoluCommercialTurnResult {
  const state = cloneState(input.state)
  const suggestion = state.suggestions.find((entry) => entry.id === input.suggestionId)
  if (!suggestion || suggestion.status !== 'offered') {
    return { state, response: null, acted: false }
  }

  const amount = input.amount
  if (amount == null || !Number.isFinite(amount) || amount <= 0) {
    const newQuestion = upsertQuestion(state, {
      id: `suggestion-amount-${suggestion.id}`,
      field: `suggestionAmount:${suggestion.id}`,
      question: `What price should I use for "${suggestion.description}"?`,
      material: true,
      resolved: false,
    })
    refreshReadiness(state)
    return { state, response: newQuestion ? state.clarification?.question ?? null : null, acted: false }
  }

  suggestion.status = 'accepted'
  suggestion.promotedByTurn = input.turnId
  suggestion.amount = amount
  state.billableLines.push(makeLine({
    id: `line-${input.turnId}-${suggestion.id}`,
    description: input.description ?? suggestion.description,
    quantity: 1,
    unitPrice: amount,
    source: 'suggestion',
    suggestionId: suggestion.id,
  }))
  state.questions = state.questions.filter(
    (question) => question.field !== `suggestionAmount:${suggestion.id}`,
  )
  refreshReadiness(state)
  return { state, response: null, acted: true }
}

export function reconcileBoluSuppliedTotal(input: {
  state: BoluCommercialState
  calculatedTotal: number
  /** Total before VAT/discount, from Calculations.ts. */
  preTaxTotal?: number
  vatApplicable?: boolean
  discountApplicable?: boolean
}): BoluCommercialTurnResult {
  const state = cloneState(input.state)
  const target =
    [...state.suppliedAmounts].reverse().find((entry) => entry.interpretedRole === 'all-inclusive-total') ??
    state.suppliedAmounts[state.suppliedAmounts.length - 1]

  if (!target) return { state, response: null, acted: false }

  const preTax = input.preTaxTotal ?? input.calculatedTotal
  const taxChangesPayable = Math.abs(input.calculatedTotal - preTax) >= 0.005
  const taxRelevant = Boolean(input.vatApplicable || input.discountApplicable) && taxChangesPayable

  // Never pick a basis because one number is closer. Ask when the basis can
  // change what the user actually pays and the wording has not established it.
  if (taxRelevant && (!target.basis || target.basis === 'unknown')) {
    target.validation = 'unvalidated'
    const asked = upsertQuestion(state, {
      id: 'amount-basis',
      field: 'amountBasis',
      question: `Is ${formatNaira(target.amount)} inclusive of VAT${input.discountApplicable ? ' and the discount' : ''}?`,
      material: true,
      resolved: false,
    })
    refreshReadiness(state)
    return { state, response: asked ? state.clarification?.question ?? null : null, acted: false }
  }

  const comparison =
    target.basis === 'vat-inclusive' || target.basis === 'discount-applied'
      ? input.calculatedTotal
      : preTax
  const agrees = Math.abs(target.amount - comparison) < 0.005
  target.validation = agrees ? 'consistent-with-calculation' : 'conflicts-with-calculation'

  if (agrees) {
    state.questions = state.questions.filter(
      (question) => question.field !== 'suppliedTotal' && question.field !== 'amountBasis',
    )
  } else {
    upsertQuestion(state, {
      id: 'supplied-total-conflict',
      field: 'suppliedTotal',
      question: `You said ${formatNaira(target.amount)} covers everything, but the document calculates to ${formatNaira(comparison)}${target.basis === 'vat-inclusive' || target.basis === 'discount-applied' ? ' including VAT' : ' before VAT'}. Should the lines change, or is ${formatNaira(target.amount)} not the total?`,
      material: true,
      resolved: false,
    })
  }

  refreshReadiness(state)
  return { state, response: state.clarification?.question ?? null, acted: true }
}

export interface BoluDuplicateAmount {
  amount: number
  homes: string[]
}

/** Finds one amount billed in more than one home (items, extra charges, fixed charges). */
export function findDuplicateBillableAmounts(input: {
  itemAmounts: number[]
  extraChargeAmounts: number[]
  fixedChargeAmounts: number[]
}): BoluDuplicateAmount[] {
  const homes = new Map<number, Set<string>>()
  const add = (home: string, values: number[]) => {
    for (const value of values) {
      if (!Number.isFinite(value) || value <= 0) continue
      const key = Math.round(value * 100) / 100
      const set = homes.get(key) ?? new Set<string>()
      set.add(home)
      homes.set(key, set)
    }
  }
  add('items', input.itemAmounts)
  add('extra-charges', input.extraChargeAmounts)
  add('fixed-charges', input.fixedChargeAmounts)
  return [...homes.entries()]
    .filter(([, set]) => set.size > 1)
    .map(([amount, set]) => ({ amount, homes: [...set] }))
}

export type BoluTaxState = 'unknown' | 'explicit-zero' | 'not-applicable' | 'confirmed-rate'

/** Distinguishes unknown from explicit zero, explicit exemption and a confirmed rate. */
export function describeBoluTaxState(
  state: BoluCommercialState,
  taxType: 'vat' | 'wht',
): BoluTaxState {
  const input = state.taxInputs.find((entry) => entry.taxType === taxType)
  if (!input) return 'unknown'
  if (input.applicability === 'does-not-apply') return 'not-applicable'
  if (input.applicability === 'applies') {
    if (input.rate === 0) return 'explicit-zero'
    if (input.rate !== null) return 'confirmed-rate'
  }
  return 'unknown'
}

/** VAT rate plus whether it is the default or the user's own instruction. */
export function describeBoluVatRate(state: BoluCommercialState): { rate: number; label: string } {
  const input = state.taxInputs.find((entry) => entry.taxType === 'vat')
  if (!input) return { rate: BOLU_STANDARD_VAT_RATE, label: 'standard rate' }
  if (input.applicability === 'does-not-apply') return { rate: 0, label: 'not applicable' }
  if (input.rate === 0) return { rate: 0, label: 'your rate (zero)' }
  if (input.rate !== null) return { rate: input.rate, label: 'your rate' }
  return { rate: BOLU_STANDARD_VAT_RATE, label: 'standard rate' }
}

/**
 * User-facing discount treatment. A defaulted convention is never worded like
 * a user instruction.
 */
export function describeBoluDiscountTiming(state: BoluCommercialState): string | null {
  if (!state.billableLines.some((line) => line.home === 'discount')) return null
  if (!state.discountTiming) return null
  const base =
    state.discountTiming === 'before_tax'
      ? 'Discount applied before VAT.'
      : 'Discount applied after VAT.'
  return state.discountTimingProvenance
    ? base
    : `${base.slice(0, -1)} (default; not confirmed).`
}

/** Adds one focused question when VAT or WHT treatment is genuinely unknown. */
export function askBoluTaxQuestion(state: BoluCommercialState): BoluCommercialState {
  const next = cloneState(state)
  upsertQuestion(next, {
    id: 'tax-applicability',
    field: 'tax:applicability',
    question: 'Is VAT or WHT applicable to this document? If yes, give the rate(s). If not, say "no VAT" or "no WHT".',
    material: true,
    resolved: false,
  })
  refreshReadiness(next)
  return next
}

