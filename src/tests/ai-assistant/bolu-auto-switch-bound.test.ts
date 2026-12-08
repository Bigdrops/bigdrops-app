import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  createAutoSwitchTracker,
  maxAutoSwitches,
  recordAutoSwitch,
  recordModelUnavailable,
  startCountdown,
  stopCountdown,
  tickCountdown,
} from '../../lib/ai-assistant/bolu-auto-switch'
import type { CandidateAlternative } from '../../lib/ai-assistant/routing/bolu-alternative-discovery'

function alt(connectionId: string, modelId: string, isFree: boolean): CandidateAlternative {
  return {
    connectionId,
    connectionName: `conn-${connectionId}`,
    providerId: 'test-provider',
    modelId,
    modelName: `model-${modelId}`,
    isFree,
  }
}

/** Runs one countdown to zero and returns the alternative it would switch to. */
function switchAfterCountdown(countdown: ReturnType<typeof startCountdown>) {
  let current = countdown
  for (let i = 0; i < 12; i++) {
    const result = tickCountdown(current)
    current = result.countdown
    if (result.switchTo) return result.switchTo
    if (current.stopped) return null
  }
  return null
}

describe('Bolu bounded auto-switch', () => {
  it('stops after at most 3 automatic switches when every alternative also returns 409', () => {
    const alternatives = [
      alt('c1', 'm1', true),
      alt('c1', 'm2', true),
      alt('c2', 'm3', true),
      alt('c2', 'm4', true),
    ]
    let tracker = createAutoSwitchTracker()
    let failed: { connectionId: string; modelId: string } = { connectionId: 'c0', modelId: 'm0' }
    const switchedTo: string[] = []
    let exhausted = false

    for (let attempt = 0; attempt < 10; attempt++) {
      // Each retry answers 409 again with the same alternatives.
      const decision = recordModelUnavailable(tracker, alternatives, failed)
      tracker = decision.tracker
      const switchTo = switchAfterCountdown(startCountdown(decision))
      if (!switchTo) {
        exhausted = true
        break
      }
      tracker = recordAutoSwitch(tracker, switchTo)
      switchedTo.push(`${switchTo.connectionId}:${switchTo.modelId}`)
      // The chosen alternative is unavailable too.
      failed = { connectionId: switchTo.connectionId, modelId: switchTo.modelId }
    }

    assert.equal(exhausted, true, 'the send ends in the no-model-available state')
    assert.equal(tracker.autoSwitches, 3, 'the hard cap is 3 switches')
    assert.equal(new Set(switchedTo).size, switchedTo.length, 'no pair is retried')
    assert.equal(maxAutoSwitches(tracker), 3)
    assert.equal(switchAfterCountdown(startCountdown(
      recordModelUnavailable(tracker, alternatives, failed),
    )), null, 'no untried alternative remains')
  })

  it('pressing Stop cancels the pending switch and no request is issued', () => {
    const decision = recordModelUnavailable(
      createAutoSwitchTracker(),
      [alt('c1', 'm1', true)],
      { connectionId: 'c0', modelId: 'm0' },
    )
    // Without stopping, the countdown would switch.
    assert.equal(switchAfterCountdown(startCountdown(decision))?.modelId, 'm1')

    // With Stop, no tick ever yields an alternative to request.
    let stopped = stopCountdown(startCountdown(decision))
    for (let i = 0; i < 12; i++) {
      const result = tickCountdown(stopped)
      stopped = result.countdown
      assert.equal(result.switchTo, null)
    }

    // The stop control is wired to cancel the switch and abort in flight work.
    const workspace = readFileSync(
      join(process.cwd(), 'src/components/ai-assistant/chat/BoluChatWorkspace.tsx'),
      'utf8',
    )
    assert.match(workspace, /const handleStopNegotiation = useCallback\(\(\) => \{[\s\S]{0,200}setNegotiation\(null\)[\s\S]{0,200}stopStreaming\(\)/)
    assert.match(workspace, /onStop=\{handleStopNegotiation\}/)
  })

  it('never auto-switches to a paid model', () => {
    const paid = alt('c1', 'paid-model', false)
    const free = alt('c2', 'free-model', true)

    const onlyPaid = recordModelUnavailable(createAutoSwitchTracker(), [paid])
    assert.equal(onlyPaid.canAutoSwitch, false)
    assert.equal(tickCountdown(startCountdown(onlyPaid)).switchTo, null)

    const mixed = recordModelUnavailable(createAutoSwitchTracker(), [paid, free])
    const switchTo = switchAfterCountdown(startCountdown(mixed))
    assert.equal(switchTo?.modelId, 'free-model')
  })
})
