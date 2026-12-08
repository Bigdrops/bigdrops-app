/**
 * Sample data for the Document Peek design lab.
 *
 * DESIGN PROTOTYPE ONLY. Every client, reference, and figure here is mock data
 * for design review and is never read from the workspace database.
 */

export type PeekTone = 'success' | 'danger' | 'info' | 'neutral'

export interface PeekLineItem {
  id: string
  description: string
  quantity: number
  unitPrice: number
  amount: number
}

export interface PeekDocument {
  id: string
  number: string
  kind: string
  title: string
  client: string
  status: string
  tone: PeekTone
  amount: number
  items: PeekLineItem[]
}

/** Status pill colours, matching the production feedback tokens. */
export const PEEK_TONE_CLASS: Record<PeekTone, string> = {
  success:
    'bg-[hsl(var(--bd-feedback-success-bg))] text-[hsl(var(--bd-feedback-success-text))] border-[hsl(var(--bd-feedback-success-border))]',
  danger:
    'bg-[hsl(var(--bd-feedback-error-bg))] text-[hsl(var(--bd-feedback-error-text))] border-[hsl(var(--bd-feedback-error-border))]',
  info: 'bg-[hsl(var(--bd-feedback-info-bg))] text-[hsl(var(--bd-feedback-info-text))] border-[hsl(var(--bd-feedback-info-border))]',
  neutral:
    'bg-[hsl(var(--bd-surface-muted))] text-[hsl(var(--bd-text-muted))] border-[hsl(var(--bd-border-strong))]',
}

export function formatNaira(value: number): string {
  return `₦${value.toLocaleString('en-NG', { maximumFractionDigits: 0 })}`
}

export const PEEK_DOCUMENTS: PeekDocument[] = [
  {
    id: 'quo-0148',
    number: 'QUO-2026-0148',
    kind: 'Quotation',
    title: 'Piusi Panther 56 pump supply',
    client: 'Leventis Logistics Ltd',
    status: 'Sent',
    tone: 'info',
    amount: 1_842_500,
    items: [
      {
        id: 'i1',
        description: 'Piusi Panther 56 diesel transfer pump',
        quantity: 2,
        unitPrice: 412_500,
        amount: 825_000,
      },
      {
        id: 'i2',
        description: 'Piusi K33 inline flow meter',
        quantity: 2,
        unitPrice: 268_750,
        amount: 537_500,
      },
      {
        id: 'i3',
        description: '1" reinforced delivery hose (8 m)',
        quantity: 1,
        unitPrice: 96_000,
        amount: 96_000,
      },
      {
        id: 'i4',
        description: 'Brass suction strainer',
        quantity: 2,
        unitPrice: 44_000,
        amount: 88_000,
      },
      {
        id: 'i5',
        description: 'Calibration certificate',
        quantity: 1,
        unitPrice: 45_000,
        amount: 45_000,
      },
      {
        id: 'i6',
        description: 'Installation & commissioning',
        quantity: 1,
        unitPrice: 251_000,
        amount: 251_000,
      },
    ],
  },
  {
    id: 'quo-0142',
    number: 'QUO-2026-0142',
    kind: 'Quotation',
    title: 'Piusi K33 meter + fittings',
    client: 'Northgate Fabrication',
    status: 'Accepted',
    tone: 'success',
    amount: 684_750,
    items: [
      {
        id: 'i1',
        description: 'Piusi K33 inline flow meter',
        quantity: 1,
        unitPrice: 268_750,
        amount: 268_750,
      },
      {
        id: 'i2',
        description: 'Piusi A80 automatic nozzle',
        quantity: 2,
        unitPrice: 118_000,
        amount: 236_000,
      },
      {
        id: 'i3',
        description: 'Swivel joint + hose tail',
        quantity: 2,
        unitPrice: 65_000,
        amount: 130_000,
      },
      {
        id: 'i4',
        description: 'Delivery to Abuja yard',
        quantity: 1,
        unitPrice: 50_000,
        amount: 50_000,
      },
    ],
  },
  {
    id: 'quo-0129',
    number: 'QUO-2026-0129',
    kind: 'Quotation',
    title: 'Piusi dispensing kit — Zaria depot',
    client: 'Zaria Agro Supply',
    status: 'Draft',
    tone: 'neutral',
    amount: 2_405_000,
    items: [
      {
        id: 'i1',
        description: 'Piusi Cube 70 MC dispensing unit',
        quantity: 2,
        unitPrice: 685_000,
        amount: 1_370_000,
      },
      {
        id: 'i2',
        description: 'Piusi Cube 56 MC dispensing unit',
        quantity: 2,
        unitPrice: 468_000,
        amount: 936_000,
      },
      {
        id: 'i3',
        description: 'Anti-static hose kit',
        quantity: 2,
        unitPrice: 34_500,
        amount: 69_000,
      },
      {
        id: 'i4',
        description: 'Freight to Zaria depot',
        quantity: 1,
        unitPrice: 30_000,
        amount: 30_000,
      },
    ],
  },
]
