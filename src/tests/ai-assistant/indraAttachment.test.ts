/**
 * Android-only Indra attachment seam: synthetic table parsing, local handoff,
 * and Android gating. No client photos are committed.
 */
import { describe, expect, it, mock } from 'bun:test'

import { parseIndraScan, parseMarkdownTablesToRows } from '../../lib/ai-assistant/attachments/tableRows'
import {
  buildDocumentCreateProposal,
  summarizeProposalDraftItems,
  type BoluInvoiceCreatePayload,
} from '../../lib/ai-assistant/bolu-operations'

let android = false
let pdfCalls = 0
const progress: string[] = []
const nativeCalls: string[] = []

mock.module('@/lib/native/capacitor', () => ({
  isAndroidNative: () => android,
  isNativePlatform: () => android,
}))
mock.module('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => (android ? 'android' : 'web') },
  registerPlugin: () => ({
    scanImage: async (args: { jobId: string }) => {
      nativeCalls.push(`scan:${args.jobId}`)
      return { htmlTables: [], markdown: '' }
    },
    cancel: async (args: { jobId: string }) => {
      nativeCalls.push(`cancel:${args.jobId}`)
    },
  }),
}))
mock.module('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: {
    writeFile: async () => undefined,
    getUri: async () => ({ uri: 'file:///cache/indra.jpg' }),
    deleteFile: async () => undefined,
  },
}))

function fixtureTable(): string {
  const header = '<tr><th>SL</th><th>Description</th><th>QTY</th><th>UOM</th><th>Unit Price</th><th>Amount</th></tr>'
  const rows: string[] = []
  for (let index = 1; index <= 44; index += 1) {
    if (index === 1) {
      rows.push(`<tr><td>1</td><td>60kVA genset 50mm 2.5mm cable</td><td colspan="2">Rolls 5</td><td></td><td></td></tr>`)
    } else if (index === 7) {
      rows.push(`<tr><td>7</td><td>Oxygen cutting outfit</td><td colspan="2">set SETS 4</td><td></td><td></td></tr>`)
    } else {
      rows.push(`<tr><td>${index}</td><td>Synthetic item ${index}</td><td>2</td><td>NOS</td><td></td><td></td></tr>`)
    }
  }
  // A spanned header and a wrapped description exercise rowspan/colspan expansion.
  return `<table>${header}${rows.slice(0, 27).join('')}</table><table>${header}${rows.slice(27).join('')}</table>`
}

describe('Indra HTML table -> rows', () => {
  it('expands spans, keeps 44 rows, flags combined cells and never reads spec tokens as quantities', () => {
    const rows = parseIndraScan([fixtureTable()])
    expect(rows.length).toBe(44)
    expect(rows.map((row) => row.sl)).toEqual(Array.from({ length: 44 }, (_, index) => index + 1))

    const first = rows.find((row) => row.sl === 1)!
    expect(first.quantity).toBe(5)
    expect(first.unit).toBe('Rolls')
    expect(first.rawCell).toBe('Rolls 5')
    expect(first.needsReview).toBe(true)

    const seventh = rows.find((row) => row.sl === 7)!
    expect(seventh.quantity).toBe(4)
    expect(seventh.rawCell).toBe('set SETS 4')
    expect(seventh.needsReview).toBe(true)

    const normal = rows.find((row) => row.sl === 12)!
    expect(normal.quantity).toBe(2)
    expect(normal.unit).toBe('NOS')
    expect(normal.needsReview).toBe(false)

    for (const row of rows) {
      expect(row.unitPrice).toBeNull()
      expect(row.amount).toBeNull()
    }
  })

  it('keeps a null price as missing_price and blocks Gate 1', () => {
    const rows = parseIndraScan([fixtureTable()]).slice(0, 3)
    const items = rows.map((row) => ({
      description: row.description,
      quantity: row.quantity ?? 0,
      unit: row.unit ?? undefined,
      unit_price: row.unitPrice ?? 0,
      pricingStatus: row.unitPrice == null ? 'missing_price' : 'priced',
    })) as unknown as BoluInvoiceCreatePayload['items']
    const proposal = buildDocumentCreateProposal('invoice', {
      client_name: '',
      title: null,
      items,
    } as unknown as BoluInvoiceCreatePayload)
    const summary = summarizeProposalDraftItems(proposal)
    expect(summary.pricedItems.length).toBe(0)
    expect(summary.missingPriceItems.length).toBe(3)
    expect(summary.isGate1Ready).toBe(false)
  })
})

function fixtureMarkdown(): string {
  const header = '| SL | Description | QTY | UOM | Unit Price | Amount |\n| --- | --- | --- | --- | --- | --- |'
  const rows: string[] = []
  for (let index = 1; index <= 44; index += 1) {
    if (index === 1) {
      rows.push('| 1 | 60kVA genset 50mm 2.5mm cable | Rolls 5 | | | |')
    } else if (index === 7) {
      rows.push('| 7 | Oxygen cutting outfit | set SETS 4 | | | |')
    } else {
      rows.push(`| ${index} | Synthetic item ${index} | 2 | NOS | | |`)
    }
  }
  return `${header}\n${rows.slice(0, 27).join('\n')}\n\nPage 2\n\n${header}\n${rows.slice(27).join('\n')}`
}

describe('Indra Markdown pipe tables -> rows', () => {
  it('parses 27 + 17 pipe rows into 44 rows with combined-cell review flags and null money', () => {
    const rows = parseIndraScan([], fixtureMarkdown())
    expect(rows.length).toBe(44)
    expect(rows.map((row) => row.sl)).toEqual(Array.from({ length: 44 }, (_, index) => index + 1))

    const first = rows.find((row) => row.sl === 1)!
    expect(first.quantity).toBe(5)
    expect(first.unit).toBe('Rolls')
    expect(first.rawCell).toBe('Rolls 5')
    expect(first.needsReview).toBe(true)

    const seventh = rows.find((row) => row.sl === 7)!
    expect(seventh.quantity).toBe(4)
    expect(seventh.unit).toBe('SETS')
    expect(seventh.rawCell).toBe('set SETS 4')
    expect(seventh.needsReview).toBe(true)

    const normal = rows.find((row) => row.sl === 12)!
    expect(normal.quantity).toBe(2)
    expect(normal.unit).toBe('NOS')
    expect(normal.needsReview).toBe(false)

    for (const row of rows) {
      expect(row.unitPrice).toBeNull()
      expect(row.amount).toBeNull()
    }
  })

  it('never reads specification tokens as quantities in pipe cells', () => {
    const markdown = [
      '| SL | Description | QTY | UOM | Unit Price | Amount |',
      '| --- | --- | --- | --- | --- | --- |',
      '| 1 | Cable | 2.5mm | | | |',
      '| 2 | Genset | 60kVA | | | |',
      '| 3 | Pipe | 50mm | | | |',
      '| 4 | Genset 60kVA 50mm 2.5mm cable | 2 | NOS | | |',
      '| 5 | Valve \\| 2in | 1 | NOS | | |',
    ].join('\n')
    const rows = parseMarkdownTablesToRows(markdown)
    expect(rows.length).toBe(5)
    for (const row of rows.slice(0, 3)) {
      expect(row.quantity).toBeNull()
      expect(row.rawCell).toBe('')
      expect(row.needsReview).toBe(true)
    }
    expect(rows[3].quantity).toBe(2)
    expect(rows[3].unit).toBe('NOS')
    expect(rows[4].description).toBe('Valve | 2in')
  })

  it('maps quantity, unit and price columns when the description header is Material', () => {
    const markdown = [
      '| Item | Material | Quantity | UOM | Unit Price | Total |',
      '| --- | --- | --- | --- | --- | --- |',
      '| 1 | Genset 60kVA | 2 | NOS | ₦1,500 | ₦3,000 |',
    ].join('\n')
    const rows = parseMarkdownTablesToRows(markdown)
    expect(rows.length).toBe(1)
    expect(rows[0]).toMatchObject({
      sl: 1,
      description: 'Genset 60kVA',
      quantity: 2,
      unit: 'NOS',
      unitPrice: 1500,
      amount: 3000,
      needsReview: false,
    })
  })
})

describe('Android-only bridge', () => {
  it('rejects on web and rejects PDFs on Android with local copy', async () => {
    android = false
    const { indraBridge } = await import('../../lib/ai-assistant/attachments/indraBridge')
    await expect(
      indraBridge.scan(new File(['x'], 'photo.jpg', { type: 'image/jpeg' })),
    ).rejects.toThrow(/Android only/)

    android = true
    await expect(
      indraBridge.scan(new File(['x'], 'quote.pdf', { type: 'application/pdf' })),
    ).rejects.toThrow('PDF reading is not supported on device yet.')

    progress.length = 0
    nativeCalls.length = 0
    await indraBridge.scan(new File(['x'], 'photo.jpg', { type: 'image/jpeg' }), {
      onProgress: (message) => progress.push(message),
    })
    expect(progress).toEqual(['Loading reader…', 'Reading on device…'])
    expect(nativeCalls.some((call) => call.startsWith('scan:'))).toBe(true)
  })
})
