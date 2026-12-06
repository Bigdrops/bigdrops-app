import * as React from 'react'

import { cn } from '@/lib/utils'
import { FOCUS_RING, GLIDE } from './primitives'

/** A page row. Matches the production nav's active/inactive vocabulary. */
export function PageRow({
  page,
  active,
  onSelect,
  touch,
}: {
  page: { id: string; label: string; icon: React.ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>; count?: number }
  active: boolean
  onSelect: () => void
  touch: boolean
}) {
  const Icon = page.icon
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onSelect}
      className={cn(
        'group/row flex w-full min-w-0 items-center gap-2.5 rounded-[var(--bd-radius-md)] px-2 text-start transition-colors',
        touch ? 'min-h-11 py-2' : 'min-h-8 py-1.5',
        active
          ? 'bg-[hsl(var(--bd-nav-active-bg))] text-[hsl(var(--bd-nav-active-text))]'
          : 'text-[hsl(var(--bd-text))] hover:bg-[hsl(var(--bd-nav-hover-bg))]',
        FOCUS_RING,
      )}
    >
      <span
        className={cn(
          'grid size-5 shrink-0 place-items-center transition-colors',
          active ? 'text-[hsl(var(--bd-nav-active-icon))]' : 'text-[hsl(var(--bd-text-muted))]',
        )}
      >
        <Icon className="size-[17px]" strokeWidth={2} aria-hidden />
      </span>
      <span className={cn('flex-1 truncate text-[13px]', active ? 'font-[700]' : 'font-[600]')}>
        {page.label}
      </span>
      {page.count !== undefined ? (
        <span className="shrink-0 rounded-full bg-[hsl(var(--bd-surface-muted))] px-1.5 py-px text-[10px] font-[700] tabular-nums text-[hsl(var(--bd-text-muted))]">
          {page.count}
        </span>
      ) : null}
    </button>
  )
}

/** A secondary-list row (Panelo `ListItem`). Deliberately quieter than a page row. */
export function SectionRow({
  label,
  count,
  active,
  onSelect,
  touch,
}: {
  label: string
  count?: number
  active: boolean
  onSelect: () => void
  touch: boolean
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full min-w-0 items-center gap-2 rounded-[var(--bd-radius-sm)] px-2 text-start transition-colors',
        touch ? 'min-h-10 py-1.5' : 'min-h-7 py-1',
        active
          ? 'bg-[hsl(var(--bd-nav-active-bg))] text-[hsl(var(--bd-nav-active-text))]'
          : 'text-[hsl(var(--bd-text-muted))] hover:bg-[hsl(var(--bd-nav-hover-bg))] hover:text-[hsl(var(--bd-text))]',
        FOCUS_RING,
      )}
    >
      <span
        aria-hidden
        className="size-1.5 shrink-0 rounded-full bg-[hsl(var(--bd-border-strong))]"
      />
      <span className="flex-1 truncate text-[12px] font-[600]">{label}</span>
      {count !== undefined ? (
        <span className="shrink-0 rounded-full bg-[hsl(var(--bd-surface-muted))] px-1.5 py-px text-[10px] font-[700] tabular-nums text-[hsl(var(--bd-text-muted))]">
          {count}
        </span>
      ) : null}
    </button>
  )
}

/** Collapsible group header + body. `aria-expanded` drives the chevron. */
export function NavGroup({
  label,
  countActive,
  open,
  onToggle,
  children,
}: {
  label: string
  countActive: number
  open: boolean
  onToggle: () => void
  children: React.ReactNode
}) {
  return (
    <div className="pt-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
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
            open ? 'rotate-90' : 'rotate-0',
          )}
        >
          <path d="M4.5 2.5 L8 6 L4.5 9.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="flex-1 text-[10px] font-[800] uppercase tracking-[0.16em] text-[hsl(var(--bd-text-muted))]">
          {label}
        </span>
        {!open && countActive > 0 ? (
          <span aria-hidden className="size-1.5 rounded-full bg-[hsl(var(--bd-nav-active-icon))]" />
        ) : null}
      </button>
      {open ? <div className="mt-0.5 space-y-0.5 ps-2">{children}</div> : null}
    </div>
  )
}

/** A square icon button for the area rail. */
export function RailButton({
  label,
  icon: Icon,
  active,
  dot,
  action,
  onSelect,
}: {
  label: string
  icon: React.ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>
  active: boolean
  dot?: boolean
  action?: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={dot ? `${label}, has updates` : label}
      aria-current={active ? 'true' : undefined}
      onClick={onSelect}
      className={cn(
        'relative grid size-10 place-items-center rounded-[10px] transition-colors',
        action ? '' : 'hover:bg-[hsl(var(--bd-nav-hover-bg))]',
        active
          ? 'bg-[hsl(var(--bd-nav-active-bg))] text-[hsl(var(--bd-nav-active-icon))]'
          : 'text-[hsl(var(--bd-text-muted))]',
        FOCUS_RING,
      )}
    >
      {action ? (
        <span className="grid size-[26px] place-items-center rounded-full bg-[hsl(var(--bd-nav-active-icon)/0.12)] text-[hsl(var(--bd-nav-active-icon))]">
          <Icon className="size-[15px]" strokeWidth={2.4} aria-hidden />
        </span>
      ) : (
        <Icon className="size-[18px]" strokeWidth={2} aria-hidden />
      )}
      {dot ? (
        <span
          aria-hidden
          className="absolute left-[26px] top-[9px] size-[6px] rounded-full bg-[hsl(var(--bd-nav-active-icon))] ring-[1.5px] ring-[hsl(var(--bd-surface-muted))]"
        />
      ) : null}
    </button>
  )
}
