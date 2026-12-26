import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { AgentRunnerOptions, AgentRunnerResult } from '../agents/agent-runner'
import { setWorkspaceRootForTesting, workspaceRoot as originalWorkspaceRoot } from '../config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { fakeAgentRunner } from '../tools/test-fixtures'
import { AgentTaskRunner } from './agent-task-runner'
import { TaskRuntime } from './task-runtime'

let root = ''
const model = { apiKey: 'key', modelId: 'vendor/model', baseSystemPrompt: '' }

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'gambit-agent-messaging-'))
  setWorkspaceRootForTesting(root)
  setUserGambitDirectoryForTesting(root)
})

afterEach(async () => {
  setUserGambitDirectoryForTesting(null)
  setWorkspaceRootForTesting(originalWorkspaceRoot)
  await rm(root, { recursive: true, force: true })
})

async function createRunner(run: (options: AgentRunnerOptions, call: number) => Promise<string>) {
  const runtime = new TaskRuntime()
  await runtime.initialize()
  const ended: string[] = []
  const calls: AgentRunnerOptions[] = []
  const runner = new AgentTaskRunner(runtime, fakeAgentRunner(async (options): Promise<AgentRunnerResult> => {
    const output = await run(options, calls.push(options))
    await options.saveMessages?.([...(options.history ?? []), { role: 'user', content: options.prompt }, { role: 'assistant', content: output }])
    return { output, summary: output }
  }), async () => ({}), (task, output) => ended.push(`${task.title}: ${task.status}: ${output}`))
  return { runtime, runner, ended, calls }
}

test('two messages to a finished agent start one run, and both arrive', async () => {
  const release = Promise.withResolvers<void>()
  const { runner, calls } = await createRunner(async (_options, call) => {
    if (call === 2) await release.promise
    return `reply ${call}`
  })
  const { task } = await runner.run({ ...model, role: 'worker', prompt: 'x', background: false })
  const [first, second] = await Promise.all(['a', 'b'].map((message) =>
    runner.message({ ...model, taskId: task.id, message, background: true })))
  expect([first!.delivered, second!.delivered]).toEqual([false, true])
  release.resolve()
  await runner.waitForDetached()
  expect(calls).toHaveLength(2)
  expect(calls[1]!.prompt).toBe('a')
  expect(calls[1]!.mailbox?.take().join()).toContain('b')
})

test('an agent can only message agents it started', async () => {
  const { runner } = await createRunner(async () => 'done')
  const { task } = await runner.run({ ...model, role: 'worker', prompt: 'x', background: false, sessionId: 's' })
  const send = (agentTaskId?: string, sessionId = 's') => runner.message({
    ...model, taskId: task.id, message: 'm', background: false, sessionId, agentExecutionOptions: { ...model, agentTaskId },
  })
  await expect(send('someone-else')).rejects.toThrow('only message agents it started')
  await expect(send(undefined, 'other-conversation')).rejects.toThrow('Agent not found')
  expect((await send()).delivered).toBe(false)
})

test('a cancelled agent can continue, and is told it was cut off', async () => {
  const { runtime, runner, calls } = await createRunner(async (options, call) => {
    if (call === 1) {
      await options.saveMessages?.([{ role: 'user', content: 'x' }])
      await new Promise((_resolve, reject) => options.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    }
    return 'finished now'
  })
  const { task } = await runner.run({ ...model, role: 'worker', prompt: 'x', background: true })
  while (calls.length === 0) await Bun.sleep(1)
  await Bun.sleep(20)
  await runtime.cancelTask(task.id)
  // Sent while the run may still be winding down.
  const reply = await runner.message({ ...model, taskId: task.id, message: 'go on', background: false })
  expect(reply).toMatchObject({ delivered: false, output: 'finished now', task: { id: task.id, status: 'completed' } })
  expect(calls[1]!.prompt).toMatch(/^\[You were stopped before you finished[\s\S]+go on$/)
  expect(calls[1]!.history).toEqual([{ role: 'user', content: 'x' }])
})

test('an agent without saved context says so', async () => {
  const { runner } = await createRunner(async () => {
    throw new Error('no connection')
  })
  const { task } = await runner.run({ ...model, role: 'worker', prompt: 'x', background: true })
  await runner.waitForDetached()
  await expect(runner.message({ ...model, taskId: task.id, message: 'm' })).rejects.toThrow('left no saved context')
})

test('results are reported once: not when someone waits for them, and not when cancelled', async () => {
  let release = Promise.withResolvers<void>()
  const { runtime, runner, ended } = await createRunner(async (options) => {
    await Promise.race([release.promise, new Promise((resolve) => options.signal?.addEventListener('abort', resolve))])
    return 'out'
  })
  const start = (title: string) => runner.run({ ...model, role: 'worker', prompt: 'x', title, background: true })

  const awaited = await start('awaited')
  const waiting = runtime.waitForTasks([awaited.task.id])
  release.resolve()
  await waiting
  await runner.waitForDetached()

  release = Promise.withResolvers()
  const cancelled = await start('cancelled')
  await runtime.cancelTask(cancelled.task.id)
  await start('reported')
  release.resolve()
  await runner.waitForDetached()
  expect(ended).toEqual(['reported: completed: out'])
})
