import { expect, test } from 'bun:test'

import { formatInterval, formatWhen, getNextTime, parseDuration, parseTime, splitInterval } from './loop-schedule'

const MINUTE = 60_000

test('intervals are read the way people write them', () => {
  expect(['5m', '1h30m', '2 hours', '1 hour 30 minutes', 'day', '90s', '1.5h'].map(parseDuration)).toEqual(
    [5 * MINUTE, 90 * MINUTE, 120 * MINUTE, 90 * MINUTE, 1440 * MINUTE, 90_000, 90 * MINUTE],
  )
  expect(['', 'soon', '5', '5x', 'm', '0m'].map(parseDuration)).toEqual([null, null, null, null, null, null])
})

test('an interval comes first or last, and other numbers are left alone', () => {
  expect(splitInterval('5m look at the build')).toEqual({ everyMs: 5 * MINUTE, rest: 'look at the build' })
  expect(splitInterval('every 2 hours look')).toEqual({ everyMs: 120 * MINUTE, rest: 'look' })
  expect(splitInterval('look at the build every 5 minutes')).toEqual({ everyMs: 5 * MINUTE, rest: 'look at the build' })
  expect(splitInterval('/review every hour')).toEqual({ everyMs: 60 * MINUTE, rest: '/review' })
  for (const text of ['fix 5 bugs', 'check every file', 'every test should pass', '5 minutes of fame']) {
    expect(splitInterval(text)).toEqual({ rest: text })
  }
})

test('a clock time is the next one, a date has to be complete', () => {
  const now = new Date(2026, 11, 26, 18, 0)
  expect(parseTime('18:30', now)).toEqual(new Date(2026, 11, 26, 18, 30))
  expect(parseTime('09:00', now)).toEqual(new Date(2026, 11, 27, 9, 0))
  expect(parseTime('2027-01-05 09:00', now)).toEqual(new Date(2027, 0, 5, 9, 0))
  expect(['25:00', '9', 'tomorrow', '2027-01-05'].map((text) => parseTime(text, now))).toEqual([null, null, null, null])
  expect(formatWhen(new Date(2026, 11, 26, 18, 30), now)).toBe('18:30')
  expect(formatWhen(new Date(2026, 11, 27, 9, 5), now)).toBe('Dec 27 09:05')
})

test('missed times are not made up for, and the rhythm stays', () => {
  expect(getNextTime(0, 10, 3)).toBe(10)
  expect(getNextTime(0, 10, 10)).toBe(20)
  expect(getNextTime(0, 10, 57)).toBe(60)
  expect(formatInterval(90 * MINUTE)).toBe('1h30m')
})
