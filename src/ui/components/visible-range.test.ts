import { expect, test } from 'bun:test'

import { getVisibleRange, sumRows } from './visible-range'

const rows = Array.from({ length: 1_000 }, () => 4)
const base = { rows, gap: 1, viewportRows: 40 }

test('builds what is in view and one screen more on both sides', () => {
  const { start, end } = getVisibleRange({ ...base, top: 2_000 })
  expect(sumRows(rows, 1, 0, start)).toBe(1_960)
  expect(sumRows(rows, 1, 0, end)).toBe(2_080)
})

test('follows the end without a scroll position', () => {
  expect(getVisibleRange({ ...base, top: null })).toEqual({ start: 983, end: 1_000 })
  expect(getVisibleRange({ ...base, rows: [], top: null })).toEqual({ start: 0, end: 0 })
  expect(getVisibleRange({ ...base, rows: [500], top: null })).toEqual({ start: 0, end: 1 })
})

test('keeps the range while it covers enough', () => {
  const previous = getVisibleRange({ ...base, top: 2_000 })

  expect(getVisibleRange({ ...base, top: 2_015, previous })).toEqual(previous)
  expect(getVisibleRange({ ...base, top: 2_030, previous })).not.toEqual(previous)
})

test('takes in new items at the end, and lets go of old ones now and then', () => {
  let previous = getVisibleRange({ ...base, top: null })
  const { start } = previous
  const list = [...rows]
  let changes = 0
  for (let index = 0; index < 200; index += 1) {
    list.push(4)
    const next = getVisibleRange({ ...base, rows: list, top: null, previous })
    expect(next.end).toBe(list.length)
    if (next.start !== previous.start) changes += 1
    previous = next
  }
  expect(previous.start).toBeGreaterThan(start)
  expect(previous.end - previous.start).toBeLessThan(30)
  expect(changes).toBeLessThan(30)
})

test('copes with a list that became shorter', () => {
  const previous = { start: 900, end: 950 }
  const { start, end } = getVisibleRange({ ...base, rows: rows.slice(0, 20), top: 0, previous })
  expect(start).toBe(0)
  expect(end).toBeLessThanOrEqual(20)
  expect(end).toBeGreaterThan(8)
})
