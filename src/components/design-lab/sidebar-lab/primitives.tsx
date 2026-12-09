import * as React from 'react'

import { cn } from '@/lib/utils'

export const FOCUS_RING =
  'outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--bd-focus-ring))] focus-visible:ring-offset-1 focus-visible:ring-offset-[hsl(var(--bd-surface))]'

/** Kinetics glide easing — `cubic-bezier(0.16, 1, 0.3, 1)`, defined as the
 *  `glide` timing function in tailwind.config.js. */
export const GLIDE = 'duration-200 ease-glide'

/** The 20px slot every row's icon sits in, so labels align whatever the glyph. */
export function Glyph({ children, active }: { children: React.ReactNode; active: boolean }) {
  return (
    <span
      className={cn(
        'grid size-5 shrink-0 place-items-center transition-colors',
        active ? 'text-[hsl(var(--bd-nav-active-icon))]' : 'text-[hsl(var(--bd-text-muted))]',
      )}
    >
      {children}
    </span>
  )
}

export function CountPill({ children }: { children: React.ReactNode }) {
  return (
    <span className="shrink-0 rounded-full bg-[hsl(var(--bd-surface-muted))] px-1.5 py-px text-[10px] font-[700] tabular-nums text-[hsl(var(--bd-text-muted))]">
      {children}
    </span>
  )
}
