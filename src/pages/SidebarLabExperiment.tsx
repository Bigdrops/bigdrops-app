/**
 * Sidebar Design Lab — isolated evaluation surface.
 *
 * DESIGN PROTOTYPE ONLY.
 *
 * Reached only at `/design-lab/sidebar-lab`, a route registered inside the
 * Design Lab block of `src/components/app/AppShell.tsx`. It renders its own
 * local sidebar and never mounts, wraps, or mutates the production shell
 * (`Layout` / `DesktopSidebar` / `MobileSidebar`). Removing this page, its
 * route entry, and `src/components/design-lab/sidebar-lab/` restores the
 * application exactly, with no other edits.
 *
 * It does not navigate. Choosing a nav item updates local state and the
 * sample content, so no production route, permission, or data path is touched.
 */

import * as React from 'react'
import { ArrowDownRight, ArrowRight, ArrowUpRight, Check, Info, Minus } from 'lucide-react'

import { cn } from '@/lib/utils'
import { ViewportStage, ViewportSwitcher } from '@/components/design-lab/viewport-stage'
import { useDesignLabViewport } from '@/lib/designLabViewports'
import { SidebarLab, findLabPage, type SidebarLabVariant } from '@/components/design-lab/sidebar-lab/SidebarLab'
import { LAB_PAGES, LAB_WORKSPACE } from '@/components/design-lab/sidebar-lab/lab-data'

/* -------------------------------------------------------------------------- */
/* Sample content area                                                        */
/* -------------------------------------------------------------------------- */

const SAMPLE_ROWS = [
  { ref: 'INV-2041', client: 'Leventis Logistics', amount: '₦482,000', status: 'Paid', tone: 'success' as const },
  { ref: 'INV-2038', client: 'Northgate Fabrication', amount: '₦1,240,500', status: 'Overdue', tone: 'danger' as const },
  { ref: 'INV-2035', client: 'Zaria Agro Supply', amount: '₦318,750', status: 'Sent', tone: 'info' as const },
  { ref: 'INV-2030', client: 'Pinnacle Electricals', amount: '₦96,400', status: 'Draft', tone: 'neutral' as const },
  { ref: 'INV-2027', client: 'Ojota Steel Works', amount: '₦2,105,000', status: 'Paid', tone: 'success' as const },
]

const TONE_CLASS: Record<'success' | 'danger' | 'info' | 'neutral', string> = {
  success: 'bg-[hsl(var(--bd-feedback-success-bg))] text-[hsl(var(--bd-feedback-success-text))] border-[hsl(var(--bd-feedback-success-border))]',
  danger: 'bg-[hsl(var(--bd-feedback-error-bg))] text-[hsl(var(--bd-feedback-error-text))] border-[hsl(var(--bd-feedback-error-border))]',
  info: 'bg-[hsl(var(--bd-feedback-info-bg))] text-[hsl(var(--bd-feedback-info-text))] border-[hsl(var(--bd-feedback-info-border))]',
  neutral: 'bg-[hsl(var(--bd-surface-muted))] text-[hsl(var(--bd-text-muted))] border-[hsl(var(--bd-border-strong))]',
}

function DeltaIcon({ tone }: { tone: 'up' | 'down' | 'flat' }) {
  if (tone === 'up') return <ArrowUpRight className="size-3.5" aria-hidden />
  if (tone === 'down') return <ArrowDownRight className="size-3.5" aria-hidden />
  return <Minus className="size-3.5" aria-hidden />
}

function SampleContent({ activeId }: { activeId: string }) {
  const page = findLabPage(activeId) ?? LAB_PAGES[0]
  const detail = page.detail

  return (
    <div className="min-w-0 flex-1">
      <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-4 p-4 md:p-6">
        {/* Page heading */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] font-[800] uppercase tracking-[0.18em] text-[hsl(var(--bd-text-muted))]">
              {detail.eyebrow}
            </div>
            <h1 className="mt-0.5 truncate text-[20px] font-[800] leading-tight tracking-[-0.02em] text-[hsl(var(--bd-text))]">
              {page.label}
            </h1>
            <p className="mt-1 max-w-[52ch] text-[12.5px] leading-relaxed text-[hsl(var(--bd-text-muted))]">
              {detail.description}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] px-2.5 py-1 text-[10px] font-[700] text-[hsl(var(--bd-text-muted))]">
            <Info className="size-3" aria-hidden />
            Sample data
          </span>
        </div>

        {/* Metric strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-[var(--bd-radius-lg)] border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] p-3.5">
            <div className="text-[10px] font-[800] uppercase tracking-[0.14em] text-[hsl(var(--bd-text-muted))]">
              {detail.metricLabel}
            </div>
            <div className="mt-1 text-[22px] font-[800] tabular-nums tracking-[-0.02em] text-[hsl(var(--bd-text))]">
              {detail.metricValue}
            </div>
            <div
              className={cn(
                'mt-1 inline-flex items-center gap-1 text-[11px] font-[700]',
                detail.metricTone === 'down'
                  ? 'text-[hsl(var(--bd-feedback-error-text))]'
                  : detail.metricTone === 'up'
                    ? 'text-[hsl(var(--bd-feedback-success-text))]'
                    : 'text-[hsl(var(--bd-text-muted))]',
              )}
            >
              <DeltaIcon tone={detail.metricTone} />
              {detail.metricDelta}
            </div>
          </div>

          {[
            { label: 'This month', value: '₦6.12M', delta: '+14.2%', tone: 'up' as const },
            { label: 'Collected', value: '₦3.44M', delta: '56% of billing', tone: 'flat' as const },
            { label: 'Avg. days to pay', value: '21', delta: '−3 days', tone: 'up' as const },
          ].map((card) => (
            <div
              key={card.label}
              className="rounded-[var(--bd-radius-lg)] border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] p-3.5"
            >
              <div className="text-[10px] font-[800] uppercase tracking-[0.14em] text-[hsl(var(--bd-text-muted))]">
                {card.label}
              </div>
              <div className="mt-1 text-[22px] font-[800] tabular-nums tracking-[-0.02em] text-[hsl(var(--bd-text))]">
                {card.value}
              </div>
              <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-[700] text-[hsl(var(--bd-text-muted))]">
                <DeltaIcon tone={card.tone} />
                {card.delta}
              </div>
            </div>
          ))}
        </div>

        {/* Table */}
        <div className="overflow-hidden rounded-[var(--bd-radius-lg)] border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))]">
          <div className="flex items-center justify-between gap-3 border-b border-[hsl(var(--bd-border-strong))] px-3.5 py-2.5">
            <h2 className="text-[12px] font-[800] uppercase tracking-[0.12em] text-[hsl(var(--bd-text))]">
              Recent records
            </h2>
            <span className="inline-flex items-center gap-1 text-[11px] font-[700] text-[hsl(var(--bd-text-muted))]">
              View all
              <ArrowRight className="size-3" aria-hidden />
            </span>
          </div>

          {/* Desktop / tablet: real table. Phone: stacked cards. */}
          <div className="hidden sm:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[hsl(var(--bd-border-strong))]">
                  {['Reference', 'Client', 'Amount', 'Status'].map((head) => (
                    <th
                      key={head}
                      scope="col"
                      className="px-3.5 py-2 text-[10px] font-[800] uppercase tracking-[0.12em] text-[hsl(var(--bd-text-muted))]"
                    >
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SAMPLE_ROWS.map((row) => (
                  <tr key={row.ref} className="border-b border-[hsl(var(--bd-border-strong))]/60 last:border-0">
                    <td className="px-3.5 py-2.5 text-[12px] font-[700] tabular-nums text-[hsl(var(--bd-text))]">
                      {row.ref}
                    </td>
                    <td className="px-3.5 py-2.5 text-[12px] font-[600] text-[hsl(var(--bd-text))]">
                      {row.client}
                    </td>
                    <td className="px-3.5 py-2.5 text-[12px] font-[700] tabular-nums text-[hsl(var(--bd-text))]">
                      {row.amount}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={cn(
                          'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-[800]',
                          TONE_CLASS[row.tone],
                        )}
                      >
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="divide-y divide-[hsl(var(--bd-border-strong))]/60 sm:hidden">
            {SAMPLE_ROWS.map((row) => (
              <li key={row.ref} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-[12px] font-[700] tabular-nums text-[hsl(var(--bd-text))]">{row.ref}</div>
                  <div className="truncate text-[11px] font-[600] text-[hsl(var(--bd-text-muted))]">{row.client}</div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="text-[12px] font-[700] tabular-nums text-[hsl(var(--bd-text))]">{row.amount}</span>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full border px-2 py-0.5 text-[9.5px] font-[800]',
                      TONE_CLASS[row.tone],
                    )}
                  >
                    {row.status}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-[10.5px] leading-relaxed text-[hsl(var(--bd-text-muted))]">
          Prototype surface. Every figure, client name, and status on this page is mock data
          generated for design review and is not read from the workspace database.
        </p>
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Page                                                                       */
/* -------------------------------------------------------------------------- */

export default function SidebarLabExperiment() {
  const { viewportId, viewport, setViewportId } = useDesignLabViewport()
  const [panelOpen, setPanelOpen] = React.useState(true)
  const [activeId, setActiveId] = React.useState('invoices')
  const [space, setSpace] = React.useState('clients')
  const [sheetOpen, setSheetOpen] = React.useState(false)

  // The prototype picks its variant from the simulated width, not from media
  // queries, so a Desktop preset renders the desktop sidebar even when the
  // host window is narrow. Thresholds follow the repository's documented tiers
  // (compact < 600, medium < 840 — `src/lib/native/foldAwareness.ts`).
  const variant: SidebarLabVariant =
    viewport.width === null
      ? 'desktop'
      : viewport.width < 600
        ? 'mobile'
        : viewport.width < 840
          ? 'tablet'
          : 'desktop'

  // Entering a phone-width preset must not leave a docked panel state around.
  React.useEffect(() => {
    if (variant === 'mobile') setSheetOpen(false)
  }, [variant])

  const isCompactHost = variant === 'mobile'

  return (
    <div className="min-h-dvh bg-[hsl(var(--bd-app-bg))]">
      {/* Review chrome — deliberately plain so it never competes with the
          sidebar being evaluated. `sticky` (not `fixed`) keeps it inside the
          simulated viewport. */}
      <div className="sticky top-0 z-30 border-b border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
          <div className="min-w-0">
            <div className="text-[9px] font-[800] uppercase tracking-[0.2em] text-[hsl(var(--bd-text-muted))]">
              Design Lab · Prototype
            </div>
            <div className="truncate text-[13px] font-[800] tracking-[-0.01em] text-[hsl(var(--bd-text))]">
              Sidebar — {viewport.label}
            </div>
          </div>

          <div className="ms-auto flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface-muted))] px-2 py-0.5 text-[10px] font-[800] uppercase tracking-[0.1em] text-[hsl(var(--bd-text-muted))]">
              {variant}
            </span>
            <ViewportSwitcher viewportId={viewportId} onSelect={setViewportId} />
          </div>
        </div>
      </div>

      <ViewportStage viewport={viewport}>
        <div className="flex h-[calc(100dvh-56px)] min-h-[560px] w-full overflow-hidden p-0 md:p-3">
          <div className="flex h-full w-full overflow-hidden rounded-none md:rounded-[16px]">
            {/* Sidebar under evaluation */}
            {isCompactHost ? (
              <div className="absolute left-3 top-3 z-50">
                <SidebarLab
                  variant={variant}
                  panelOpen={panelOpen}
                  onPanelOpenChange={setPanelOpen}
                  activeId={activeId}
                  onActiveChange={setActiveId}
                  space={space}
                  onSpaceChange={setSpace}
                  sheetOpen={sheetOpen}
                  onSheetOpenChange={setSheetOpen}
                />
              </div>
            ) : (
              <SidebarLab
                variant={variant}
                panelOpen={panelOpen}
                onPanelOpenChange={setPanelOpen}
                activeId={activeId}
                onActiveChange={setActiveId}
                space={space}
                onSpaceChange={setSpace}
                sheetOpen={sheetOpen}
                onSheetOpenChange={setSheetOpen}
                className="m-3 me-0 h-[calc(100%-24px)]"
              />
            )}

            {/* Sample content */}
            <div
              className={cn(
                'flex min-w-0 flex-1 flex-col overflow-y-auto bg-[hsl(var(--bd-app-bg))]',
                isCompactHost && 'pt-16',
              )}
            >
              <SampleContent activeId={activeId} />
            </div>
          </div>
        </div>
      </ViewportStage>

      {/* Keyboard hint for the reviewer. */}
      <div className="border-t border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] px-4 py-2">
        <p className="text-[10.5px] leading-relaxed text-[hsl(var(--bd-text-muted))]">
          <Check className="mr-1 inline size-3 align-middle" aria-hidden />
          Prototype only — production navigation is untouched. Try the rail, the group
          disclosures, the account menu, <kbd className="rounded border border-[hsl(var(--bd-border-strong))] px-1 font-mono text-[10px]">[</kbd>{' '}
          to hide the panel, and {LAB_WORKSPACE.company} in the footer.
        </p>
      </div>
    </div>
  )
}
