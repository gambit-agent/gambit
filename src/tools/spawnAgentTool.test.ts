import { expect, test } from 'bun:test'

import { DEFAULT_MAX_DELEGATION_DEPTH, maxDelegationDepth } from '../config'
import type { RunAgentBatchInput, RunAgentTaskInput } from '../tasks/agent-task-runner'
import { createRuntimeToolRegistry } from './index'
import { createToolExecutor } from './tool-executor'
import { fakeAgentTaskRunner } from './test-fixtures'

test('default nested delegation depth is five', () => {
  expect(DEFAULT_MAX_DELEGATION_DEPTH).toBe(5)
})

test('spawnAgent passes incremented delegation depth to child agents', async () => {
  const registry = await createRuntimeToolRegistry({ includeSpawnAgent: true, includeMCPTools: false })
  const executor = createToolExecutor(registry)
  const captured: RunAgentTaskInput[] = []
  const agentTaskRunner = fakeAgentTaskRunner({ capturedRuns: captured })

  const result = await executor.execute(
    'spawnAgent',
    { role: 'worker', prompt: 'inspect', background: false },
    {
      agentTaskRunner,
      agentExecutionOptions: {
        apiKey: 'test-key',
        modelId: 'test-model',
        baseSystemPrompt: 'base',
        delegationDepth: 1,
        maxDelegationDepth: 3,
        maxSteps: 123,
      },
    },
  )

  expect(result.output).toContain('child output')
  expect(captured[0]?.agentExecutionOptions?.delegationDepth).toBe(2)
  expect(captured[0]?.agentExecutionOptions?.maxDelegationDepth).toBe(3)
  expect(captured[0]?.agentExecutionOptions?.maxSteps).toBe(123)
})

test('spawnAgent uses configured default max depth when omitted by context', async () => {
  const registry = await createRuntimeToolRegistry({ includeSpawnAgent: true, includeMCPTools: false })
  const executor = createToolExecutor(registry)
  const captured: RunAgentTaskInput[] = []
  const agentTaskRunner = fakeAgentTaskRunner({ capturedRuns: captured })

  await executor.execute(
    'spawnAgent',
    { role: 'worker', prompt: 'inspect', background: false },
    {
      agentTaskRunner,
      agentExecutionOptions: {
        apiKey: 'test-key',
        modelId: 'test-model',
        baseSystemPrompt: 'base',
        delegationDepth: 1,
      },
    },
  )

  expect(captured[0]?.agentExecutionOptions?.delegationDepth).toBe(2)
  expect(captured[0]?.agentExecutionOptions?.maxDelegationDepth).toBe(maxDelegationDepth)
})

test('runAgents starts a concurrent batch with incremented delegation depth', async () => {
  const registry = await createRuntimeToolRegistry({ includeSpawnAgent: true, includeMCPTools: false })
  const executor = createToolExecutor(registry)
  const captured: RunAgentBatchInput[] = []
  const agentTaskRunner = fakeAgentTaskRunner({ capturedBatches: captured })

  const result = await executor.execute(
    'runAgents',
    {
      agents: [
        { role: 'explorer', prompt: 'inspect a', description: 'first' },
        { role: 'worker', prompt: 'inspect b', description: 'second' },
      ],
    },
    {
      agentTaskRunner,
      agentExecutionOptions: {
        apiKey: 'test-key',
        modelId: 'test-model',
        baseSystemPrompt: 'base',
        delegationDepth: 1,
        maxDelegationDepth: 3,
        maxSteps: 123,
      },
    },
  )

  expect(result.output).toContain('first output')
  expect(result.output).toContain('second output')
  expect(captured[0]?.agents).toHaveLength(2)
  expect(captured[0]?.agentExecutionOptions?.delegationDepth).toBe(2)
  expect(captured[0]?.agentExecutionOptions?.maxDelegationDepth).toBe(3)
  expect(captured[0]?.agentExecutionOptions?.maxSteps).toBe(123)
})

test('spawnAgent runs in foreground by default', async () => {
  const registry = await createRuntimeToolRegistry({ includeSpawnAgent: true, includeMCPTools: false })
  const executor = createToolExecutor(registry)
  const captured: RunAgentTaskInput[] = []
  const agentTaskRunner = fakeAgentTaskRunner({ capturedRuns: captured })

  await executor.execute(
    'spawnAgent',
    { role: 'worker', prompt: 'inspect' },
    {
      agentTaskRunner,
      agentExecutionOptions: {
        apiKey: 'test-key',
        modelId: 'test-model',
        baseSystemPrompt: 'base',
        delegationDepth: 1,
        maxDelegationDepth: 3,
      },
    },
  )

  expect(captured[0]?.background).toBe(false)
})

test('runAgents rejects runs beyond the delegation depth limit', async () => {
  const registry = await createRuntimeToolRegistry({ includeSpawnAgent: true, includeMCPTools: false })
  const executor = createToolExecutor(registry)
  const agentTaskRunner = fakeAgentTaskRunner({
    onRunBatch: async () => ({ tasks: [] }),
  })

  await expect(
    executor.execute(
      'runAgents',
      { agents: [{ role: 'worker', prompt: 'inspect' }] },
      {
        agentTaskRunner,
        agentExecutionOptions: {
          apiKey: 'test-key',
          modelId: 'test-model',
          baseSystemPrompt: 'base',
          delegationDepth: 3,
          maxDelegationDepth: 3,
        },
      },
    ),
  ).rejects.toThrow('Maximum delegation depth reached')
})

test('spawnAgent rejects runs beyond the delegation depth limit', async () => {
  const registry = await createRuntimeToolRegistry({ includeSpawnAgent: true, includeMCPTools: false })
  const executor = createToolExecutor(registry)
  const agentTaskRunner = fakeAgentTaskRunner({
    onRun: async () => {
      throw new Error('should not run beyond the delegation depth limit')
    },
  })

  await expect(
    executor.execute(
      'spawnAgent',
      { role: 'worker', prompt: 'inspect', background: false },
      {
        agentTaskRunner,
        agentExecutionOptions: {
          apiKey: 'test-key',
          modelId: 'test-model',
          baseSystemPrompt: 'base',
          delegationDepth: 3,
          maxDelegationDepth: 3,
        },
      },
    ),
  ).rejects.toThrow('Maximum delegation depth reached')
})
