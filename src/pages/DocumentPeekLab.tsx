/**
 * Document Peek — Design Lab experiment.
 *
 * DESIGN PROTOTYPE ONLY.
 *
 * Reached only at `/design-lab/document-peek`, a route registered inside the
 * Design Lab block of `src/components/app/AppShell.tsx`. It evaluates two
 * long-press preview designs against real production list rows
 * (`ModuleRowCard`) and mock documents. It never mounts a production list
 * page, never reads the workspace database, and never navigates.
 *
 * Removing this page, its route entry, its `DESIGN_LAB_PREVIEWS` entry, and
 * `src/components/design-lab/document-peek-lab/` restores the application
 * exactly, with no other edits.
 */

import * as React from 'react'
import { Check, Info, Search, Sparkles } from 'lucide-react'

import { cn } from '@/lib/utils'
import ModuleRowCard from '@/components/layout/ModuleRowCard'
import { ViewportStage, ViewportSwitcher } from '@/components/design-lab/viewport-stage'
import { useDesignLabViewport } from '@/lib/designLabViewports'
import {
  PEEK_DOCUMENTS,
  PEEK_TONE_CLASS,
  formatNaira,
  type PeekDocument,
} from '@/components/design-lab/document-peek-lab/peek-data'
import { useRowPeek } from '@/components/design-lab/document-peek-lab/use-row-peek'
import { PeekAnchoredCard } from '@/components/design-lab/document-peek-lab/PeekAnchoredCard'
import { PeekBottomSheet } from '@/components/design-lab/document-peek-lab/PeekBottomSheet'
import '@/components/design-lab/document-peek-lab/document-peek-lab.css'

type PeekVariant = 'anchored' | 'sheet'

const VARIANTS: Array<{ id: PeekVariant; label: string; hint: string }> = [
  {
    id: 'anchored',
    label: 'A · Anchored card',
    hint: 'Card below the held row, three items, tap to open. PRD 18 anatomy.',
  },
  {
    id: 'sheet',
    label: 'B · Peek sheet',
    hint: 'Bottom sheet, five items, client line and total action. ReUI drawer anatomy.',
  },
]

export default function DocumentPeekLab() {
  const { viewportId, viewport, setViewportId } = useDesignLabViewport('mobile')
  const [variant, setVariant] = React.useState<PeekVariant>('anchored')
  const [opened, setOpened] = React.useState<PeekDocument | null>(null)

  const listRef = React.useRef<HTMLDivElement | null>(null)
  const peek = useRowPeek(listRef)

  // The review chrome is sticky and its height changes when the viewport
  // switcher wraps on a narrow host. Measuring it lets the simulated device
  // frame exactly fill the rest of the screen, so a bottom sheet sits on the
  // visible bottom edge rather than a chrome-height below it.
  const chromeRef = React.useRef<HTMLDivElement | null>(null)
  const [chromeHeight, setChromeHeight] = React.useState(0)

  React.useLayoutEffect(() => {
    const node = chromeRef.current
    if (!node) return
    const update = () => setChromeHeight(node.offsetHeight)
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const activeDocument = PEEK_DOCUMENTS.find((doc) => doc.id === peek.openId) ?? null
  const activeVariant = VARIANTS.find((entry) => entry.id === variant) ?? VARIANTS[0]

  React.useEffect(() => {
    if (!peek.openId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') peek.dismiss()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [peek.openId, peek.dismiss])

  const openDocument = (document: PeekDocument) => {
    peek.dismiss()
    setOpened(document)
  }

  return (
    <div className="min-h-dvh bg-[hsl(var(--bd-app-bg))] text-[hsl(var(--bd-text))]">
      {/* Review chrome — deliberately plain so it never competes with the
          surfaces being evaluated. */}
      <div
        ref={chromeRef}
        className="sticky top-0 z-40 border-b border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))]"
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 sm:px-4">
          <div className="min-w-0">
            <div className="text-[9px] font-[800] uppercase tracking-[0.2em] text-[hsl(var(--bd-text-muted))]">
              Design Lab · Prototype
            </div>
            <div className="truncate text-[13px] font-[800] tracking-[-0.01em]">
              Document Peek — {viewport.label}
            </div>
          </div>

          <div className="ms-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (peek.openId) peek.dismiss()
                else peek.peekRow(PEEK_DOCUMENTS[0].id)
              }}
              className="inline-flex h-[30px] items-center gap-1.5 rounded-[10px] border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] px-2.5 text-[11px] font-[700] outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--bd-focus-ring))]"
            >
              <Sparkles className="size-3" aria-hidden />
              {peek.openId ? 'Close peek' : 'Peek first row'}
            </button>
            <ViewportSwitcher viewportId={viewportId} onSelect={setViewportId} />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-3 pb-2.5 sm:px-4">
          <div
            role="group"
            aria-label="Peek design"
            className="inline-flex rounded-[10px] border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface-muted))] p-0.5"
          >
            {VARIANTS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                aria-pressed={entry.id === variant}
                onClick={() => {
                  peek.dismiss()
                  setVariant(entry.id)
                }}
                className={cn(
                  'inline-flex h-[26px] items-center rounded-[8px] px-2.5 text-[11px] font-[700] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[hsl(var(--bd-focus-ring))]',
                  entry.id === variant
                    ? 'bg-[hsl(var(--bd-surface))] text-[hsl(var(--bd-text))] shadow-sm'
                    : 'text-[hsl(var(--bd-text-muted))]',
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>
          <p className="min-w-0 flex-1 truncate text-[10.5px] font-[600] text-[hsl(var(--bd-text-muted))]">
            {activeVariant.hint}
          </p>
        </div>
      </div>

      <div
        className="peek-stage-fit"
        style={{ '--peek-chrome-h': `${chromeHeight}px` } as React.CSSProperties}
      >
        <ViewportStage viewport={viewport}>
          {/* A device frame, not a document: it fills the space left under the
              chrome, keeps its own height, and scrolls only its list — so the
              peek surfaces are never waiting below the fold. */}
          <div className="peek-device relative flex w-full flex-col bg-[hsl(var(--bd-app-bg))]">
          {/* Mock list page header */}
          <div className="shrink-0 border-b border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] px-4 pb-3 pt-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[9px] font-[800] uppercase tracking-[0.18em] text-[hsl(var(--bd-text-muted))]">
                  Sales
                </div>
                <h1 className="mt-0.5 truncate text-[20px] font-[800] leading-tight tracking-[-0.02em]">
                  Quotations
                </h1>
                <p className="mt-0.5 text-[11px] font-[600] text-[hsl(var(--bd-text-muted))]">
                  3 results for “piusi”
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[hsl(var(--bd-border-strong))] px-2 py-1 text-[10px] font-[700] text-[hsl(var(--bd-text-muted))]">
                <Info className="size-3" aria-hidden />
                Sample data
              </span>
            </div>

            <div className="mt-2.5 flex h-9 items-center gap-2 rounded-[var(--bd-radius-lg)] border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface-muted))] px-2.5 text-[12px] font-[600] text-[hsl(var(--bd-text-muted))]">
              <Search className="size-3.5" aria-hidden />
              piusi
            </div>

            {opened && (
              <div className="mt-2 flex items-center gap-1.5 rounded-[var(--bd-radius-md)] bg-[hsl(var(--bd-feedback-success-bg))] px-2 py-1.5 text-[10.5px] font-[700] text-[hsl(var(--bd-feedback-success-text))]">
                <Check className="size-3" aria-hidden />
                Tap opened {opened.number} — normal single-tap behaviour is unchanged.
                <button
                  type="button"
                  onClick={() => setOpened(null)}
                  className="ms-auto text-[10px] font-[800] underline"
                >
                  Clear
                </button>
              </div>
            )}
          </div>

          {/* Rows under evaluation */}
          <div
            ref={listRef}
            onScroll={peek.dismiss}
            className="relative min-h-0 flex-1 overflow-y-auto px-3 py-3"
          >
            <div className="flex flex-col gap-2">
              {PEEK_DOCUMENTS.map((document, index) => (
                <div
                  key={document.id}
                  data-peek-id={document.id}
                  {...peek.bind(document.id)}
                  className="peek-hold-target"
                >
                  <ModuleRowCard
                    index={index}
                    title={document.number}
                    subtitle={document.title}
                    tertiary={document.client}
                    amount={formatNaira(document.amount)}
                    statusLabel={document.status}
                    statusClassName={cn('border', PEEK_TONE_CLASS[document.tone])}
                    actionAriaLabel={`Actions for ${document.number}`}
                    onClick={() => openDocument(document)}
                    onActionClick={() => setOpened(document)}
                  />
                </div>
              ))}
            </div>

            <p className="mt-3 text-[10px] leading-relaxed text-[hsl(var(--bd-text-muted))]">
              Hold a row for 460 ms to open the peek, or use “Peek first row”. Scroll cancels the
              hold; Escape or a tap outside dismisses. All figures are mock data.
            </p>

            {variant === 'anchored' && activeDocument && (
              <>
                <div
                  className="absolute inset-0 z-10"
                  onClick={peek.dismiss}
                  aria-hidden="true"
                />
                {peek.anchor && (
                  <div
                    className="absolute z-20"
                    style={{ top: peek.anchor.top, left: peek.anchor.left }}
                  >
                    <PeekAnchoredCard
                      document={activeDocument}
                      onOpen={() => openDocument(activeDocument)}
                      onDismiss={peek.dismiss}
                    />
                  </div>
                )}
              </>
            )}
          </div>

          {variant === 'sheet' && activeDocument && (
            <PeekBottomSheet
              document={activeDocument}
              onOpen={() => openDocument(activeDocument)}
              onDismiss={peek.dismiss}
            />
          )}
          </div>
        </ViewportStage>
      </div>

      {/* Design notes, so a review compares intent rather than only looks. */}
      <div className="border-t border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] px-4 py-3">
        <div className="mx-auto grid max-w-[960px] gap-3 sm:grid-cols-2">
          {[
            {
              title: 'A · Anchored peek card',
              body: 'Anchored to the held row, 320 px, 16 px radius, three line items plus “+N more”, total in primary. ReUI hover-card surface, Water-melon compact rows, PRD 18 measurements and 200 ms entrance.',
              meta: 'Closest to PRD 18 · desktop and tablet',
            },
            {
              title: 'B · Peek sheet',
              body: 'Bottom sheet at 62 vh with grab handle, five line items, client line, big total and an explicit “Open” action. ReUI drawer anatomy, Water-melon density, Kinetics glide entrance.',
              meta: 'Thumb-first · phone and fold',
            },
          ].map((note) => (
            <div
              key={note.title}
              className={cn(
                'rounded-[var(--bd-radius-lg)] border p-3',
                note.title.startsWith(variant === 'anchored' ? 'A' : 'B')
                  ? 'border-[hsl(var(--bd-focus-ring))] bg-[hsl(var(--bd-surface-muted))]'
                  : 'border-[hsl(var(--bd-border-strong))]',
              )}
            >
              <div className="text-[11.5px] font-[800]">{note.title}</div>
              <p className="mt-1 text-[10.5px] leading-relaxed text-[hsl(var(--bd-text-muted))]">{note.body}</p>
              <div className="mt-1.5 text-[9.5px] font-[800] uppercase tracking-[0.12em] text-[hsl(var(--bd-text-muted))]">
                {note.meta}
              </div>
            </div>
          ))}
        </div>
        <p className="mx-auto mt-3 max-w-[960px] text-[10px] leading-relaxed text-[hsl(var(--bd-text-muted))]">
          Prototype only. Nothing here is wired into a production list page, and the final trigger is
          the native Android long-press bridge in PRD 18 — not this lab’s pointer gesture.
        </p>
      </div>
    </div>
  )
}
