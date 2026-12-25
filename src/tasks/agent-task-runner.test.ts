import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { AgentRole } from '../agents/agent-types'
import { setWorkspaceRootForTesting, workspaceRoot as originalWorkspaceRoot } from '../config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { AgentTaskRunner } from './agent-task-runner'
import { TaskRuntime } from './task-runtime'
import { fakeAgentRunner } from '../tools/test-fixtures'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'gambit-agent-task-runner-'))
  setWorkspaceRootForTesting(root)
  setUserGambitDirectoryForTesting(root)
})

afterEach(async () => {
  setUserGambitDirectoryForTesting(null)
  setWorkspaceRootForTesting(originalWorkspaceRoot)
  await rm(root, { recursive: true, force: true })
})

test('streamBatch cancels already launched agents when another launch fails', async () => {
  const runtime = new TaskRuntime()
  await runtime.initialize()
  const agentRunner = fakeAgentRunner(async ({ signal }: { signal?: AbortSignal }) => {
    await new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve(), { once: true }))
    throw new Error('cancelled')
  })
  const runner = new AgentTaskRunner(runtime, agentRunner, async () => ({}))

  await expect(
    runner.runBatch({
      agents: [
        { role: 'worker', prompt: 'keep running' },
        // intentionally invalid: exercises the unknown-role launch failure path.
        { role: 'missing' as unknown as AgentRole, prompt: 'fail during launch' },
      ],
      apiKey: 'test-key',
      modelId: 'test-model',
      baseSystemPrompt: 'base',
    }),
  ).rejects.toThrow('Unknown agent role: missing')

  const [task] = runtime.getSnapshot().tasks
  expect(task).toMatchObject({
    kind: 'agent',
    status: 'cancelled',
  })
})

test('only failures of agents nobody is awaiting are reported', async () => {
  const runtime = new TaskRuntime()
  await runtime.initialize()
  const failures: string[] = []
  const agentRunner = fakeAgentRunner(async () => {
    throw new Error('usage limit reached')
  })
  const runner = new AgentTaskRunner(runtime, agentRunner, async () => ({}), (task) => {
    failures.push(`${task.title}: ${task.status}: ${task.error}`)
  })
  const shared = { apiKey: 'test-key', modelId: 'test-model', baseSystemPrompt: 'base' }

  // Awaited batches return each error to the caller, so a notice would be noise.
  const awaited = await runner.runBatch({ ...shared, agents: [{ role: 'worker', prompt: 'a', title: 'awaited' }] })
  expect(awaited.tasks[0]?.task.error).toBe('usage limit reached')

  const detached = await runner.runBatch({
    ...shared,
    background: true,
    agents: [{ role: 'worker', prompt: 'b', title: 'batch' }],
  })
  const single = await runner.run({ ...shared, background: true, role: 'worker', prompt: 'c', title: 'single' })
  await runtime.waitForTasks([...detached.tasks.map(({ task }) => task.id), single.task.id])
  await Bun.sleep(0)
  expect(failures.sort()).toEqual(['batch: failed: usage limit reached', 'single: failed: usage limit reached'])
})
