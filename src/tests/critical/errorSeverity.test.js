import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveSeverity, getEntrySeverity } from '@/lib/errorSeverity'

// The registry reads localStorage on first hydration; give Node a small
// in-memory stand-in before importing it.
const storage = new Map()
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  clear: () => storage.clear(),
}

storage.set(
  'bd-error-registry',
  JSON.stringify([
    {
      id: 'legacy-critical',
      timestamp: 3,
      route: '/a',
      title: 'Server exploded',
      diagnostic: 'HTTP 503 Service Unavailable',
    },
    {
      id: 'stored-warning',
      timestamp: 2,
      route: '/b',
      title: 'Old title',
      diagnostic: '',
      severity: 'warning',
    },
    {
      id: 'legacy-invalid',
      timestamp: 1,
      route: '/c',
      title: 'Plain failure',
      diagnostic: '',
      severity: 'not-a-severity',
    },
  ]),
)

const { errorRegistry } = await import('@/lib/errorRegistry')

test('deriveSeverity marks server and crash failures critical', () => {
  assert.equal(deriveSeverity('Server error', 'HTTP 500 Internal Server Error'), 'critical')
  assert.equal(deriveSeverity('Save failed', 'Error: Uncaught TypeError: x is undefined'), 'critical')
})

test('deriveSeverity marks recoverable client failures warning', () => {
  assert.equal(deriveSeverity('Provider test returned 401', 'HTTP 401 Unauthorized'), 'warning')
  assert.equal(deriveSeverity('Validation failed', 'client_name is required'), 'warning')
  assert.equal(deriveSeverity('Save failed', 'Error: request timeout'), 'warning')
})

test('deriveSeverity falls back to error', () => {
  assert.equal(deriveSeverity('PDF render failed', 'Font "Inter" is not embedded'), 'error')
})

test('getEntrySeverity trusts valid stored severity and derives otherwise', () => {
  assert.equal(getEntrySeverity({ title: 'x', diagnostic: '', severity: 'critical' }), 'critical')
  assert.equal(getEntrySeverity({ title: 'x', diagnostic: 'HTTP 401 Unauthorized' }), 'warning')
  assert.equal(getEntrySeverity({ title: 'x', diagnostic: '', severity: 'nope' }), 'error')
})

test('persisted entries without severity hydrate to a derived default', () => {
  const entries = errorRegistry.getAll()
  assert.equal(entries.find((entry) => entry.id === 'legacy-critical')?.severity, 'critical')
  assert.equal(entries.find((entry) => entry.id === 'stored-warning')?.severity, 'warning')
  assert.equal(entries.find((entry) => entry.id === 'legacy-invalid')?.severity, 'error')
})

test('new entries carry a derived severity without changing add()', () => {
  const id = errorRegistry.add('Connection lost', 'HTTP 502 Bad Gateway')
  assert.equal(typeof id, 'string')
  assert.equal(errorRegistry.getById(id)?.severity, 'critical')
})
