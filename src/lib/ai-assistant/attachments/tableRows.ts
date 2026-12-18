/**
 * HTML / Markdown table -> editable Bolu rows.
 *
 * Deterministic and local: never computes amounts, never invents prices, and
 * keeps the original cell text whenever a heuristic splits a combined cell.
 */

export interface IndraTableRow {
  sl: number
  description: string
  quantity: number | null
  unit: string | null
  unitPrice: number | null
  amount: number | null
  rawCell: string
  confidence: number
  needsReview: boolean
}

type Cell = { text: string; colspan: number; rowspan: number }

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/<[^>]*>/g, '')
}

function parseSpan(attrs: string, key: string): number {
  const match = attrs.match(new RegExp(`${key}\\s*=\\s*["']?(\\d+)`, 'i'))
  const value = match ? Number(match[1]) : 1
  return Number.isFinite(value) && value > 0 ? value : 1
}

function parseTables(html: string): string[][][] {
  const tables: string[][][] = []
  for (const tableMatch of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const grid: string[][] = []
    const occupied = new Set<string>()
    for (const rowMatch of tableMatch[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells: Cell[] = []
      for (const cellMatch of rowMatch[1].matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
        cells.push({
          text: decodeEntities(cellMatch[2]).replace(/\s+/g, ' ').trim(),
          colspan: parseSpan(cellMatch[1], 'colspan'),
          rowspan: parseSpan(cellMatch[1], 'rowspan'),
        })
      }
      const rowIndex = grid.length
      let column = 0
      for (const cell of cells) {
        while (occupied.has(`${rowIndex}:${column}`)) column += 1
        for (let dr = 0; dr < cell.rowspan; dr += 1) {
          const target = rowIndex + dr
          while (grid.length <= target) grid.push([])
          for (let dc = 0; dc < cell.colspan; dc += 1) {
            const ci = column + dc
            while (grid[target].length <= ci) grid[target].push('')
            grid[target][ci] = cell.text
            if (dr > 0) occupied.add(`${target}:${ci}`)
          }
        }
        column += cell.colspan
      }
    }
    if (grid.length > 0) tables.push(grid)
  }
  return tables
}

/** Split only "Unit 5" / "set SETS 4" style cells. Spec tokens never match. */
function splitCombinedCell(raw: string): { unit: string | null; quantity: number | null; split: boolean } {
  const match = raw.match(/^([A-Za-z][A-Za-z .&/-]*?)\s+(\d+(?:\.\d+)?)$/)
  if (!match) return { unit: null, quantity: null, split: false }
  const left = match[1].trim()
  // Reject anything that looks like a size/specification token.
  if (/\d/.test(left) || /\d/.test(raw.replace(match[2], ''))) {
    return { unit: null, quantity: null, split: false }
  }
  const unit = left.split(/\s+/).pop() ?? null
  const quantity = Number(match[2])
  return { unit, quantity: Number.isFinite(quantity) ? quantity : null, split: true }
}

function parseNumber(value: string | undefined): number | null {
  if (!value) return null
  const cleaned = value.replace(/[₦N,\s]/g, '')
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null
  const number = Number(cleaned)
  return Number.isFinite(number) ? number : null
}

function findColumn(header: string[], names: RegExp[]): number {
  return header.findIndex((cell) => names.some((name) => name.test(cell.toLowerCase())))
}

function splitPipeRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
  const cells: string[] = []
  let current = ''
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index]
    if (char === '\\' && trimmed[index + 1] === '|') {
      current += '|'
      index += 1
      continue
    }
    if (char === '|') {
      cells.push(current)
      current = ''
      continue
    }
    current += char
  }
  cells.push(current)
  return cells.map((cell) => decodeEntities(cell).replace(/\s+/g, ' ').trim())
}

function isMarkdownSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')))
}

function parseMarkdownTables(markdown: string): string[][][] {
  const tables: string[][][] = []
  let grid: string[][] = []
  const flush = () => {
    if (grid.length > 0) tables.push(grid)
    grid = []
  }
  for (const line of markdown.split(/\r?\n/)) {
    if (!line.includes('|')) {
      flush()
      continue
    }
    const cells = splitPipeRow(line)
    if (isMarkdownSeparatorRow(cells)) continue
    grid.push(cells)
  }
  flush()
  return tables
}

function parseGrids(grids: string[][][]): IndraTableRow[] {
  const rows: IndraTableRow[] = []
  for (const grid of grids) {
    const headerIndex = grid.findIndex((row) =>
      row.some((cell) => /\b(s\/?no|sl|item)\b/i.test(cell)) &&
      row.some((cell) => /(description|material)/i.test(cell)),
    )
    const header = headerIndex >= 0 ? grid[headerIndex] : []
    const slColumn = findColumn(header, [/\b(s\/?no|sl|item)\b/])
    const descriptionColumn = findColumn(header, [/description/, /material/])
    const qtyColumn = findColumn(header, [/\bqty\b/, /quantity/])
    const unitColumn = findColumn(header, [/\buom\b/, /^unit$/])
    const priceColumn = findColumn(header, [/unit\s*price/, /price/])
    const amountColumn = findColumn(header, [/^amount/, /total/])

    for (let rowIndex = headerIndex + 1; rowIndex < grid.length; rowIndex += 1) {
      const cells = grid[rowIndex]
      const rawSl = slColumn >= 0 ? (cells[slColumn] ?? '') : (cells[0] ?? '')
      const sl = parseNumber(rawSl)
      if (sl === null) continue
      const description = descriptionColumn >= 0 ? (cells[descriptionColumn] ?? '') : (cells[1] ?? '')
      const rawQty = qtyColumn >= 0 ? (cells[qtyColumn] ?? '') : ''
      const rawUnit = unitColumn >= 0 ? (cells[unitColumn] ?? '') : ''
      const combined = splitCombinedCell(rawQty || rawUnit)
      const quantity = combined.split
        ? combined.quantity
        : parseNumber(rawQty ?? undefined)
      const unit = combined.split
        ? combined.unit
        : (rawUnit.trim() || null)

      let needsReview = combined.split
      if (quantity === null || !Number.isInteger(quantity) || quantity <= 0) needsReview = true
      if (!unit) needsReview = true

      rows.push({
        sl,
        description: description.trim(),
        quantity,
        unit,
        unitPrice: parseNumber(priceColumn >= 0 ? cells[priceColumn] : undefined),
        amount: parseNumber(amountColumn >= 0 ? cells[amountColumn] : undefined),
        rawCell: combined.split ? (rawQty || rawUnit) : '',
        confidence: combined.split ? 0.5 : 1,
        needsReview,
      })
    }
  }
  return rows
}

export function parseIndraTables(html: string): IndraTableRow[] {
  return parseGrids(parseTables(html))
}

export function parseMarkdownTablesToRows(markdown: string): IndraTableRow[] {
  return parseGrids(parseMarkdownTables(markdown))
}

export function parseIndraScan(htmlTables: string[], markdown = ''): IndraTableRow[] {
  return parseGrids([
    ...htmlTables.flatMap((table) => parseTables(table)),
    ...parseMarkdownTables(markdown),
  ])
}
