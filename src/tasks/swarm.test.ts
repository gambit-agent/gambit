import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { fakeAgentRunner } from '../tools/test-fixtures'
import { createAgentToolMap } from '../tools'
import { AgentTaskRunner } from './agent-task-runner'
import { TaskRuntime } from './task-runtime'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'gambit-tasks-swarm-'))
  setUserGambitDirectoryForTesting(root)
})

afterEach(async () => {
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true })
})

test('background batches return ordered IDs, enforce concurrency and cancel queued work', async () => {
  const taskRuntime = new TaskRuntime()
  const gate = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const calls: string[] = []
  const agentTaskRunner = new AgentTaskRunner(
    taskRuntime,
    fakeAgentRunner(async (options) => {
      calls.push(options.prompt)
      started.resolve()
      await gate.promise
      return { output: options.prompt, summary: 'done' }
    }),
    async () => ({}),
  )
  const controller = new AbortController()
  const tools = await createAgentToolMap({
    taskRuntime,
    agentTaskRunner,
    signal: controller.signal,
    sessionId: 'async-batch',
    agentExecutionOptions: {
      apiKey: '',
      modelId: 'fake',
      baseSystemPrompt: '',
    },
  })
  const agents = ['alpha', 'beta', 'gamma'].map((prompt) => ({
    prompt,
    description: prompt,
  }))
  const result = await tools.runAgents.execute({
    background: true,
    concurrency: 1,
    agents,
  })
  const ids: string[] = JSON.parse(String(result)).taskIds
  expect(ids).toHaveLength(3)
  await started.promise
  controller.abort()
  const tasks = taskRuntime.getSnapshot().tasks
  expect(ids.map((id) => tasks.find((t) => t.id === id)?.title)).toEqual([
    'alpha',
    'beta',
    'gamma',
  ])
  const queued = tasks.filter((t) => t.status === 'pending')
  expect(queued).toHaveLength(2)
  const cancelled = queued[0]!
  const firstDone = taskRuntime.waitForTasks(ids, {
    mode: 'any',
    timeoutMs: 1500,
  })
  await taskRuntime.cancelTask(cancelled.id)
  await expect(firstDone).resolves.toMatchObject([
    { id: cancelled.id, status: 'cancelled' },
  ])
  expect(calls).toHaveLength(1)
  gate.resolve()
  const done = await taskRuntime.waitForTasks(ids, { timeoutMs: 2000 })
  expect(done.filter((t) => t.status === 'completed')).toHaveLength(2)
  expect(calls).not.toContain(cancelled.title)
  expect(calls).toHaveLength(2)
})

test('task tools only observe and cancel work owned by the current conversation', async () => {
  const taskRuntime = new TaskRuntime()
  const task = await taskRuntime.createTask({
    kind: 'agent',
    sessionId: 'other',
    title: 'Other',
    background: true,
  })
  const tools = await createAgentToolMap({ taskRuntime, sessionId: 'mine' })
  expect(await tools.listTasks.execute({})).toEqual([])
  expect(await tools.cancelTask.execute({ taskId: task.id })).toContain(
    'Task not found',
  )
  expect(await tools.getTaskStatus.execute({ taskId: task.id })).toContain(
    'Task not found',
  )
  await expect(
    tools.waitForTasks.execute({ taskIds: [task.id] }),
  ).rejects.toThrow('Task not found')
  await expect(
    tools.readTaskOutput.execute({ taskId: task.id }),
  ).rejects.toThrow('Task not found')
  expect((await taskRuntime.getTask(task.id))?.status).toBe('pending')
})

test('batched progress emits one snapshot and terminal outcomes survive late writes', async () => {
  const runtime = new TaskRuntime()
  const task = await runtime.createTask({
    kind: 'agent',
    title: 'demo',
    background: true,
  })
  let snapshots = 0
  const unsubscribe = runtime.subscribe(() => snapshots++)
  await Promise.all([
    runtime.updateTask(task.id, { progressSummary: 'progress' }),
    runtime.updateTask(task.id, { status: 'cancelled' }),
    runtime.updateTask(task.id, { status: 'completed' }),
  ])
  unsubscribe()
  expect(snapshots).toBe(1)
  expect(await runtime.getTask(task.id)).toMatchObject({
    status: 'cancelled',
    progressSummary: 'progress',
  })
})
