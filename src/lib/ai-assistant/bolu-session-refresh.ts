/**
 * Shared session access for the Bolu client calls.
 *
 * Both /api/bolu-chat and /api/bolu-provider-config 401 paths use this module.
 * The refresh promise is module-level so concurrent 401s share one Supabase
 * refresh-token rotation instead of racing it.
 */

import { supabase } from '@/supabase'

let inFlight: Promise<string | null> | null = null

/** Reads the current token at call time. getSession() refreshes an expired session. */
export async function getBoluAccessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession()
  return data.session?.access_token ?? null
}

/**
 * Refreshes once for all concurrent callers. Returns null when the refresh
 * fails or yields no access token; callers must then skip their retry.
 */
export function refreshBoluSessionOnce(): Promise<string | null> {
  if (!inFlight) {
    inFlight = (async () => {
      try {
        const { data, error } = await supabase.auth.refreshSession()
        if (error) return null
        return data.session?.access_token ?? null
      } catch {
        return null
      }
    })().finally(() => {
      inFlight = null
    })
  }
  return inFlight
}
