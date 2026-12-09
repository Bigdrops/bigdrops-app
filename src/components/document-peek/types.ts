import type { StatusTone } from '@/lib/statusTheme'

/**
 * Shared data contract for the production document peek (Design B, peek sheet).
 *
 * A list page already holds the document summary in memory. The line items are
 * not part of the list payload, so the peek loads them once per document and
 * keeps them in a session cache.
 */

export interface PeekLineItem {
  id: string
  description: string
  quantity: number | string | null
  /** Shown when the document hides money, e.g. a waybill's unit column. */
  unit?: string | null
  unitPrice: number | string | null
  amount: number | string | null
}

export interface PeekDocument {
  id: string
  /** Document family, e.g. "Invoice" or "Quotation". */
  kind: string
  number: string
  title?: string | null
  client?: string | null
  status: string
  tone: StatusTone
  amount: number
  /**
   * False for documents that carry no money (RFQ, waybill, letter). The sheet
   * then shows quantities instead of prices and hides the grand total.
   */
  showAmounts?: boolean
  /** Route the "Open" action navigates to. */
  route: string
}

interface DbItemLike {
  id?: string | null
  description?: string | null
  quantity?: number | string | null
  unit?: string | null
  unit_price?: number | string | null
  /** Purchase order items store cost, not sales price. */
  unit_cost?: number | string | null
  amount?: number | string | null
  /** Purchase order items store the line amount under this name. */
  line_total?: number | string | null
  row_type?: string | null
}

/** Map persisted item rows to the sheet's display rows, dropping group headers. */
export function toPeekLineItems(rows: DbItemLike[] | null | undefined): PeekLineItem[] {
  return (rows ?? [])
    .filter((row) => row.row_type !== 'group_header')
    .map((row, index) => ({
      id: row.id ?? `item-${index}`,
      description: row.description?.trim() || 'Untitled item',
      quantity: row.quantity ?? null,
      unit: row.unit ?? null,
      unitPrice: row.unit_price ?? row.unit_cost ?? null,
      amount: row.amount ?? row.line_total ?? null,
    }))
}
