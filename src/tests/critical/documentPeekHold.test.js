import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  createPressHoldController,
  PEEK_HOLD_MS,
  PEEK_MOVE_TOLERANCE,
} from '../../components/document-peek/press-hold.ts'
import { triggerPeekHaptic } from '../../components/document-peek/peek-haptics.ts'

const read = (path) => readFileSync(resolve(path), 'utf8')
const wait = (ms) => new Promise((done) => setTimeout(done, ms))

test('pointer hold opens preview once and suppresses the trailing click', async () => {
  let opened = 0
  const controller = createPressHoldController({
    holdMs: 15,
    tolerance: PEEK_MOVE_TOLERANCE,
    onHold: () => { opened += 1 },
  })

  controller.start(40, 80)
  await wait(30)
  assert.equal(opened, 1, 'hold must open the preview')

  // Trailing click from the same release is consumed once.
  assert.equal(controller.consumeClick(), true)
  assert.equal(controller.consumeClick(), false)

  // A normal next tap is not suppressed.
  controller.start(40, 80)
  controller.end()
  assert.equal(controller.consumeClick(), false)
})

test('movement beyond the scroll threshold cancels the hold without opening', async () => {
  let opened = 0
  const controller = createPressHoldController({
    holdMs: 15,
    tolerance: PEEK_MOVE_TOLERANCE,
    onHold: () => { opened += 1 },
  })

  controller.start(40, 80)
  controller.move(40 + PEEK_MOVE_TOLERANCE + 1, 80)
  await wait(30)
  assert.equal(opened, 0)
  assert.equal(controller.consumeClick(), false)
})

test('movement inside the tolerance still opens, and touch end reports the hold', async () => {
  let opened = 0
  const controller = createPressHoldController({
    holdMs: 15,
    tolerance: PEEK_MOVE_TOLERANCE,
    onHold: () => { opened += 1 },
  })

  controller.start(40, 80)
  controller.move(40 + PEEK_MOVE_TOLERANCE, 80)
  await wait(30)
  assert.equal(opened, 1)
  assert.equal(controller.end(), true, 'touch end must suppress the synthetic click')
})

test('cancelling the hold clears the timer', async () => {
  let opened = 0
  const controller = createPressHoldController({
    holdMs: 15,
    tolerance: PEEK_MOVE_TOLERANCE,
    onHold: () => { opened += 1 },
  })

  controller.start(40, 80)
  controller.cancel()
  await wait(30)
  assert.equal(opened, 0)
  assert.equal(controller.consumeClick(), false)
})

test('rejecting or missing Capacitor Haptics never prevents preview opening', async () => {
  const nativeCore = async () => ({ Capacitor: { isNativePlatform: () => true } })

  await triggerPeekHaptic({
    loadCore: nativeCore,
    loadHaptics: async () => {
      throw new Error('plugin missing')
    },
  })

  await triggerPeekHaptic({
    loadCore: nativeCore,
    loadHaptics: async () => ({
      Haptics: { impact: async () => { throw new Error('rejected') } },
      ImpactStyle: { Light: 'LIGHT' },
    }),
  })

  await triggerPeekHaptic({
    loadCore: async () => { throw new Error('bridge missing') },
  })
})

test('peek hook opens sheet state before non-blocking haptics and keeps JS fallback on Android', () => {
  const hook = read('src/components/document-peek/use-document-peek.ts')

  assert.ok(
    hook.indexOf('setPeekDocument(document)') < hook.indexOf('void triggerPeekHaptic()'),
    'sheet state must open before haptics',
  )
  assert.ok(!hook.includes('if (nativeTrigger.current) return'), 'pointer fallback must stay active on Android')
  assert.ok(hook.includes('onTouchStart'), 'touch fallback must exist for Android WebView')
  assert.ok(hook.includes('onTouchMove'), 'touch move must cancel on scroll')
  assert.ok(hook.includes('onContextMenu'), 'native context menu must be suppressed')
  assert.ok(hook.includes('consumeClick()'), 'trailing click must be suppressed')
  assert.ok(hook.includes("WebkitTouchCallout: 'none'"))
})

test('Dashboard Recent Activity and Invoices rows both wire hold-to-preview', () => {
  const dashboard = read('src/components/dashboard/DashboardOverview.tsx')
  const invoices = read('src/pages/Invoices.tsx')
  const css = read('src/components/document-peek/document-peek.css')

  for (const source of [dashboard, invoices]) {
    assert.ok(source.includes('data-document-id='))
    assert.ok(source.includes('bd-peek-hold'))
    assert.ok(source.includes('peekBind') || source.includes('documentPeek.bind'))
  }
  assert.ok(invoices.includes('<DocumentPeekSheet'))
  assert.ok(invoices.includes('onActionClick={() => setActiveInvoice(invoice)}'))
  assert.ok(invoices.includes('onClick={() => navigate(`/invoices/${invoice.id}`)}'))

  assert.match(css, /-webkit-user-select:\s*none/)
  assert.match(css, /user-select:\s*none/)
  assert.match(css, /-webkit-touch-callout:\s*none/)
  assert.match(css, /touch-action:\s*pan-y/)
})

test('hold constants stay aligned with the spec', () => {
  assert.equal(PEEK_HOLD_MS, 500)
  assert.equal(PEEK_MOVE_TOLERANCE, 10)
})
