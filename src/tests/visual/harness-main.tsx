/**
 * Visual-regression harness entry.
 *
 * Mounts one real production surface in isolation with deterministic mocks:
 *   ?surface=bolu         - the Bolu chat workspace (open overlay)
 *   ?surface=system-logs  - Settings > System Logs section
 *   &viewport=<class>     - fold-closed | fold-open | tablet | desktop
 *
 * No production code is modified; the runner (visual-regression.mjs) drives
 * this page with Playwright and compares screenshots against baselines.
 */
import { StrictMode, useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import '@fontsource-variable/inter'
import '../../index.css'
import '../../styles/formTheme.css'

import { BoluChatWorkspace } from '@/components/ai-assistant/chat/BoluChatWorkspace'
import type { ViewportId } from '@/components/ai-assistant/chat/types'
import SystemLogsSettingsSection from '@/pages/settings/SystemLogsSettingsSection'
import { BOLU_PAGE_CONTEXT } from './fixtures'

const params = new URLSearchParams(window.location.search)
const surface = params.get('surface') === 'system-logs' ? 'system-logs' : 'bolu'
const viewport = (params.get('viewport') ?? 'desktop') as ViewportId

document.documentElement.dataset.visualSurface = surface

/**
 * Flags the page as settled only after web fonts are ready, so the runner can
 * wait on one stable attribute instead of racing layout.
 */
function ReadyGate({ children }: { children: ReactNode }) {
  useEffect(() => {
    void document.fonts.ready.then(() => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          document.documentElement.dataset.visualReady = 'true'
        })
      })
    })
  }, [])

  return <>{children}</>
}

function Surface() {
  if (surface === 'system-logs') {
    return (
      <div className="min-h-dvh bg-background px-3 py-4 text-foreground sm:px-6 sm:py-8">
        <div className="mx-auto w-full max-w-5xl">
          <SystemLogsSettingsSection />
        </div>
      </div>
    )
  }

  return (
    <BoluChatWorkspace
      open
      onClose={() => {}}
      tenantId="tenant-visual"
      pageContext={BOLU_PAGE_CONTEXT}
      initialViewport={viewport}
    />
  )
}

const rootElement = document.getElementById('root')

if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <MemoryRouter>
        <ReadyGate>
          <Surface />
        </ReadyGate>
      </MemoryRouter>
    </StrictMode>,
  )
}
