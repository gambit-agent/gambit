import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ToolSet } from 'ai'

import { maxDelegationDepth, setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import type { RunAgentTaskInput } from '../tasks/agent-task-runner'
import { readTaskOutput } from '../tasks/task-output'
import { TaskRuntime } from '../tasks/task-runtime'
import { createRuntimeToolRegistry } from './index'
import { createToolExecutor } from './tool-executor'
import { fakeAgentTaskRunner, fakeTask, workflowSnapshotFromMetadata } from './test-fixtures'

/** Drive the structured_output extra tool the workflow runner hands to subagents. */
async function invokeStructuredOutput(extraTools: ToolSet | undefined, params: unknown): Promise<void> {
  const structuredOutput = extraTools?.['structured_output']
  if (!structuredOutput || typeof structuredOutput !== 'object' || !('execute' in structuredOutput)) {
    throw new Error('structured_output tool missing from subagent extra tools')
  }
  const execute = (structuredOutput as { execute: (params: unknown, options: never) => Promise<unknown> }).execute
  await execute(params, undefined as never)
}

test('workflow tool runs scripts through existing AgentTaskRunner and captures structured output', async () => {
  const registry = await createRuntimeToolRegistry({ includeSpawnAgent: true, includeMCPTools: false })
  const executor = createToolExecutor(registry)
  const captured: RunAgentTaskInput[] = []
  const agentTaskRunner = fakeAgentTaskRunner({
    capturedRuns: captured,
    onRun: async (input) => {
      if (input.extraTools?.['structured_output']) {
        await invokeStructuredOutput(input.extraTools, { ok: true, note: 'captured' })
      }
      return {
        task: fakeTask({ id: `task-${captured.length + 1}`, title: input.title ?? 'workflow agent' }),
        output: 'plain output',
        summary: 'plain summary',
      }
    },
  })

  const result = await executor.execute(
    'workflow',
    {
      script: `
export const meta = { name: 'structured_demo', description: 'structured output' }
phase('Collect')
const value = await agent('return structured output', {
  label: 'collector',
  role: 'explorer',
  model: 'alternate-model',
  schema: {
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      note: { type: 'string' },
    },
    required: ['ok', 'note'],
  },
})
return value
`,
      concurrency: 2,
    },
    {
      agentTaskRunner,
      agentExecutionOptions: {
        apiKey: 'test-key',
        modelId: 'default-model',
        baseSystemPrompt: 'base plus goal',
        delegationDepth: 0,
        maxDelegationDepth: 3,
        maxSteps: 99,
      },
    },
  )

  expect(result.output).toContain('Workflow structured_demo completed with 1 agent(s).')
  expect(result.output).toContain('"ok": true')
  expect(captured).toHaveLength(1)
  expect(captured[0]?.role).toBe('explorer')
  expect(captured[0]?.background).toBe(false)
  expect(captured[0]?.modelId).toBe('alternate-model')
  expect(captured[0]?.baseSystemPrompt).toBe('base plus goal')
  expect(captured[0]?.agentExecutionOptions?.delegationDepth).toBe(1)
  expect(captured[0]?.agentExecutionOptions?.maxDelegationDepth).toBe(3)
  expect(captured[0]?.agentExecutionOptions?.maxSteps).toBe(99)
})

test('workflow tool rejects runs beyond the delegation depth limit', async () => {
  const registry = await createRuntimeToolRegistry({ includeSpawnAgent: true, includeMCPTools: false })
  const executor = createToolExecutor(registry)
  const agentTaskRunner = fakeAgentTaskRunner({
    onRun: async () => ({ task: fakeTask(), output: '', summary: '' }),
  })

  await expect(
    executor.execute(
      'workflow',
      {
        script: `
export const meta = { name: 'too_deep', description: 'too deep' }
return await agent('nope')
`,
      },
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

test('workflow tool uses configured default max depth when omitted by context', async () => {
  const registry = await createRuntimeToolRegistry({ includeSpawnAgent: true, includeMCPTools: false })
  const executor = createToolExecutor(registry)
  const captured: RunAgentTaskInput[] = []
  const agentTaskRunner = fakeAgentTaskRunner({ capturedRuns: captured })

  await executor.execute(
    'workflow',
    {
      script: `
export const meta = { name: 'default_depth', description: 'default depth' }
return await agent('inspect', { label: 'inspect' })
`,
    },
    {
      agentTaskRunner,
      agentExecutionOptions: {
        apiKey: 'test-key',
        modelId: 'test-model',
        baseSystemPrompt: 'base',
        delegationDepth: 0,
      },
    },
  )

  expect(captured[0]?.agentExecutionOptions?.delegationDepth).toBe(1)
  expect(captured[0]?.agentExecutionOptions?.maxDelegationDepth).toBe(maxDelegationDepth)
})

test('workflow tool publishes workflow task state for the TUI', async () => {
  const previousRoot = workspaceRoot
  const root = await mkdtemp(path.join(os.tmpdir(), 'gambit-workflow-task-'))
  setWorkspaceRootForTesting(root)
  setUserGambitDirectoryForTesting(root)

  try {
    const taskRuntime = new TaskRuntime()
    await taskRuntime.initialize()
    const registry = await createRuntimeToolRegistry({ includeSpawnAgent: true, includeMCPTools: false })
    const executor = createToolExecutor(registry)
    const agentTaskRunner = fakeAgentTaskRunner()

    await executor.execute(
      'workflow',
      {
        script: `
export const meta = { name: 'task_dashboard', description: 'dashboard state' }
phase('Inspect')
const value = await agent('inspect files', { label: 'inspector', role: 'explorer' })
return { value }
`,
      },
      {
        taskRuntime,
        agentTaskRunner,
        agentExecutionOptions: {
          apiKey: 'test-key',
          modelId: 'test-model',
          baseSystemPrompt: 'base',
          delegationDepth: 0,
          maxDelegationDepth: 3,
        },
      },
    )

    const workflowTask = taskRuntime.getSnapshot().tasks.find((task) => task.kind === 'workflow')
    expect(workflowTask).toMatchObject({
      kind: 'workflow',
      status: 'completed',
      title: 'Workflow - task_dashboard',
    })
    expect(workflowTask?.metadata?.['workflowName']).toBe('task_dashboard')
    const snapshot = workflowSnapshotFromMetadata(
      workflowTask?.metadata as Record<string, unknown> | undefined,
    )
    expect(snapshot.currentPhase).toBe('Inspect')
    expect(snapshot.agents[0]).toMatchObject({
      label: 'inspector',
      status: 'done',
    })
    expect(await readTaskOutput(workflowTask!.id)).toContain('Workflow task_dashboard completed')
  } finally {
    setUserGambitDirectoryForTesting(null)
    setWorkspaceRootForTesting(previousRoot)
    await rm(root, { recursive: true, force: true })
  }
})
