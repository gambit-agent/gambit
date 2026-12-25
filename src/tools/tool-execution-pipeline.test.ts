import { expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { z } from 'zod'

import { HookManager } from '../hooks/plugin-hooks'
import { DefaultToolExecutionPipeline } from './tool-execution-pipeline'
import { createToolRegistry } from './tool-registry'

const pipelineOptions = {
  workspaceRoot: tmpdir(),
  outputDirectory: path.join(tmpdir(), 'gambit-pipeline-test'),
}

function createEchoRegistry() {
  return createToolRegistry([
    {
      id: 'echo',
      displayName: 'Echo',
      description: 'Echo input',
      inputSchema: z.object({ value: z.string(), injected: z.boolean().optional() }),
      execute: async (input) => `${input.value}:${input.injected === true}`,
    },
  ])
}

test('fires each tool lifecycle hook exactly once per call', async () => {
  const calls = { before: 0, after: 0, event: 0 }
  const manager = HookManager.fromHooks([
    {
      filePath: 'inline',
      hooks: {
        event: () => {
          calls.event += 1
        },
        'tool.execute.before': (_input, output) => {
          calls.before += 1
          const args = output.args && typeof output.args === 'object' ? output.args : {}
          output.args = { ...args, injected: true }
        },
        'tool.execute.after': (_input, output) => {
          calls.after += 1
          output.output = `hooked:${output.output}`
          output.summary = 'hooked summary'
        },
      },
    },
  ])

  const pipeline = new DefaultToolExecutionPipeline(createEchoRegistry(), pipelineOptions)
  const result = await pipeline.run('echo', { value: 'hello' }, { hookManager: manager })

  // The named hooks are the only delivery channel: the generic `event` hook no
  // longer receives a duplicate tool.execute.before/.after notification.
  expect(calls).toEqual({ before: 1, after: 1, event: 0 })
  expect(result.input).toEqual({ value: 'hello', injected: true })
  expect(result.output).toBe('hooked:hello:true')
  expect(result.summary).toBe('hooked summary')
})

test('fires both hooks once when the tool throws', async () => {
  const calls = { before: 0, after: 0, event: 0 }
  const afterPayloads: Array<{ output: unknown; metadata?: Record<string, unknown> }> = []
  const manager = HookManager.fromHooks([
    {
      filePath: 'inline',
      hooks: {
        event: () => {
          calls.event += 1
        },
        'tool.execute.before': () => {
          calls.before += 1
        },
        'tool.execute.after': (_input, output) => {
          calls.after += 1
          afterPayloads.push({ output: output.output, metadata: output.metadata })
        },
      },
    },
  ])

  const registry = createToolRegistry([
    {
      id: 'boom',
      displayName: 'Boom',
      description: 'Always fails',
      inputSchema: z.object({}),
      execute: async () => {
        throw new Error('kaboom')
      },
    },
  ])
  const pipeline = new DefaultToolExecutionPipeline(registry, pipelineOptions)

  await expect(pipeline.run('boom', {}, { hookManager: manager })).rejects.toThrow('kaboom')

  expect(calls).toEqual({ before: 1, after: 1, event: 0 })
  expect(afterPayloads).toEqual([
    { output: undefined, metadata: { status: 'failed', error: 'kaboom' } },
  ])
})

test('fires both hooks once when input validation fails', async () => {
  const calls = { before: 0, after: 0, event: 0 }
  const manager = HookManager.fromHooks([
    {
      filePath: 'inline',
      hooks: {
        event: () => {
          calls.event += 1
        },
        'tool.execute.before': () => {
          calls.before += 1
        },
        'tool.execute.after': () => {
          calls.after += 1
        },
      },
    },
  ])

  const pipeline = new DefaultToolExecutionPipeline(createEchoRegistry(), pipelineOptions)

  await expect(pipeline.run('echo', { value: 123 }, { hookManager: manager })).rejects.toThrow()

  expect(calls).toEqual({ before: 1, after: 1, event: 0 })
})

test('does not replay tool.execute.after when the hook itself throws', async () => {
  let afterCalls = 0
  const manager = HookManager.fromHooks([
    {
      filePath: 'inline',
      hooks: {
        'tool.execute.after': () => {
          afterCalls += 1
          throw new Error('hook boom')
        },
      },
    },
  ])

  const pipeline = new DefaultToolExecutionPipeline(createEchoRegistry(), pipelineOptions)

  await expect(pipeline.run('echo', { value: 'hello' }, { hookManager: manager })).rejects.toThrow('hook boom')
  expect(afterCalls).toBe(1)
})
