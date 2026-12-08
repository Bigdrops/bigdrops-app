/**
 * bolu-auto-switch.ts - bounded automatic model switching for one Bolu send.
 *
 * The server answers one 409 MODEL_UNAVAILABLE per request; the client is what
 * re-issues the request against an alternative. This module is that client-side
 * decision, kept pure so the bound is testable:
 *
 * - every connection:model pair offered or tried is remembered per send;
 * - a pair is never tried twice;
 * - automatic switches are capped at the number of distinct alternatives
 *   offered, with a hard maximum of 3;
 * - automatic switches only go to models marked free.
 */

import type { CandidateAlternative } from './routing/bolu-alternative-discovery'

/** Hard cap on automatic model switches for one send. */
export const AUTO_SWITCH_HARD_LIMIT = 3

export interface AutoSwitchTracker {
  /** Every connection:model pair offered by a 409 in this send. */
  offered: string[]
  /** Every connection:model pair already tried in this send. */
  attempted: string[]
  /** Automatic switches performed in this send. */
  autoSwitches: number
}

export interface UnavailableDecision {
  tracker: AutoSwitchTracker
  /** Alternatives never tried in this send, in offered order. */
  untried: CandidateAlternative[]
  /** True when a free, untried alternative remains under the cap. */
  canAutoSwitch: boolean
}

export function modelPairKey(
  connectionId?: string | null,
  modelId?: string | null,
): string | null {
  return connectionId && modelId ? `${connectionId}:${modelId}` : null
}

export function createAutoSwitchTracker(): AutoSwitchTracker {
  return { offered: [], attempted: [], autoSwitches: 0 }
}

export function maxAutoSwitches(tracker: AutoSwitchTracker): number {
  return Math.min(new Set(tracker.offered).size, AUTO_SWITCH_HARD_LIMIT)
}

/** Records one 409 payload and the pair that failed. */
export function recordModelUnavailable(
  tracker: AutoSwitchTracker,
  alternatives: CandidateAlternative[],
  failed?: { connectionId?: string | null; modelId?: string | null },
): UnavailableDecision {
  const offered = [...tracker.offered]
  for (const alt of alternatives) {
    const key = modelPairKey(alt.connectionId, alt.modelId)
    if (key && !offered.includes(key)) offered.push(key)
  }

  const attempted = [...tracker.attempted]
  const failedKey = modelPairKey(failed?.connectionId, failed?.modelId)
  if (failedKey && !attempted.includes(failedKey)) attempted.push(failedKey)

  const next: AutoSwitchTracker = { ...tracker, offered, attempted }
  const untried = alternatives.filter((alt) => {
    const key = modelPairKey(alt.connectionId, alt.modelId)
    return key !== null && !attempted.includes(key)
  })

  return {
    tracker: next,
    untried,
    canAutoSwitch:
      untried.some((alt) => alt.isFree) && next.autoSwitches < maxAutoSwitches(next),
  }
}

/** Records that a pair is being tried (manual selection or automatic switch). */
export function recordAttempt(
  tracker: AutoSwitchTracker,
  alternative: CandidateAlternative,
): AutoSwitchTracker {
  const key = modelPairKey(alternative.connectionId, alternative.modelId)
  if (!key || tracker.attempted.includes(key)) return tracker
  return { ...tracker, attempted: [...tracker.attempted, key] }
}

/** Records one automatic switch; only called for a free alternative. */
export function recordAutoSwitch(
  tracker: AutoSwitchTracker,
  alternative: CandidateAlternative,
): AutoSwitchTracker {
  const marked = recordAttempt(tracker, alternative)
  return { ...marked, autoSwitches: tracker.autoSwitches + 1 }
}

/** The countdown that precedes the next automatic switch. */
export interface AutoSwitchCountdown {
  tracker: AutoSwitchTracker
  untried: CandidateAlternative[]
  secondsRemaining: number
  stopped: boolean
}

export function startCountdown(decision: UnavailableDecision, seconds = 10): AutoSwitchCountdown {
  const stopped = !decision.canAutoSwitch
  return {
    tracker: decision.tracker,
    untried: decision.untried,
    secondsRemaining: stopped ? 0 : seconds,
    stopped,
  }
}

/**
 * One countdown tick. At zero it returns the free alternative to switch to,
 * or stops when none remains. A stopped countdown never switches.
 */
export function tickCountdown(countdown: AutoSwitchCountdown): {
  countdown: AutoSwitchCountdown
  switchTo: CandidateAlternative | null
} {
  if (countdown.stopped) return { countdown, switchTo: null }
  if (countdown.secondsRemaining > 0) {
    return {
      countdown: { ...countdown, secondsRemaining: countdown.secondsRemaining - 1 },
      switchTo: null,
    }
  }

  const free = countdown.untried.find((alt) => alt.isFree) ?? null
  if (!free || countdown.tracker.autoSwitches >= maxAutoSwitches(countdown.tracker)) {
    return { countdown: { ...countdown, stopped: true }, switchTo: null }
  }
  return { countdown: { ...countdown, stopped: true }, switchTo: free }
}

/** Cancels the pending switch: the countdown never switches afterwards. */
export function stopCountdown(countdown: AutoSwitchCountdown): AutoSwitchCountdown {
  return { ...countdown, stopped: true }
}
