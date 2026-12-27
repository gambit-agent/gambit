import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../../config'
import { writeJsonlEntries } from '../../session/jsonl'
import { getTaskStorePath } from '../../session/session-paths'
import { setUserGambitDirectoryForTesting } from '../../session/user-data-paths'
import { writeTaskOutput } from '../../tasks/task-output'
import { TaskRuntime } from '../../tasks/task-runtime'
import { createTaskTools } from './task-tools'

let root = ''
let originalRoot = ''

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'gambit-task-tools-'))
  originalRoot = workspaceRoot
  setWorkspaceRootForTesting(root)
  setUserGambitDirectoryForTesting(root)
})

afterEach(async () => {
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true })
})

test('readTaskOutput returns bounded recent output', async () => {
  const tool = createTaskTools().find((candidate) => candidate.id === 'readTaskOutput')
  if (!tool) {
    throw new Error('readTaskOutput tool not found')
  }

  await writeTaskOutput('task-1', 'alpha\nbeta\ngamma\n')

  const output = await tool.execute({ taskId: 'task-1', maxBytes: 6 } as never, {} as never)

  expect(output).toBe('[showing last 6 bytes]\ngamma\n')
})

test('an archived task still answers to its id, but only in its own conversation', async () => {
  const listed = { id: 'shell-0', kind: 'shell', title: 'Shell', background: false, createdAt: '2026-01-01T00:00:00.000Z', sessionId: 'mine' }
  await writeJsonlEntries(getTaskStorePath(root), Array.from({ length: 400 }, (_, index) => ({
    ...listed, id: `shell-${index}`, status: 'completed', finishedAt: new Date(1_800_000_000_000 + index).toISOString(),
  })))
  const taskRuntime = new TaskRuntime()
  await taskRuntime.initialize()
  expect(taskRuntime.getSnapshot().tasks.some(({ id }) => id === 'shell-5')).toBe(false)
  await writeTaskOutput('shell-5', 'the old output')

  const run = async (id: string, input: object, sessionId = 'mine') =>
    createTaskTools().find((tool) => tool.id === id)!.execute(input as never, { taskRuntime, sessionId } as never)
  expect(await run('getTaskStatus', { taskId: 'shell-5' })).toMatchObject({ status: 'completed' })
  expect(await run('readTaskOutput', { taskId: 'shell-5' })).toBe('the old output')
  expect(await run('waitForTasks', { taskIds: ['shell-5', 'shell-399'] })).toMatchObject([{ status: 'completed' }, { status: 'completed' }])
  expect(await run('cancelTask', { taskId: 'shell-5' })).toMatchObject({ status: 'completed' })

  expect(await run('getTaskStatus', { taskId: 'shell-5' }, 'another')).toBe('Task not found: shell-5')
  await expect(run('readTaskOutput', { taskId: 'shell-5' }, 'another')).rejects.toThrow('Task not found: shell-5')
  await expect(run('waitForTasks', { taskIds: ['shell-5'] }, 'another')).rejects.toThrow('Task not found: shell-5')
  expect(await run('cancelTask', { taskId: 'missing' })).toBe('Task not found: missing')
})
