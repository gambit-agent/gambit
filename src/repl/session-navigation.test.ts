import { expect, test } from 'bun:test'

import type { TaskRecord } from '../tasks/task-types'
import type { SessionRun } from './session-runs'
import { canOpenSession, getDrawerRows } from './session-navigation'

function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id,
    kind: 'agent',
    title: `Agent · ${id}`,
    status: 'running',
    background: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function run(id: string, title: string, running = false, failed = false): SessionRun {
  return { id, kind: 'swarm', title, messages: [], running, failed }
}

test('opens agents and runs, not shell or workflow tasks, and offers Main only in the switcher', () => {
  const tasks = [task('a'), task('sh', { kind: 'shell' }), task('wf', { kind: 'workflow' })]
  const rows = getDrawerRows(tasks, [run('r', 'fix parser')], false, 'all', '')
  expect(rows.map((row) => row.id)).toEqual(['run:r', 'task:a', 'task:sh', 'task:wf'])
  expect(rows.filter((row) => canOpenSession(row)).map((row) => row.id)).toEqual([
    'run:r',
    'task:a',
  ])

  const switcher = getDrawerRows(tasks, [], true, 'all', '')
  expect(switcher[0]?.kind).toBe('main')
  expect(canOpenSession(switcher[0])).toBe(true)
})

test('keeps older completed agents beyond the footer preview limit', () => {
  const tasks = Array.from({ length: 12 }, (_, index) =>
    task(`a${index}`, { status: 'completed' }),
  )
  const rows = getDrawerRows(tasks, [], false, 'all', '')
  expect(rows).toHaveLength(12)
  expect(rows.at(-1)?.id).toBe('task:a11')
})

test('filters and searches runs together with agent tasks, and finds Main by name', () => {
  const tasks = [task('a', { title: 'Agent · trace parser' })]
  const runs = [run('new', 'fix parser', true), run('old', 'bench tokens')]
  expect(getDrawerRows(tasks, runs, false, 'running', '').map((row) => row.id)).toEqual([
    'run:new',
    'task:a',
  ])
  expect(getDrawerRows(tasks, runs, false, 'all', 'tokens').map((row) => row.id)).toEqual([
    'run:old',
  ])
  expect(getDrawerRows(tasks, runs, true, 'all', 'main').map((row) => row.id)).toEqual(['main'])
})

test('a failed run is listed under failed rather than done and is hidden by the done filter', () => {
  const runs = [run('broken', 'fix parser', false, true), run('ok', 'bench tokens')]
  expect(getDrawerRows([], runs, false, 'all', '').map((row) => row.id)).toEqual([
    'run:broken',
    'run:ok',
  ])
  expect(getDrawerRows([], runs, false, 'failed', '').map((row) => row.id)).toEqual(['run:broken'])
  expect(getDrawerRows([], runs, false, 'done', '').map((row) => row.id)).toEqual(['run:ok'])
})
