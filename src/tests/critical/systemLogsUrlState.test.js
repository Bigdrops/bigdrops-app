import test from 'node:test'
import assert from 'node:assert/strict'
import {
  parseSystemLogUrlState,
  applySystemLogUrlState,
} from '@/hooks/useSystemLogUrlState'

test('parseSystemLogUrlState reads defaults and persisted values', () => {
  assert.deepEqual(parseSystemLogUrlState(new URLSearchParams('')), { view: 'active', query: '' })
  assert.deepEqual(parseSystemLogUrlState(new URLSearchParams('?section=system-logs')), {
    view: 'active',
    query: '',
  })
  assert.deepEqual(
    parseSystemLogUrlState(new URLSearchParams('?section=system-logs&view=archived&query=timeout')),
    { view: 'archived', query: 'timeout' },
  )
  assert.equal(
    parseSystemLogUrlState(new URLSearchParams('?view=bogus')).view,
    'active',
    'unknown view values fall back to the default',
  )
})

test('applySystemLogUrlState writes non-defaults, omits defaults, and keeps unrelated params', () => {
  const base = new URLSearchParams('section=system-logs')
  const archived = applySystemLogUrlState(base, { view: 'archived' })
  assert.equal(archived.get('section'), 'system-logs', 'Settings routing param must survive')
  assert.equal(archived.get('view'), 'archived')
  assert.equal(base.get('view'), null, 'input params must not be mutated')

  const active = applySystemLogUrlState(archived, { view: 'active' })
  assert.equal(active.get('view'), null, 'default view is omitted')
  assert.equal(active.get('section'), 'system-logs')

  const searched = applySystemLogUrlState(active, { query: 'network error' })
  assert.equal(searched.get('query'), 'network error')
  assert.equal(searched.get('section'), 'system-logs')

  const cleared = applySystemLogUrlState(searched, { query: '' })
  assert.equal(cleared.get('query'), null, 'empty query is omitted')
})

test('parse and apply round-trip a shared link', () => {
  const shared = new URLSearchParams('?section=system-logs&view=archived&query=a%3Db+timeout')
  const state = parseSystemLogUrlState(shared)
  assert.deepEqual(state, { view: 'archived', query: 'a=b timeout' })

  const rebuilt = applySystemLogUrlState(new URLSearchParams('section=system-logs'), state)
  assert.equal(
    rebuilt.toString(),
    new URLSearchParams('section=system-logs&view=archived&query=a%3Db+timeout').toString(),
  )
})
