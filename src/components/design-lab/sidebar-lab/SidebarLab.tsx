/**
 * Sidebar Design Lab — the prototype sidebar.
 *
 * DESIGN PROTOTYPE ONLY. It is mounted exclusively by
 * `src/pages/SidebarLabExperiment.tsx` on a Design Lab route. It does not
 * import, wrap, or modify `src/components/layout/DesktopSidebar.tsx` or
 * `MobileSidebar.tsx`, and it never calls the router.
 *
 * Architectural reference: Panelo UI `ResourceSidebar` (registry item
 * `sidebars-3-base`, MIT). The rail + panel split, the overlay/docked
 * switching, the `inert`-while-closed panel, the Escape / outside-click /
 * "[" shortcuts, and the `aria-current` row convention are modelled on that
 * source. Everything here is independently implemented:
 *
 *  - Panelo targets Tailwind v4 and Base UI. This file is Tailwind 3.4 and
 *    Radix, per this repository's stack.
 *  - Panelo hardcodes its own palette. This file reads BOUXRE's `--bd-*`
 *    token bridge, so the prototype inherits the workspace theme.
 *  - Panelo ships a resizable, draggable edge. That is omitted here: it is a
 *    library affordance, not something this evaluation needs, and dropping it
 *    removes a pointer-capture surface from a review build.
 *
 * Deliberate additions for the four-viewport standard: a collapsed icon-only
 * mode for tablet, larger touch targets and a grouping compromise on phones.
 */

import * as React from 'react'
import { Building2, ChevronsUpDown, LogOut, PanelLeft, PanelLeftOpen, Plus } from 'lucide-react'

import { cn } from '@/lib/utils'
import { BxLogo } from '@/components/layout/bx-logo'
import {
  LAB_ACCOUNT_ACTIONS,
  LAB_GROUPS,
  LAB_MORE_GROUPS,
  LAB_PAGES,
  LAB_RAIL_FOOTER,
  LAB_RAIL_GROUPS,
  LAB_SECTIONS,
  LAB_WORKSPACE,
  type LabPage,
} from './lab-data'
import { FOCUS_RING, GLIDE } from './primitives'
import { NavGroup, PageRow, RailButton, SectionRow } from './rows'

export type SidebarLabVariant = 'desktop' | 'tablet' | 'mobile'

export interface SidebarLabProps {
  /** `desktop` docks a panel; `tablet` starts icon-only; `mobile` is a sheet. */
  variant: SidebarLabVariant
  /** Panel visibility (desktop/tablet). Controlled by the page. */
  panelOpen: boolean
  onPanelOpenChange: (open: boolean) => void
  /** Active page id. */
  activeId: string
  onActiveChange: (id: string) => void
  /** Which rail space is selected. */
  space: string
  onSpaceChange: (id: string) => void
  /** Mobile sheet open state. */
  sheetOpen: boolean
  onSheetOpenChange: (open: boolean) => void
  className?: string
}

/* -------------------------------------------------------------------------- */
/* Component                                                                  */
/* -------------------------------------------------------------------------- */

export function SidebarLab({
  variant,
  panelOpen,
  onPanelOpenChange,
  activeId,
  onActiveChange,
  space,
  onSpaceChange,
  sheetOpen,
  onSheetOpenChange,
  className,
}: SidebarLabProps) {
  const [openGroups, setOpenGroups] = React.useState<Record<string, boolean>>({
    presales: true,
    procurement: false,
  })
  const [moreOpen, setMoreOpen] = React.useState(false)
  const [accountOpen, setAccountOpen] = React.useState(false)
  const [selectedSectionItem, setSelectedSectionItem] = React.useState<string | null>(null)
  const [announcement, setAnnouncement] = React.useState('')

  const panelRef = React.useRef<HTMLDivElement>(null)
  const sheetRef = React.useRef<HTMLDivElement>(null)
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const showButtonRef = React.useRef<HTMLButtonElement>(null)

  const isMobile = variant === 'mobile'
  const touch = isMobile
  const activeInGroup = React.useCallback(
    (groupId: string) =>
      LAB_GROUPS.find((g) => g.id === groupId)?.items.some((i) => i.id === activeId) ?? false,
    [activeId],
  )
  const activeInMore = LAB_MORE_GROUPS.flat().some((p) => p.id === activeId)

  const select = React.useCallback(
    (id: string, label: string) => {
      onActiveChange(id)
      setSelectedSectionItem(null)
      setAnnouncement(`${label} selected`)
      // Overlay/sheet closes on choice, like a phone menu — Panelo's behaviour.
      if (isMobile) onSheetOpenChange(false)
    },
    [isMobile, onActiveChange, onSheetOpenChange],
  )

  const toggleGroup = (id: string) =>
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }))

  /* ---------------------------------------------------------------------- */
  /* Mobile sheet dismissal: Escape, outside pointer, focus return          */
  /* ---------------------------------------------------------------------- */

  React.useEffect(() => {
    if (!isMobile || !sheetOpen) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onSheetOpenChange(false)
        requestAnimationFrame(() => triggerRef.current?.focus())
      }
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (sheetRef.current?.contains(target)) return
      if (triggerRef.current?.contains(target)) return
      onSheetOpenChange(false)
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [isMobile, sheetOpen, onSheetOpenChange])

  /* Panel hide → return focus to the rail's show button. */
  const hidePanel = () => {
    onPanelOpenChange(false)
    requestAnimationFrame(() => showButtonRef.current?.focus())
  }

  /* "[" toggles the panel — Panelo's `shortcuts` prop, opt-in here. */
  React.useEffect(() => {
    if (isMobile) return
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const typing =
        target instanceof HTMLElement &&
        (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      if (typing || event.metaKey || event.ctrlKey || event.altKey || event.key !== '[') return
      event.preventDefault()
      onPanelOpenChange(!panelOpen)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isMobile, panelOpen, onPanelOpenChange])

  /* Account menu: Escape and outside click close it. */
  React.useEffect(() => {
    if (!accountOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountOpen(false)
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && panelRef.current?.contains(target)) return
      setAccountOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [accountOpen])

  /* ---------------------------------------------------------------------- */
  /* Panel body                                                             */
  /* ---------------------------------------------------------------------- */

  const panelBody = (
    <>
      {/* Header: identity + collapse control */}
      <div className="flex min-h-[52px] shrink-0 items-center gap-2 px-4">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[14px] font-[800] leading-5 tracking-[-0.01em] text-[hsl(var(--bd-text))]">
            {LAB_WORKSPACE.name}
          </h2>
          <p className="truncate text-[10px] font-[700] uppercase tracking-[0.14em] text-[hsl(var(--bd-text-muted))]">
            Operations
          </p>
        </div>
        {!isMobile ? (
          <button
            type="button"
            aria-label="Hide navigation panel"
            title="Hide panel · ["
            onClick={hidePanel}
            className={cn(
              'grid size-8 shrink-0 place-items-center rounded-[8px] text-[hsl(var(--bd-text-muted))] transition-colors hover:bg-[hsl(var(--bd-nav-hover-bg))] hover:text-[hsl(var(--bd-text))]',
              FOCUS_RING,
            )}
          >
            <PanelLeft className="size-4" aria-hidden />
          </button>
        ) : (
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => onSheetOpenChange(false)}
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-[8px] text-[hsl(var(--bd-text-muted))] transition-colors hover:bg-[hsl(var(--bd-nav-hover-bg))]',
              FOCUS_RING,
            )}
          >
            <svg aria-hidden viewBox="0 0 16 16" className="size-4">
              <path d="M4 4 L12 12 M12 4 L4 12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>

      {/* Scrollable navigation */}
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain bd-custom-scrollbar"
        style={{ maskImage: 'linear-gradient(to bottom, #000 calc(100% - 28px), transparent)' }}
      >
        <nav aria-label="Workspace" className="flex flex-col gap-0.5 px-2 pb-6">
          {LAB_PAGES.map((page) => (
            <PageRow
              key={page.id}
              page={page}
              active={activeId === page.id && !selectedSectionItem}
              onSelect={() => select(page.id, page.label)}
              touch={touch}
            />
          ))}

          {LAB_GROUPS.map((group) => (
            <NavGroup
              key={group.id}
              label={group.label}
              countActive={activeInGroup(group.id) ? 1 : 0}
              open={openGroups[group.id] ?? false}
              onToggle={() => toggleGroup(group.id)}
            >
              {group.items.map((page) => (
                <PageRow
                  key={page.id}
                  page={page}
                  active={activeId === page.id && !selectedSectionItem}
                  onSelect={() => select(page.id, page.label)}
                  touch={touch}
                />
              ))}
            </NavGroup>
          ))}

          {/* "More" — Panelo's flyout, rendered inline as a disclosure so it
              works without a hover surface on touch. */}
          <div className="pt-1">
            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
              className={cn(
                'flex w-full items-center gap-1.5 rounded-[var(--bd-radius-sm)] px-2 py-1.5 text-start transition-colors hover:bg-[hsl(var(--bd-nav-hover-bg))]',
                FOCUS_RING,
              )}
            >
              <svg
                aria-hidden
                viewBox="0 0 12 12"
                className={cn(
                  'size-3 shrink-0 text-[hsl(var(--bd-text-muted))] transition-transform',
                  GLIDE,
                  moreOpen ? 'rotate-90' : 'rotate-0',
                )}
              >
                <path d="M4.5 2.5 L8 6 L4.5 9.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="flex-1 text-[10px] font-[800] uppercase tracking-[0.16em] text-[hsl(var(--bd-text-muted))]">
                More
              </span>
              {!moreOpen && activeInMore ? (
                <span aria-hidden className="size-1.5 rounded-full bg-[hsl(var(--bd-nav-active-icon))]" />
              ) : null}
            </button>
            {moreOpen ? (
              <div className="mt-0.5 space-y-0.5 ps-2">
                {LAB_MORE_GROUPS.map((group, index) => (
                  <React.Fragment key={index}>
                    {index > 0 ? (
                      <div
                        role="separator"
                        className="my-1.5 h-px bg-[hsl(var(--bd-border-strong))] opacity-50"
                      />
                    ) : null}
                    {group.map((page) => (
                      <PageRow
                        key={page.id}
                        page={page}
                        active={activeId === page.id && !selectedSectionItem}
                        onSelect={() => select(page.id, page.label)}
                        touch={touch}
                      />
                    ))}
                  </React.Fragment>
                ))}
              </div>
            ) : null}
          </div>

          {/* Sections — Panelo's scrolling secondary lists */}
          {LAB_SECTIONS.map((section) => (
            <div key={section.id} className="pt-4">
              <div className="flex items-center justify-between px-2 pb-1">
                <span className="text-[9px] font-[800] uppercase tracking-[0.18em] text-[hsl(var(--bd-text-muted))]">
                  {section.label}
                </span>
                {section.addLabel ? (
                  <button
                    type="button"
                    aria-label={section.addLabel}
                    title={section.addLabel}
                    className={cn(
                      'grid size-5 place-items-center rounded-[5px] text-[hsl(var(--bd-text-muted))] transition-colors hover:bg-[hsl(var(--bd-nav-hover-bg))] hover:text-[hsl(var(--bd-text))]',
                      FOCUS_RING,
                    )}
                  >
                    <Plus className="size-3" aria-hidden />
                  </button>
                ) : null}
              </div>
              <div className="space-y-px">
                {section.items.map((item) => (
                  <SectionRow
                    key={item.id}
                    label={item.label}
                    count={item.count}
                    active={selectedSectionItem === item.id}
                    onSelect={() => {
                      setSelectedSectionItem(item.id)
                      setAnnouncement(`${item.label} selected`)
                      if (isMobile) onSheetOpenChange(false)
                    }}
                    touch={touch}
                  />
                ))}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Account / workspace control — anchored to the panel, not the rail,
          so it is reachable in every variant. */}
      <div className="relative shrink-0 border-t border-[hsl(var(--bd-border-strong))] px-2.5 py-2.5">
        <button
          type="button"
          aria-expanded={accountOpen}
          aria-haspopup="menu"
          onClick={() => setAccountOpen((v) => !v)}
          className={cn(
            'flex w-full items-center gap-2.5 rounded-[var(--bd-radius-md)] px-1.5 py-1.5 text-start transition-colors hover:bg-[hsl(var(--bd-nav-hover-bg))]',
            FOCUS_RING,
          )}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[hsl(var(--bd-nav-active-icon)/0.12)] text-[11px] font-[800] text-[hsl(var(--bd-nav-active-icon))]">
            {LAB_WORKSPACE.user.initials}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12px] font-[700] text-[hsl(var(--bd-text))]">
              {LAB_WORKSPACE.user.name}
            </span>
            <span className="block truncate text-[10px] font-[600] text-[hsl(var(--bd-text-muted))]">
              {LAB_WORKSPACE.role}
            </span>
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-[hsl(var(--bd-text-muted))]" aria-hidden />
        </button>

        {accountOpen ? (
          <div
            role="menu"
            aria-label="Account"
            className={cn(
              'absolute inset-x-2.5 bottom-[calc(100%+4px)] z-40 overflow-hidden rounded-[var(--bd-radius-md)] border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] p-1 shadow-lg',
              GLIDE,
            )}
          >
            <div className="flex items-center gap-2 px-2 py-1.5">
              <Building2 className="size-3.5 shrink-0 text-[hsl(var(--bd-text-muted))]" aria-hidden />
              <span className="truncate text-[11px] font-[700] text-[hsl(var(--bd-text))]">
                {LAB_WORKSPACE.company}
              </span>
            </div>
            <div role="separator" className="my-1 h-px bg-[hsl(var(--bd-border-strong))] opacity-60" />
            {LAB_ACCOUNT_ACTIONS.map((action) => {
              const destructive = action === 'Sign out'
              return (
                <button
                  key={action}
                  type="button"
                  role="menuitem"
                  className={cn(
                    'flex w-full items-center gap-2 rounded-[var(--bd-radius-sm)] px-2 py-1.5 text-start text-[11.5px] font-[600] transition-colors',
                    destructive
                      ? 'text-[hsl(var(--bd-feedback-error-text))] hover:bg-[hsl(var(--bd-feedback-error-bg))]'
                      : 'text-[hsl(var(--bd-text))] hover:bg-[hsl(var(--bd-nav-hover-bg))]',
                    FOCUS_RING,
                  )}
                  onClick={() => {
                    setAccountOpen(false)
                    setAnnouncement(`${action} — prototype only, no action performed`)
                  }}
                >
                  {destructive ? <LogOut className="size-3.5" aria-hidden /> : null}
                  {action}
                </button>
              )
            })}
          </div>
        ) : null}
      </div>
    </>
  )

  /* ---------------------------------------------------------------------- */
  /* Panel surface — shared by docked and overlay                          */
  /* ---------------------------------------------------------------------- */

  const panelSurface = (
    <div
      ref={panelRef}
      className={cn(
        'flex h-full flex-col bg-[hsl(var(--bd-surface))]',
        isMobile ? 'w-[280px]' : '',
      )}
    >
      {panelBody}
    </div>
  )

  /* ---------------------------------------------------------------------- */
  /* Mobile: sheet from the rail's edge, opened by its own trigger          */
  /* ---------------------------------------------------------------------- */

  if (isMobile) {
    return (
      <div className={cn('relative', className)}>
        <button
          ref={triggerRef}
          type="button"
          onClick={() => onSheetOpenChange(true)}
          aria-label="Open navigation"
          aria-expanded={sheetOpen}
          className={cn(
            'grid size-11 place-items-center rounded-[var(--bd-radius-md)] border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] text-[hsl(var(--bd-text))] shadow-sm transition-colors active:scale-[0.97]',
            FOCUS_RING,
          )}
        >
          <PanelLeftOpen className="size-[18px]" aria-hidden />
        </button>

        {/* Scrim */}
        <div
          aria-hidden
          onClick={() => onSheetOpenChange(false)}
          className={cn(
            'fixed inset-0 z-40 bg-[hsl(var(--bd-overlay-scrim))] transition-opacity',
            GLIDE,
            sheetOpen ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
        />

        {/* Sheet: full height, rail-width offset, safe-area aware */}
        <div
          ref={sheetRef}
          role="dialog"
          aria-modal="true"
          aria-label="Workspace navigation"
          inert={!sheetOpen}
          className={cn(
            'fixed inset-y-0 left-0 z-50 flex w-[280px] flex-col border-r border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface))] shadow-2xl transition-transform',
            GLIDE,
            sheetOpen ? 'translate-x-0' : '-translate-x-full',
          )}
          style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
        >
          {panelBody}
        </div>
      </div>
    )
  }

  /* ---------------------------------------------------------------------- */
  /* Tablet: rail + collapsible panel, both docked                          */
  /* ---------------------------------------------------------------------- */

  if (variant === 'tablet') {
    return (
      <aside
        aria-label="Workspace navigation"
        className={cn(
          'relative flex h-full shrink-0 overflow-hidden rounded-[14px] border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface-muted))]',
          className,
        )}
      >
        <nav aria-label="Areas" className="flex w-[56px] shrink-0 flex-col items-center">
          <div className="flex h-[52px] shrink-0 items-center justify-center">
            {panelOpen ? (
              <BxLogo className="h-7 w-7 rounded-[9px]" />
            ) : (
              <button
                ref={showButtonRef}
                type="button"
                aria-label="Show navigation panel"
                aria-expanded={false}
                onClick={() => onPanelOpenChange(true)}
                className={cn(
                  'grid size-9 place-items-center rounded-[9px] text-[hsl(var(--bd-text-muted))] transition-colors hover:bg-[hsl(var(--bd-nav-hover-bg))]',
                  FOCUS_RING,
                )}
              >
                <PanelLeftOpen className="size-4" aria-hidden />
              </button>
            )}
          </div>
          <div className="flex flex-col items-center gap-3 pt-1">
            {LAB_RAIL_GROUPS.map((group, index) => (
              <ul key={index} className="flex flex-col items-center gap-0.5">
                {group.map((item) => (
                  <li key={item.id}>
                    <RailButton
                      label={item.label}
                      icon={item.icon}
                      dot={item.dot}
                      action={item.action}
                      active={!item.action && space === item.id}
                      onSelect={() => {
                        if (item.action) {
                          setAnnouncement('New record — prototype only')
                          return
                        }
                        onSpaceChange(item.id)
                        onPanelOpenChange(true)
                      }}
                    />
                  </li>
                ))}
              </ul>
            ))}
          </div>
          <ul className="mt-auto flex flex-col items-center gap-0.5 pb-2">
            {LAB_RAIL_FOOTER.map((item) => (
              <li key={item.id}>
                <RailButton
                  label={item.label}
                  icon={item.icon}
                  active={space === item.id}
                  onSelect={() => {
                    onSpaceChange(item.id)
                    onPanelOpenChange(true)
                  }}
                />
              </li>
            ))}
          </ul>
        </nav>

        {/* Docked panel: wrapper width animates, inner stays fixed width */}
        <div
          style={{ width: panelOpen ? 248 : 0 }}
          className={cn('relative shrink-0', GLIDE, 'transition-[width]')}
        >
          <div inert={!panelOpen} style={{ width: 248 }} className="absolute inset-y-0 left-0">
            {panelSurface}
          </div>
        </div>
      </aside>
    )
  }

  /* ---------------------------------------------------------------------- */
  /* Desktop: rail + collapsible docked panel                              */
  /* ---------------------------------------------------------------------- */

  return (
    <aside
      aria-label="Workspace navigation"
      className={cn(
        'relative flex h-full shrink-0 overflow-hidden rounded-[14px] border border-[hsl(var(--bd-border-strong))] bg-[hsl(var(--bd-surface-muted))]',
        className,
      )}
    >
      <nav aria-label="Areas" className="flex w-[56px] shrink-0 flex-col items-center">
        <div className="flex h-[52px] shrink-0 items-center justify-center">
          {panelOpen ? (
            <BxLogo className="h-7 w-7 rounded-[9px]" />
          ) : (
            <button
              ref={showButtonRef}
              type="button"
              aria-label="Show navigation panel"
              title="Show panel · ["
              aria-expanded={false}
              onClick={() => onPanelOpenChange(true)}
              className={cn(
                'grid size-9 place-items-center rounded-[9px] text-[hsl(var(--bd-text-muted))] transition-colors hover:bg-[hsl(var(--bd-nav-hover-bg))]',
                FOCUS_RING,
              )}
            >
              <PanelLeftOpen className="size-4" aria-hidden />
            </button>
          )}
        </div>
        <div className="flex flex-col items-center gap-3 pt-1">
          {LAB_RAIL_GROUPS.map((group, index) => (
            <ul key={index} className="flex flex-col items-center gap-0.5">
              {group.map((item) => (
                <li key={item.id}>
                  <RailButton
                    label={item.label}
                    icon={item.icon}
                    dot={item.dot}
                    action={item.action}
                    active={!item.action && space === item.id}
                    onSelect={() => {
                      if (item.action) {
                        setAnnouncement('New record — prototype only')
                        return
                      }
                      onSpaceChange(item.id)
                      onPanelOpenChange(true)
                    }}
                  />
                </li>
              ))}
            </ul>
          ))}
        </div>
        <ul className="mt-auto flex flex-col items-center gap-0.5 pb-2">
          {LAB_RAIL_FOOTER.map((item) => (
            <li key={item.id}>
              <RailButton
                label={item.label}
                icon={item.icon}
                active={space === item.id}
                onSelect={() => {
                  onSpaceChange(item.id)
                  onPanelOpenChange(true)
                }}
              />
            </li>
          ))}
        </ul>
      </nav>

      <div
        style={{ width: panelOpen ? 268 : 0 }}
        className={cn('relative shrink-0 transition-[width]', GLIDE)}
      >
        <div inert={!panelOpen} style={{ width: 268 }} className="absolute inset-y-0 left-0">
          {panelSurface}
        </div>
      </div>
    </aside>
  )
}

/**
 * The active page, exported so the Design Lab page can render its sample
 * detail without duplicating the lookup.
 */
export function findLabPage(activeId: string): LabPage | undefined {
  return [...LAB_PAGES, ...LAB_GROUPS.flatMap((g) => g.items), ...LAB_MORE_GROUPS.flat()].find(
    (page) => page.id === activeId,
  )
}
