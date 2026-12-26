import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { formatUsd, NO_TOKENS, parseAmount, type UsageSource } from '../lib/usage-types'
import { SpendingLimitError, sumUsage, UsageTracker } from './usage-tracker'
import { setUserGambitDirectoryForTesting } from './user-data-paths'

let root = ''
const trackers: UsageTracker[] = []
const createTracker = (limit?: number) => {
  const tracker = new UsageTracker(root, limit ?? null)
  trackers.push(tracker)
  return tracker
}
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'gambit-usage-'))
  setUserGambitDirectoryForTesting(root)
})
afterEach(async () => {
  await Promise.all(trackers.splice(0).map((tracker) => tracker.flush()))
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

const spend = async (tracker: UsageTracker, costUsd: number, conversationId = 'a', source: UsageSource = 'conversation', signal?: AbortSignal) => {
  const meter = tracker.createMeter({ conversationId, source, taskId: source === 'agent' ? 'task' : undefined })
  await meter.beforeRequest(signal)
  meter.record({ ...NO_TOKENS, input: 100, modelId: 'm', costUsd, basis: 'billed' })
}
const spentIn = (tracker: UsageTracker, conversationId = 'a') => sumUsage(tracker.getEntries(conversationId)).costUsd

test('is kept with the conversation and by day', async () => {
  const tracker = createTracker()
  await spend(tracker, 0.25)
  await spend(tracker, 0.5, 'a', 'agent')
  await spend(tracker, 2, 'b')
  await tracker.setLimit('a', 5)
  await tracker.flush()
  const later = createTracker()
  await later.load('a')
  expect(sumUsage(later.getEntries('a'))).toMatchObject({ costUsd: 0.75, requests: 2, input: 200, isEstimated: false })
  expect(later.getEntries('a')[1]).toMatchObject({ source: 'agent', taskId: 'task' })
  expect(later.getLimit('a')).toBe(5)
  expect((await later.sumDays(1)).costUsd).toBe(2.75)
})

test('at the limit, everything waits for one answer', async () => {
  const tracker = createTracker(1)
  const questions: Array<(answer: { limit: number | null } | 'stop') => void> = []
  tracker.onLimit = () => new Promise((resolve) => { questions.push(resolve) })
  await spend(tracker, 1)
  const waiting = [spend(tracker, 0.1), spend(tracker, 0.1, 'a', 'agent'), spend(tracker, 0.1, 'a', 'agent')]
  await Bun.sleep(5)
  expect(questions).toHaveLength(1)
  // Suggestions do not ask, and other conversations go on.
  await expect(spend(tracker, 0.1, 'a', 'suggestion')).rejects.toThrow(SpendingLimitError)
  await spend(tracker, 0.5, 'b')
  expect(spentIn(tracker)).toBe(1)
  questions[0]!({ limit: 2 })
  await Promise.all(waiting)
  expect(spentIn(tracker)).toBeCloseTo(1.3)
  expect([tracker.getLimit('a'), tracker.getLimit('b')]).toEqual([2, 1])
})

test('stopping stops all, until the user sends something again', async () => {
  const tracker = createTracker(1)
  let asked = 0
  tracker.onLimit = async () => {
    asked += 1
    return 'stop'
  }
  await spend(tracker, 1)
  await expect(spend(tracker, 1)).rejects.toThrow('Stopped at the spending limit: $1.00 of $1.00 spent.')
  await expect(spend(tracker, 1, 'a', 'agent')).rejects.toThrow(SpendingLimitError)
  expect(asked).toBe(1)
  tracker.resume('a')
  await expect(spend(tracker, 1)).rejects.toThrow(SpendingLimitError)
  expect(asked).toBe(2)
  // Without anyone to ask, it stops as well.
  tracker.onLimit = undefined
  tracker.resume('a')
  await expect(spend(tracker, 1)).rejects.toThrow(SpendingLimitError)
})

test('cancelling the work takes the question back', async () => {
  const tracker = createTracker(1)
  let isWithdrawn = false
  tracker.onLimit = (_reached, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      isWithdrawn = true
      reject(new Error('withdrawn'))
    })
  })
  await spend(tracker, 1)
  const cancel = new AbortController()
  const waiting = spend(tracker, 1, 'a', 'conversation', cancel.signal)
  await Bun.sleep(5)
  cancel.abort(new Error('cancelled'))
  await expect(waiting).rejects.toThrow('cancelled')
  expect(isWithdrawn).toBe(true)
})

test('reads and writes amounts', () => {
  expect(['5', '$2.50', '2,50', '.5', '3 usd', '1$'].map(parseAmount)).toEqual([5, 2.5, 2.5, 0.5, 3, 1])
  expect(['', '0', '-1', 'five', '1 2', '1e9x', 'Infinity'].map(parseAmount)).toEqual(Array.from({ length: 7 }, () => null))
  expect([0, 0.0042, 0.5, 12.345].map((amount) => formatUsd(amount))).toEqual(['$0.00', '$0.0042', '$0.50', '$12.35'])
  expect(formatUsd(1, true)).toBe('~$1.00')
})
