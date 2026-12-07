import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LOG_PAGE_SIZE,
  getPageCount,
  clampPage,
  getPageItems,
} from '@/pages/settings/systemLogPagination'

test('getPageCount covers empty, exact and partial pages', () => {
  assert.equal(getPageCount(0), 1, 'an empty list still has one page')
  assert.equal(getPageCount(-5), 1)
  assert.equal(getPageCount(1), 1)
  assert.equal(getPageCount(LOG_PAGE_SIZE), 1)
  assert.equal(getPageCount(LOG_PAGE_SIZE + 1), 2)
  assert.equal(getPageCount(200), 8, 'the 200-entry ring buffer needs 8 pages')
})

test('clampPage keeps 1-based pages inside the valid range', () => {
  assert.equal(clampPage(0, 60), 1)
  assert.equal(clampPage(-3, 60), 1)
  assert.equal(clampPage(99, 60), 3)
  assert.equal(clampPage(2.9, 60), 2, 'fractional pages truncate')
  assert.equal(clampPage(Number.NaN, 60), 1)
  assert.equal(clampPage(3, 0), 1, 'an empty list clamps to page 1')
})

test('getPageItems slices the requested page and clamps stale pages', () => {
  const items = Array.from({ length: 60 }, (_, i) => i)
  assert.deepEqual(getPageItems(items, 1), items.slice(0, 25))
  assert.deepEqual(getPageItems(items, 2), items.slice(25, 50))
  assert.deepEqual(getPageItems(items, 3), items.slice(50, 60))
  assert.deepEqual(getPageItems(items, 99), items.slice(50, 60), 'a stale page falls back to the last page')
  assert.deepEqual(getPageItems(items, 2, 10), items.slice(10, 20), 'custom page size is honoured')
  assert.deepEqual(getPageItems([], 4), [])
})
