/**
 * bolu-commercial-language.ts — reusable commercial description intelligence.
 *
 * Bolu's contract with the user is UNDERSTAND -> STANDARDIZE -> SUGGEST ->
 * PREPARE. This module holds the deterministic half of that contract:
 *
 * - It parses what the user actually wrote (pasted WhatsApp-style lists, list
 *   markers, `15k` amounts, description lines, separate price lines).
 * - It standardizes presentation only: unit notation where the supplied text
 *   already establishes the measurement, capitalisation, whitespace, a small
 *   set of spelling corrections (`elbo` -> `elbow`) and compound words
 *   (`change over switch` -> `Changeover Switch`).
 * - It suggests improvements without ever applying a change the user did not
 *   supply.
 *
 * Hard rule: it never invents a specification. No brand, manufacturer, grade,
 * packaging, core count, product class, voltage, model, material or dimension
 * is added here. `1.5mm green` is left exactly as supplied; `1.5mm green cable`
 * becomes `1.5mm² green cable` at most. Every supplied word survives and
 * nothing about the product is guessed.
 *
 * Scope: invoices and quotations. Nothing in this module writes to the
 * database or mutates inventory.
 */

export interface CommercialListEntry {
  /** The description exactly as the user supplied it, before standardization. */
  rawDescription: string
  /** Standardized description suitable for a document line. */
  description: string
  /** Quantity parsed from the same line, or 1 when the user supplied none. */
  quantity: number
  /** Amount supplied on the same line (`15k`, `₦32,000`), or null. */
  amount: number | null
  /**
   * Unit price supplied on the same line (`description - 3 - 45,000 - 135,000`),
   * or null when the line carries only an amount.
   */
  unitPrice?: number | null
  /** True when the line only carried an amount, so pairing is positional. */
  amountOnly: boolean
}

export interface CommercialListParse {
  entries: CommercialListEntry[]
  /** Description lines that carry no amount, in order. */
  descriptions: CommercialListEntry[]
  /** Amount-only lines, in order. */
  amounts: number[]
  /** `paired` when every description has an amount, `mismatch` otherwise. */
  status: 'empty' | 'paired' | 'mismatch'
  /** Amount lines that could not be matched to a description, in order. */
  unpairedAmounts: number[]
}

const COLOUR_WORDS =
  'green|red|black|blue|yellow|brown|white|grey|gray|orange|purple|pink'

/** `1.5mm green`, `2.5 mm black`, `1.5mm2 red`: a measured size with a cable colour. */
const CABLE_SHORTHAND = new RegExp(
  `^(\\d+(?:\\.\\d+)?)\\s*mm\\s*(?:²|2|\\^2)?\\s*[-–,]?\\s*(${COLOUR_WORDS})$`,
  'i',
)

/** A word that names the conductor itself. */
const CONDUCTOR_WORD = /\b(?:cables?|wires?|conductors?)\b/i

/**
 * Spelling and compound-word corrections that change no product attribute.
 * Ordered: longer forms first so a shorter rule cannot pre-empt them.
 */
const SAFE_WORD_CORRECTIONS: Array<[RegExp, string]> = [
  [/\belbos\b/gi, 'elbows'],
  [/\belbo\b/gi, 'elbow'],
  [/\bchange\s*over\s+switches\b/gi, 'Changeover Switches'],
  [/\bchange\s*over\s+switch\b/gi, 'Changeover Switch'],
]

/**
 * True only when the supplied words name the conductor: `1.5mm cable`,
 * `1.5mm wire`, `1.5mm green cable`.
 *
 * A colour alone is not evidence. `1.5mm green` could be a colour on a pipe or
 * a rod, so a bare `mm` next to a colour is left exactly as supplied. Where
 * the unit is ambiguous, keeping the user's words is the safe answer.
 */
function establishesConductorMeasurement(text: string): boolean {
  return CONDUCTOR_WORD.test(text)
}

/** A bare trailing integer after a measured description is a quantity. */
const MEASURED_DESCRIPTION = /\b\d+(?:\.\d+)?\s*(?:mm|cm|m|kg|g|ml|l|pcs|bags?|rolls?|packs?)\b/i

const LIST_MARKER = /^\s*(?:\d{1,3}[.)]|[-•*·])\s+/
const WHATSAPP_STAMP = /^\s*\[?\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?,?\s*\d{1,2}:\d{2}(?::\d{2})?\s*(?:[APap][Mm])?\]?\s*(?:-\s*)?(?:[^:]{1,40}:)?\s*/

/**
 * Matches citation and search span artifacts emitted by LLM search grounding or external pastes
 * (e.g. `[span_0](start_span)`, `[span_1](end_span)`, `[span0](start_span)`).
 * Preserves legitimate Markdown links `[Label](url)` and technical bracket notation `[PN16]`.
 */
export const CITATION_SPAN_ARTIFACT = /\[span_?\w+\]\((?:start_span|end_span)\)/gi

export function stripCitationSpanArtifacts(text: string): string {
  if (!text) return ''
  return text.replace(CITATION_SPAN_ARTIFACT, '').replace(/[ \t]{2,}/g, ' ')
}

/**
 * Parses a supplied amount.
 *
 * Accepts `32000`, `32,000`, `₦32,000`, `32,000.50`, `15k`, `15 K`, `2.5m`.
 * Returns null when the token is not an amount at all.
 */
export function parseCommercialAmount(raw: string | null | undefined): number | null {
  if (raw == null) return null
  const text = String(raw).trim().replace(/[₦#]/g, '').replace(/\s+/g, ' ')
  if (!text) return null
  const match = text.match(/^(\d[\d,]*(?:\.\d+)?)\s*(k|m)?$/i)
  if (!match) return null
  const base = Number(match[1].replace(/,/g, ''))
  if (!Number.isFinite(base)) return null
  const suffix = (match[2] ?? '').toLowerCase()
  const value = suffix === 'k' ? base * 1_000 : suffix === 'm' ? base * 1_000_000 : base
  return Number.isFinite(value) ? value : null
}

/**
 * Standardizes a supplied description without adding a specification.
 *
 * Only presentation is normalized: whitespace, unit notation the text already
 * establishes, casing, and a safe spelling/compound-word correction. No word
 * the user did not write is appended and no product attribute is inferred.
 */
export function standardizeDescription(raw: string): string {
  let cleaned = stripCitationSpanArtifacts(String(raw ?? ''))
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return ''

  cleaned = SAFE_WORD_CORRECTIONS.reduce(
    (value, [pattern, replacement]) => value.replace(pattern, replacement),
    cleaned,
  )
    // An explicit squared form is already unambiguous and is only tidied.
    // The `2` must be attached to the measurement, so `1.5mm 2 core` is not
    // mistaken for a cross-section.
    .replace(/(\d)\s*mm\s*\^\s*2\b/gi, '$1mm²')
    .replace(/(\d)mm2\b/gi, '$1mm²')

  // A bare `mm` is a cross-section only where the supplied words establish a
  // conductor. `1.5mm 2 core` and any non-conductor measurement keep the
  // supplied unit, and `mm` is never reinterpreted as a core count or a size.
  if (establishesConductorMeasurement(cleaned)) {
    cleaned = cleaned.replace(/(\d)\s*mm(?!\s*(?:²|\^\s*2\b|2\b))/gi, '$1mm²')
  }

  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
}

/** True when the supplied text is a measured size with a cable colour. */
export function isCableShorthand(raw: string): boolean {
  return CABLE_SHORTHAND.test(String(raw ?? '').trim())
}

/**
 * One priced cell of a columnar list line: `3`, `3 rolls`, `₦45,000`,
 * `45,000.00`, `45k`. A bare integer is a number, not an amount, on its own;
 * the column position decides its role.
 */
const COLUMN_CELL = /^(?:([₦#])\s*)?(\d[\d,]*(?:\.\d+)?)\s*(k|m)?\s*(.*)$/i
const COLUMN_SEPARATOR = /\s+(?:[-–=]|\||\t)\s+|\s*[|;]\s*|\t/

function parseColumnCell(cell: string): { value: number; money: boolean; rest: string } | null {
  const match = cell.trim().match(COLUMN_CELL)
  if (!match) return null
  const [raw, currency, numberText, suffixRaw, restRaw] = match
  const suffix = (suffixRaw ?? '').toLowerCase()
  const rest = (restRaw ?? '').trim()
  // Only a unit word may follow the number (`3 rolls`, `3 pcs`). Anything
  // else (`60kV`, `4mm`, `2 x`) means the cell is not a single number.
  if (rest && !(currency === undefined && suffix === '' && /^[A-Za-z().]+$/.test(rest))) return null
  const base = Number(numberText.replace(/,/g, ''))
  if (!Number.isFinite(base)) return null
  const value = suffix === 'k' ? base * 1_000 : suffix === 'm' ? base * 1_000_000 : base
  const money = Boolean(currency) || suffix !== '' || /,/.test(numberText) || /\./.test(numberText)
  return { value, money, rest }
}

/**
 * Parses one line laid out as columns: description, quantity, unit price,
 * amount, in that order and separated by tabs, pipes, semicolons or spaced
 * hyphens/dashes. Returns null unless the line has that exact shape: a
 * description, a quantity, a unit price and a trailing amount that agrees
 * with quantity x unit price (or is the only trailing amount when no unit
 * price is given). Nothing is guessed: an inconsistent line is not accepted.
 */
export function parseColumnarCommercialLine(
  rawLine: string,
): { description: string; quantity: number; unitPrice: number; amount: number } | null {
  let line = rawLine.replace(/\r/g, '').trim()
  if (!line) return null
  line = stripCitationSpanArtifacts(line).trim()
  line = line.replace(WHATSAPP_STAMP, '').trim()
  line = line.replace(LIST_MARKER, '').trim()
  if (!line) return null
  // A spaced dash, pipe, semicolon or tab separates columns. A dash written
  // directly against the next number of the same list (`1. 1.5mm - 3 - 45,000`)
  // is also a separator. A hyphen inside a description (`1.5mm-green`) is not.
  const columnBreak = /\s+(?:[-–=]|\||;)\s+|\s*[|;]\s*|\t/
  let cells = line.split(columnBreak).map((cell) => cell.trim()).filter(Boolean)
  // `description - 3 - 45,000 - 135,000` leaves nothing behind, but a trailing
  // bare dash (e.g. after a range) is never a column.
  cells = cells.filter((cell) => !/^[-–=]$/.test(cell))
  if (cells.length < 3 || cells.length > 4) return null
  const description = cells[0]
  if (!description || /^(?:invoice|quotation|quote|prepare|create|make|draft|write)\b/i.test(description)) return null
  if (!/[a-z]/i.test(description)) return null

  const numeric = cells.slice(1).map(parseColumnCell)
  if (numeric.some((cell) => cell === null)) return null
  const parsed = numeric as Array<{ value: number; money: boolean; rest: string }>

  // Column 1 is the quantity: a small positive whole number, optionally
  // followed by its unit word (`3 rolls`, `2 pcs`).
  const quantityCell = parsed[0]
  if (quantityCell.money || !Number.isInteger(quantityCell.value) || quantityCell.value <= 0 || quantityCell.value > 1_000_000) {
    return null
  }
  const quantity = quantityCell.value

  if (parsed.length === 2) {
    // description - quantity - amount
    const amountCell = parsed[1]
    if (amountCell.rest || amountCell.value <= 0) return null
    if (!amountCell.money && !Number.isInteger(amountCell.value)) return null
    return { description, quantity, unitPrice: amountCell.value, amount: amountCell.value * quantity }
  }

  // description - quantity - unit price - amount
  const unitCell = parsed[1]
  const amountCell = parsed[2]
  if (unitCell.rest || unitCell.value <= 0 || amountCell.rest || amountCell.value <= 0) return null
  if (!unitCell.money && !Number.isInteger(unitCell.value)) return null
  const expected = quantity * unitCell.value
  if (Math.abs(expected - amountCell.value) >= 0.005) return null
  return { description, quantity, unitPrice: unitCell.value, amount: amountCell.value }
}

/**
 * True when the text carries at least one columnar line. See
 * `parseColumnarCommercialLine` for the accepted shape.
 */
export function hasColumnarCommercialLines(text: string): boolean {
  return String(text ?? '')
    .split('\n')
    .some((line) => parseColumnarCommercialLine(line) !== null)
}

// ─────────────────────────────────────────────────────────────────────────────
// Pasted markdown quotation tables
// ─────────────────────────────────────────────────────────────────────────────

export interface CommercialTableRow {
  description: string
  quantity: number
  unitPrice: number
  amount: number
}

export interface UnpricedCommercialTableRow {
  description: string
  unit: string | null
  quantity: number
  unitPrice: null
  amount: null
}

export interface CommercialTableParse {
  rows: CommercialTableRow[]
  /** Unpriced RFQ rows (description, optional unit, quantity, null prices). */
  unpricedRows: UnpricedCommercialTableRow[]
  /** Accepted row by its line index, so other parsers skip those lines. */
  rowsByLine: Map<number, CommercialTableRow>
  /** Every line belonging to a detected table (header, separator, rows). */
  lineIndexes: Set<number>
  /**
   * Rows whose figures did not add up (quantity x unit price != total), kept
   * so the caller can name the row instead of guessing a price for it.
   */
  rejected: Array<{ description: string; quantity: number | null; unitPrice: number | null; amount: number | null }>
}

const TABLE_QUANTITY_HEADER = /^(?:qty|quantity|qnt|q'?ty|count)$/i
const TABLE_UNIT_HEADER = /^(?:unit|uom|unit\s*of\s*measure)$/i
const TABLE_UNIT_PRICE_HEADER = /\b(?:unit\s*price|unit\s*cost|rate|price\s*per\s*unit)\b/i
const TABLE_AMOUNT_HEADER = /\b(?:total|amount|line\s*total|extended|sub-?total)\b/i
const TABLE_DESCRIPTION_HEADER = /\b(?:description|item|material|particulars|product|service)\b/i

function splitTableRow(line: string): string[] | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith('|')) return null
  const inner = trimmed.replace(/^\|/, '').replace(/\|$/, '')
  return inner.split('|').map((cell) => cell.trim())
}

function isTableSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s+/g, '')))
}

function stripTableCellMarkup(cell: string): string {
  return cell
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseTableMoneyCell(cell: string): number | null {
  const cleaned = stripTableCellMarkup(cell).replace(/[₦#]/g, '').replace(/\s+/g, '')
  if (!/^\d[\d,]*(?:\.\d+)?$/.test(cleaned)) return null
  const value = Number(cleaned.replace(/,/g, ''))
  return Number.isFinite(value) ? value : null
}

function parseTableQuantityCell(cell: string): number | null {
  const cleaned = stripTableCellMarkup(cell).replace(/\s+/g, '')
  if (!/^\d{1,6}$/.test(cleaned)) return null
  const value = Number(cleaned)
  return Number.isInteger(value) && value > 0 ? value : null
}

/**
 * Parses a pasted markdown quotation table into priced rows.
 *
 * The header names the columns. A row is accepted only when its quantity,
 * unit price and total are all present and quantity x unit price agrees with
 * the total. Nothing is guessed: a row that fails the arithmetic is skipped.
 */
export function parseMarkdownCommercialTable(text: string): CommercialTableParse {
  const lines = String(text ?? '').split('\n')
  const rows: CommercialTableRow[] = []
  const unpricedRows: UnpricedCommercialTableRow[] = []
  const rowsByLine = new Map<number, CommercialTableRow>()
  const lineIndexes = new Set<number>()
  const rejected: CommercialTableParse['rejected'] = []

  let header: {
    mode: 'priced' | 'unpriced'
    width: number
    quantity: number
    unitPrice: number
    amount: number
    unit: number
    description: number
  } | null = null

  for (let index = 0; index < lines.length; index++) {
    const cells = splitTableRow(lines[index])
    if (!cells) {
      header = null
      continue
    }
    if (isTableSeparatorRow(cells)) {
      lineIndexes.add(index)
      continue
    }
    if (!header) {
      const cleaned = cells.map(stripTableCellMarkup)
      const quantity = cleaned.findIndex((cell) => TABLE_QUANTITY_HEADER.test(cell))
      const unitPrice = cleaned.findIndex((cell) => TABLE_UNIT_PRICE_HEADER.test(cell))
      const amount = cleaned.findIndex((cell) => TABLE_AMOUNT_HEADER.test(cell))
      const unit = cleaned.findIndex((cell) => TABLE_UNIT_HEADER.test(cell))
      let description = cleaned.findIndex((cell) => /\bdescription\b/i.test(cell))
      if (description < 0) description = cleaned.findIndex((cell) => TABLE_DESCRIPTION_HEADER.test(cell))
      const distinct = new Set([quantity, unitPrice, amount, description])
      if (quantity >= 0 && unitPrice >= 0 && amount >= 0 && description >= 0 && distinct.size === 4) {
        header = { mode: 'priced', width: cells.length, quantity, unitPrice, amount, unit, description }
        lineIndexes.add(index)
      } else if (quantity >= 0 && description >= 0 && unitPrice < 0 && amount < 0 && quantity !== description) {
        header = {
          mode: 'unpriced',
          width: cells.length,
          quantity,
          unitPrice: -1,
          amount: -1,
          unit: unit !== quantity && unit !== description ? unit : -1,
          description,
        }
        lineIndexes.add(index)
      }
      continue
    }
    lineIndexes.add(index)
    if (cells.length < header.width) continue
    const quantity = parseTableQuantityCell(cells[header.quantity])
    const description = stripTableCellMarkup(cells[header.description])
    if (header.mode === 'unpriced') {
      if (quantity == null || !description) continue
      const unit = header.unit >= 0 ? stripTableCellMarkup(cells[header.unit]) || null : null
      unpricedRows.push({ description, unit, quantity, unitPrice: null, amount: null })
      continue
    }
    const unitPrice = parseTableMoneyCell(cells[header.unitPrice])
    const amount = parseTableMoneyCell(cells[header.amount])
    if (quantity == null || unitPrice == null || amount == null || !description) continue
    if (Math.abs(quantity * unitPrice - amount) >= 0.005) {
      rejected.push({ description, quantity, unitPrice, amount })
      continue
    }
    const row = { description, quantity, unitPrice, amount }
    rows.push(row)
    rowsByLine.set(index, row)
  }

  return { rows, unpricedRows, rowsByLine, lineIndexes, rejected }
}

/**
 * Every priced row the user's text supplies, in line order: a pasted markdown
 * table row or a columnar line. Both shapes keep the user's own wording,
 * quantity, unit price and amount.
 */
export function parseCommercialRows(text: string): CommercialTableRow[] {
  const source = String(text ?? '')
  const lines = source.split('\n')
  const table = parseMarkdownCommercialTable(source)
  const rows: CommercialTableRow[] = []
  for (let index = 0; index < lines.length; index++) {
    const tableRow = table.rowsByLine.get(index)
    if (tableRow) {
      rows.push(tableRow)
      continue
    }
    if (table.lineIndexes.has(index)) continue
    const columnar = parseColumnarCommercialLine(lines[index])
    if (columnar) rows.push(columnar)
  }
  return rows
}

/** Splits one line into a description and an optional quantity/amount. */
function parseLine(rawLine: string): CommercialListEntry | null {
  const columnar = parseColumnarCommercialLine(rawLine)
  if (columnar) {
    return {
      rawDescription: columnar.description,
      description: standardizeDescription(columnar.description),
      quantity: columnar.quantity,
      unitPrice: columnar.unitPrice,
      amount: columnar.amount,
      amountOnly: false,
    }
  }
  let line = rawLine.replace(/\r/g, '').trim()
  if (!line) return null
  line = stripCitationSpanArtifacts(line).trim()
  line = line.replace(WHATSAPP_STAMP, '').trim()
  line = line.replace(LIST_MARKER, '').trim()
  if (!line || /^(?:invoice|quotation|write|make|create|draft)\b/i.test(line)) return null

  // A line that is only an amount is a positional price entry.
  const amountOnly = parseCommercialAmount(line)
  if (amountOnly !== null) {
    return { rawDescription: '', description: '', quantity: 0, amount: amountOnly, amountOnly: true }
  }

  // `Salt 15k`, `Cement ₦5,000`, `Cable 32,000`
  const trailing = line.match(/^(.*?)\s+([₦#]?\d[\d,]*(?:\.\d+)?\s*[kKmM]?)$/)
  if (trailing) {
    const tail = trailing[2].trim()
    const tailIsAmountShape = /[₦#]/i.test(tail) || /[kKmM]$/.test(tail) || /,/.test(tail)
    const description = trailing[1].trim()
    if (description && tailIsAmountShape) {
      const amount = parseCommercialAmount(tail)
      if (amount !== null) {
        return {
          rawDescription: description,
          description: standardizeDescription(description),
          quantity: 1,
          amount,
          amountOnly: false,
        }
      }
    }
    // `1.5mm green 1` — a bare integer after a measured description is a quantity.
    if (description && MEASURED_DESCRIPTION.test(description) && /^\d{1,4}$/.test(tail)) {
      return {
        rawDescription: description,
        description: standardizeDescription(description),
        quantity: Number(tail),
        amount: null,
        amountOnly: false,
      }
    }
  }

  return {
    rawDescription: line,
    description: standardizeDescription(line),
    quantity: 1,
    amount: null,
    amountOnly: false,
  }
}

/**
 * Parses pasted or typed commercial input into ordered entries.
 *
 * Multiple user messages may contribute to one document: callers concatenate
 * the user's turns before parsing. Descriptions and amounts are paired in
 * order when the counts agree; when they do not, `status` is `mismatch` and no
 * pairing is invented.
 */
export function parseCommercialList(text: string): CommercialListParse {
  const entries: CommercialListEntry[] = []
  const source = String(text ?? '')
  const lines = source.split('\n')
  const table = parseMarkdownCommercialTable(source)
  for (let index = 0; index < lines.length; index++) {
    // A pasted quotation table is read by its own parser: header and separator
    // rows are not descriptions, and a data row is already priced, so it is
    // never re-read as free text.
    const tableRow = table.rowsByLine.get(index)
    if (tableRow) {
      entries.push({
        rawDescription: tableRow.description,
        description: standardizeDescription(tableRow.description),
        quantity: tableRow.quantity,
        unitPrice: tableRow.unitPrice,
        amount: tableRow.amount,
        amountOnly: false,
      })
      continue
    }
    if (table.lineIndexes.has(index)) continue
    const parsed = parseLine(lines[index])
    if (parsed) entries.push(parsed)
  }

  const descriptions = entries.filter((entry) => !entry.amountOnly)
  const amounts = entries.filter((entry) => entry.amountOnly).map((entry) => entry.amount ?? 0)

  if (descriptions.length === 0) {
    return { entries, descriptions, amounts, status: amounts.length ? 'mismatch' : 'empty', unpairedAmounts: amounts }
  }

  const missing = descriptions.filter((entry) => entry.amount === null)
  if (amounts.length === 0) {
    return {
      entries,
      descriptions,
      amounts,
      status: missing.length === 0 ? 'paired' : 'empty',
      unpairedAmounts: [],
    }
  }

  // Positional pairing only when the lists line up exactly. A different count
  // is reported as a mismatch: a guessed price on the wrong line is worse than
  // one focused question.
  const paired = amounts.length === missing.length
  if (paired) {
    missing.forEach((entry, index) => {
      const amount = amounts[index]
      entry.amount = amount
      // A standalone amount is the unit price for a multi-unit line; for a
      // single unit it is the amount itself.
      entry.unitPrice = amount
    })
  }
  const stillMissing = missing.filter((entry) => entry.amount === null)

  return {
    entries,
    descriptions,
    amounts,
    status: paired && stillMissing.length === 0 ? 'paired' : 'mismatch',
    unpairedAmounts: paired ? [] : amounts,
  }
}

/**
 * True when the text carries commercial signal rather than ordinary prose:
 * a pasted list of lines, a price, or a measured/quantified item.
 *
 * This is a supporting signal only. Whether evidence belongs in a prompt is
 * decided per turn in `bolu-prompt.ts`; conversational text must never become
 * a line item on its own.
 */
export function hasCommercialListSignal(text: string): boolean {
  const parsed = parseCommercialList(text)
  if (parsed.amounts.length > 0) return true
  if (parsed.descriptions.length >= 2) return true
  return parsed.descriptions.some(
    (entry) => entry.amount != null || entry.quantity !== 1 || /\d/.test(entry.rawDescription),
  )
}

/** A request sentence that mentions a document but supplies no item detail. */
const CONVERSATIONAL_REQUEST =
  /^(?:please\s+)?(?:can|could|would|will)\s+you\b|\b(?:create|make|draft|prepare)\s+(?:an?\s+)?(?:invoice|quotation|quote)\b/i

/**
 * Renders parsed evidence for the provider prompt.
 *
 * This is evidence, not an instruction to the model to accept it blindly: the
 * model still has to produce the document, and the user still has to approve.
 * Request sentences and plain conversation are dropped; genuine list entries,
 * including incomplete ones without a price, are preserved.
 */
export function formatCommercialEvidence(parsed: CommercialListParse): string {
  if (parsed.status === 'empty' && parsed.entries.length === 0) return ''

  const ordered = parsed.descriptions.filter((entry) => {
    if (CONVERSATIONAL_REQUEST.test(entry.rawDescription.trim())) return false
    if (parsed.descriptions.length >= 2) return true
    return entry.amount != null || entry.quantity !== 1 || /\d/.test(entry.rawDescription)
  })
  if (ordered.length === 0 && parsed.amounts.length === 0) return ''

  const hasPresentationChange = ordered.some(
    (entry) => entry.description && entry.description !== entry.rawDescription,
  )

  const lines: string[] = [
    "PARSED COMMERCIAL EVIDENCE (deterministic parse of the user's own words, in order).",
  ]
  if (hasPresentationChange) {
    lines.push(
      "Wording marked \"presentation-only wording\" is capitalisation, unit notation or a spelling correction applied to the user's line. It is not a catalogue name, a verified specification or an approved change.",
    )
  }

  ordered.forEach((entry, index) => {
    const amount = entry.amount == null ? 'not supplied' : String(entry.amount)
    // The supplied words stay verbatim. A normalised variant is only shown
    // when it actually differs, and it is labelled as presentation only.
    const presentation =
      entry.description && entry.description !== entry.rawDescription
        ? ` | presentation-only wording: "${entry.description}"`
        : ''
    const unit = entry.unitPrice != null && entry.quantity > 1 ? ` | unit price: ${entry.unitPrice}` : ''
    lines.push(
      `${index + 1}. supplied: "${entry.rawDescription}" | quantity: ${entry.quantity} | amount: ${amount}${unit}${presentation}`,
    )
  })

  if (parsed.status === 'mismatch') {
    lines.push(
      `Amounts and descriptions do not line up (${parsed.descriptions.length} descriptions, ${parsed.amounts.length} standalone amounts). Do not guess the pairing: ask one focused question.`,
    )
  } else if (parsed.amounts.length > 0) {
    lines.push('The supplied amounts were matched to the descriptions in order.')
  }

  return lines.join('\n')
}

/**
 * Standardizes a list of line items deterministically.
 *
 * This is the pure normalisation helper. It is not applied to a proposal
 * payload: applying it there would change the draft before the user has seen
 * the recommendation. Production derives recommendations with
 * `buildCommercialRecommendations` and applies only what the user approved.
 */
export function standardizeCommercialItems<
  T extends { description: string; quantity: number; unit_price: number },
>(items: T[]): T[] {
  return items.map((item) => {
    const description = standardizeDescription(item.description)
    return description && description !== item.description ? { ...item, description } : item
  })
}

/** What the user decided about one recommended wording change. */
export type BoluCommercialDecision = 'pending' | 'accepted' | 'kept'

/**
 * One wording recommendation attached to a proposal.
 *
 * `original` is the exact wording the proposal carries. `recommendation` is the
 * exact replacement offered to the user. Both are shown before anything is
 * applied, and the applied text is always `recommendation` — never a fresh
 * rewrite of it.
 */
export interface BoluCommercialRecommendation {
  /** Stable within one proposal: one recommendation per line. */
  id: string
  /** Zero-based index in the proposal's item list. */
  itemIndex: number
  /** The wording the proposal carried when the recommendation was made. */
  original: string
  /** The exact replacement offered to the user. */
  recommendation: string
  /** Short, factual explanation of why the change is recommended. */
  reason: string
  decision: BoluCommercialDecision
  /** True only once Gate 1 approved this exact recommendation. */
  applied?: boolean
  /** True when the line changed after the recommendation was made. */
  invalidated?: boolean
}

function recommendationReason(original: string, recommendation: string): string | null {
  if (/²/.test(recommendation) && !/²/.test(original)) {
    return 'Writes the cross-section the supplied words already establish, in the standard unit notation.'
  }
  const words = (value: string) => value.toLowerCase().replace(/[^a-z0-9²]+/g, ' ').trim()
  if (words(original) === words(recommendation)) {
    return null
  }
  return 'Corrects a spelling or compound-word error in the supplied wording.'
}

/**
 * Detects meaningful wording improvements without changing anything.
 *
 * Capitalisation-only or spacing-only differences are skipped; only changes
 * that clarify unit notation or fix spelling/compound words are offered.
 */
export function buildCommercialRecommendations(
  items: Array<{ description: string }>,
): BoluCommercialRecommendation[] {
  const recommendations: BoluCommercialRecommendation[] = []
  ;(items ?? []).forEach((item, index) => {
    const original = String(item?.description ?? '')
    const recommendation = standardizeDescription(original)
    if (!recommendation || recommendation === original) return
    const reason = recommendationReason(original, recommendation)
    if (!reason) return
    recommendations.push({
      id: `line-${index + 1}`,
      itemIndex: index,
      original,
      recommendation,
      reason,
      decision: 'pending',
    })
  })
  return recommendations
}

/**
 * Records the user's decision on one recommendation.
 *
 * Returns null when the id is unknown, so a stale or foreign decision cannot
 * touch another line. A recommendation already applied by Gate 1 is immutable.
 */
export function decideCommercialRecommendation(
  recommendations: BoluCommercialRecommendation[],
  recommendationId: string,
  decision: 'accepted' | 'kept',
): BoluCommercialRecommendation[] | null {
  let found = false
  const next = (recommendations ?? []).map((entry) => {
    if (entry.id !== recommendationId) return entry
    if (entry.applied || entry.invalidated) return entry
    found = true
    return { ...entry, decision }
  })
  return found ? next : null
}

/**
 * Applies accepted recommendations to a line list.
 *
 * A line changes only when the user accepted that recommendation, the accepted
 * text is still exactly the recommendation derived from the original, and the
 * line still carries that original. A pending recommendation is never applied:
 * silence is not approval. A line that changed since the recommendation was
 * made invalidates it and keeps whatever wording it now has.
 */
export function applyApprovedCommercialRecommendations<T extends { description: string }>(
  items: T[],
  recommendations: BoluCommercialRecommendation[],
): { items: T[]; recommendations: BoluCommercialRecommendation[]; applied: string[] } {
  const list = recommendations ?? []
  const applied: string[] = []

  const nextItems = (items ?? []).map((item, index) => {
    const entry = list.find((candidate) => candidate.itemIndex === index)
    if (!entry) return item
    const current = String(item?.description ?? '')
    if (
      entry.decision !== 'accepted' ||
      current !== entry.original ||
      entry.recommendation !== standardizeDescription(entry.original)
    ) {
      return item
    }
    applied.push(entry.id)
    return { ...item, description: entry.recommendation }
  })

  const nextRecommendations = list.map((entry) => {
    const current = String(items?.[entry.itemIndex]?.description ?? '')
    if (current !== entry.original) {
      return { ...entry, applied: false, invalidated: true }
    }
    if (entry.decision === 'accepted') {
      return applied.includes(entry.id)
        ? { ...entry, applied: true }
        : { ...entry, applied: false, invalidated: true }
    }
    // Pending and kept recommendations never change the draft.
    return { ...entry, applied: false }
  })

  return { items: nextItems, recommendations: nextRecommendations, applied }
}

export interface CommercialSuggestionInput {
  items: Array<{ description: string; quantity: number; unit_price: number; unit?: string | null }>
  payment_terms?: string | null
  title?: string | null
  notes?: string | null
}

/**
 * Legacy stub retained for compatibility. Fixed suggestion rules were removed;
 * suggestions are now model-supplied per turn and empty by default.
 */
export function buildCommercialSuggestions(_input: CommercialSuggestionInput): string[] {
  return []
}
