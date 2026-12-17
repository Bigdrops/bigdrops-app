import type { NavigateFunction } from 'react-router-dom'

type AppNavigateOptions = {
  replace?: boolean
  state?: unknown
}

let appNavigate: NavigateFunction | null = null

/**
 * Registers the router's navigate function so non-React modules (for example
 * the feedback/toast layer) can navigate inside the SPA without a reload.
 */
export function registerAppNavigator(navigate: NavigateFunction): () => void {
  appNavigate = navigate
  return () => {
    if (appNavigate === navigate) appNavigate = null
  }
}

/**
 * Navigates inside the SPA. Never assigns to window.location, so a dirty
 * beforeunload guard is not triggered and the app is not cold-started.
 */
export function navigateInApp(to: string, options?: AppNavigateOptions): boolean {
  if (appNavigate) {
    appNavigate(to, options)
    return true
  }

  if (typeof window === 'undefined') return false

  const currentIdx = Number(window.history.state?.idx ?? 0)
  const nextState = {
    usr: options?.state ?? null,
    key: Math.random().toString(36).slice(2, 10),
    idx: options?.replace ? currentIdx : currentIdx + 1,
  }

  if (options?.replace) {
    window.history.replaceState(nextState, '', to)
  } else {
    window.history.pushState(nextState, '', to)
  }
  window.dispatchEvent(new PopStateEvent('popstate', { state: nextState }))
  return true
}
