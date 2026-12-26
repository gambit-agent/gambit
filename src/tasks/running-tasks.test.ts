import { expect, test } from 'bun:test'

import { fakeTask } from '../tools/test-fixtures'
import { describeRunningTask, getRunningTasks } from './running-tasks'
import type { TaskRecord } from './task-types'

const task = (id: string, overrides: Partial<TaskRecord> = {}, startedBy?: string) =>
  fakeTask({ id, title: id, status: 'running', background: true, sessionId: 'c', metadata: { startedBy }, ...overrides })

test('an agent and what it runs count as one job, until the agent is gone', () => {
  const nested = [task('command', { kind: 'shell' }, 'agent'), task('helper', {}, 'agent')]
  const ids = (tasks: TaskRecord[]) => getRunningTasks(tasks, 'c').map(({ id }) => id)
  expect(ids([task('agent'), ...nested, task('own command', { kind: 'shell' })])).toEqual(['agent', 'own command'])
  expect(ids([task('agent', { status: 'completed' }), ...nested])).toEqual(['command', 'helper'])
  expect(ids([task('elsewhere', { sessionId: 'other' }), task('awaited', { background: false })])).toEqual([])
})

test('describes a job on one line', () => {
  const started = '2026-01-01T00:00:00.000Z'
  const line = describeRunningTask(
    task('t1', { title: 'Fix parser', startedAt: started, progressSummary: 'Reading\n  a.ts' }),
    Date.parse(started) + 65_000,
  )
  expect(line).toBe('- "Fix parser" (agent task t1, running 1m 5s): Reading a.ts')
  expect(describeRunningTask(task('t2', { status: 'pending' }))).toBe('- "t2" (agent task t2, queued)')
})
