/**
 * bolu-commercial-derivation.ts - maps the validated commercial state onto the
 * document payload.
 *
 * The commercial state is authoritative for every billable value. The model
 * payload may supply descriptive wording and non-financial metadata, but it
 * cannot introduce, override or duplicate an amount the state does not hold.
 */

import type { BoluInvoiceCreatePayload } from './bolu-operations'
import {
  BOLU_STANDARD_VAT_RATE,
  findDuplicateBillableAmounts,
  type BoluBillableLine,
  type BoluCommercialState,
} from './bolu-commercial-state'

export type BoluCommercialDerivation =
  | { ok: true; payload: BoluInvoiceCreatePayload; warnings: string[] }
  | { ok: false; errors: string[] }

export function billableLineAmount(line: BoluBillableLine): number {
  if (line.home === 'item') return (Number(line.quantity) || 0) * (Number(line.unitPrice) || 0)
  return Number(line.amount ?? line.unitPrice ?? 0)
}

function sameAmount(left: number, right: number): boolean {
  return Math.abs(left - right) < 0.005
}

/**
 * Collects every financially material value the model payload would persist.
 * Descriptions are not values; only amounts, quantities multiplied by prices,
 * charges and discounts are.
 */
export function modelPayloadFinancialValues(payload: BoluInvoiceCreatePayload): Array<{
  amount: number
  home: string
}> {
  const values: Array<{ amount: number; home: string }> = []
  for (const item of payload.items ?? []) {
    const quantity = Number(item.quantity) || 0
    const unitPrice = Number(item.unit_price) || 0
    if (quantity > 0 && unitPrice > 0) values.push({ amount: quantity * unitPrice, home: 'items' })
  }
  for (const charge of payload.extra_charges ?? []) {
    const amount = Number(charge.value) || 0
    if (amount > 0) values.push({ amount, home: 'extra_charges' })
  }
  for (const [home, value] of [
    ['workmanship', payload.workmanship],
    ['transportation', payload.transportation],
    ['shipping', payload.shipping],
  ] as const) {
    const amount = Number(value) || 0
    if (amount > 0) values.push({ amount, home })
  }
  return values
}

/**
 * Derives the persistable payload from the commercial state.
 *
 * Every model financial value must be backed by the user's own words: either a
 * billable amount the state holds, or an amount the user supplied in this task
 * (`suppliedAmounts`, provenance `supplied`). `suppliedAmounts` is optional so
 * the state alone remains the single source for every billable value.
 *
 * A value the user never wrote blocks the proposal. The first blocking error
 * names the single amount in one short sentence (`errors[0]`); the rest of
 * `errors` is kept for diagnostics and is not shown to the user.
 */
export function deriveCommercialDocumentPayload(input: {
  modelPayload: BoluInvoiceCreatePayload
  commercialState: BoluCommercialState
  /** Live path: tax fields and discount timing must be owned by the state. */
  enforceTaxOwnership?: boolean
  /**
   * Amounts recorded from the user's messages for this task, with provenance.
   * Omitted in callers that derive from the state alone.
   */
  suppliedAmounts?: Array<{ amount: number; provenance: 'supplied' | 'clarified' }>
}): BoluCommercialDerivation {
  const { modelPayload, commercialState } = input
  const lines = commercialState.billableLines
  const errors: string[] = []
  const warnings: string[] = []

  const stateAmounts = lines.map(billableLineAmount).filter((amount) => amount > 0)
  const suppliedAmounts = (input.suppliedAmounts ?? [])
    .filter((entry) => entry.provenance === 'supplied' && Number.isFinite(entry.amount) && entry.amount > 0)
    .map((entry) => entry.amount)
  const supported = (amount: number) =>
    stateAmounts.some((value) => sameAmount(value, amount)) ||
    suppliedAmounts.some((value) => sameAmount(value, amount))

  for (const entry of modelPayloadFinancialValues(modelPayload)) {
    if (!supported(entry.amount)) {
      errors.push(
        `The ${entry.home} amount ₦${entry.amount.toLocaleString('en-US')} is not represented in the approved commercial state.`,
      )
    }
  }

  const modelDiscount = Number(modelPayload.discount) || 0
  const discountLines = lines.filter((line) => line.home === 'discount')
  if (modelDiscount > 0 && discountLines.length === 0) {
    const discountSupported =
      suppliedAmounts.some((value) => sameAmount(value, modelDiscount)) ||
      stateAmounts.some((value) => sameAmount(value, modelDiscount))
    if (!discountSupported) {
      errors.push(
        `The discount ₦${modelDiscount.toLocaleString('en-US')} is not represented in the approved commercial state.`,
      )
    }
  }

  const vatInput = commercialState.taxInputs.find((entry) => entry.taxType === 'vat')
  const whtInput = commercialState.taxInputs.find((entry) => entry.taxType === 'wht')
  // DECISION: VAT defaults to the code's standard rate unless the user removes
  // it; WHT applies only when the user asked for it. Model-supplied rates never
  // decide either value.
  const userVatRate = vatInput?.applicability === 'does-not-apply' ? 0 : vatInput?.rate
  const effectiveVatRate = typeof userVatRate === 'number' ? userVatRate : BOLU_STANDARD_VAT_RATE
  const effectiveWhtRate =
    whtInput?.applicability === 'applies' && whtInput.rate !== null ? whtInput.rate : 0
  if (input.enforceTaxOwnership) {
    const modelVat = Number(modelPayload.global_vat_percent)
    const modelWht = Number(modelPayload.wht)
    if (Number.isFinite(modelVat) && modelVat !== effectiveVatRate) {
      warnings.push(`The draft proposed VAT ${modelVat}%, which was ignored in favour of ${effectiveVatRate}%.`)
    }
    if (Number.isFinite(modelWht) && modelWht !== effectiveWhtRate) {
      warnings.push(`The draft proposed WHT ${modelWht}, which was ignored in favour of ${effectiveWhtRate}.`)
    }
    if (discountLines.length > 0 && !commercialState.discountTiming) {
      errors.push('The discount timing (before or after VAT) is not established.')
    }
  }

  if (errors.length > 0) return { ok: false, errors }

  // Item metadata (unit, group, catalog identity) is preserved when it belongs
  // to the same amount; quantity and price always come from the state.
  const modelItems = modelPayload.items ?? []
  const usedMetadata = new Set<number>()
  const items = lines
    .filter((line) => line.home === 'item')
    .map((line) => {
      const amount = billableLineAmount(line)
      // Prefer the model item with the same amount AND the same quantity; an
      // amount alone can match two lines that differ only in quantity.
      const match =
        modelItems.find((item, index) => {
          if (usedMetadata.has(index)) return false
          const modelAmount = (Number(item.quantity) || 0) * (Number(item.unit_price) || 0)
          return sameAmount(modelAmount, amount) && Number(item.quantity) === Number(line.quantity)
        }) ??
        modelItems.find((item, index) => {
          if (usedMetadata.has(index)) return false
          const modelAmount = (Number(item.quantity) || 0) * (Number(item.unit_price) || 0)
          return sameAmount(modelAmount, amount)
        })
      const matchIndex = match ? modelItems.indexOf(match) : -1
      if (matchIndex >= 0) usedMetadata.add(matchIndex)
      return {
        ...(match ?? {}),
        description: line.description,
        quantity: line.quantity,
        unit_price: line.unitPrice,
      }
    })

  const extraCharges = lines
    .filter((line) => line.home === 'extra-charge')
    .map((line) => ({
      label: line.chargeLabel ?? line.description,
      value: line.amount ?? line.unitPrice,
      vatApplicable: line.vatApplicable,
    }))

  const fixedCharges = { workmanship: 0, transportation: 0, shipping: 0 }
  for (const line of lines.filter((entry) => entry.home === 'fixed-charge')) {
    if (line.fixedChargeKind) {
      fixedCharges[line.fixedChargeKind] += line.amount ?? line.unitPrice
    }
  }

  const discount = discountLines.reduce((sum, line) => sum + billableLineAmount(line), 0)

  const payload: BoluInvoiceCreatePayload = {
    ...modelPayload,
    items,
    extra_charges: extraCharges.length > 0 ? extraCharges : undefined,
    workmanship: fixedCharges.workmanship || undefined,
    transportation: fixedCharges.transportation || undefined,
    shipping: fixedCharges.shipping || undefined,
    ...(input.enforceTaxOwnership
      ? {
          global_vat_percent: effectiveVatRate,
          wht: effectiveWhtRate,
          wht_type: whtInput?.rateType ?? 'percent',
        }
      : {}),
    ...(discountLines.length > 0
      ? {
          discount,
          discount_type: discountLines[0].discountType ?? 'fixed',
          ...(commercialState.discountTiming
            ? { discount_timing: commercialState.discountTiming }
            : {}),
        }
      : {}),
  }

  const duplicates = findDuplicateBillableAmounts({
    itemAmounts: items.map((item) => (Number(item.quantity) || 0) * (Number(item.unit_price) || 0)),
    extraChargeAmounts: extraCharges.map((charge) => Number(charge.value) || 0),
    fixedChargeAmounts: [fixedCharges.workmanship, fixedCharges.transportation, fixedCharges.shipping],
  })
  if (duplicates.length > 0) {
    return {
      ok: false,
      errors: duplicates.map(
        (duplicate) =>
          `The amount ₦${duplicate.amount.toLocaleString('en-US')} appears in ${duplicate.homes.join(' and ')}. Keep it in one place.`,
      ),
    }
  }

  if (modelItems.length > 0 && items.length === 0) {
    warnings.push('The model proposed items, but the commercial state holds no billable item. The state was followed.')
  }

  return { ok: true, payload, warnings }
}
