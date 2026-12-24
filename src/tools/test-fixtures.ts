/**
 * Typed test doubles for tool tests. Fixture-shape drift is a real risk when
 * tests use `as any`: a changed signature keeps compiling and fails (or worse,
 * passes vacuously) at runtime. These factories return fully-typed defaults
 * with per-test overrides so tests only spell out what they vary.
 */
import type { ToolSet } from 'ai'
import type { z, ZodTypeAny } from 'zod'

import type { AgentRole } from '../agents/agent-types'
import type { AgentRunner, AgentRunnerOptions, AgentRunnerResult } from '../agents/agent-runner'
import type {
  AgentBatchResult,
  AgentTaskResult,
  RunAgentBatchInput,
  RunAgentTaskInput,
} from '../tasks/agent-task-runner'
import { AgentTaskRunner } from '../tasks/agent-task-runner'
import { TaskRuntime } from '../tasks/task-runtime'
import type { TaskRecord } from '../tasks/task-types'
import type { WorkflowSnapshot } from '../workflows/workflow-display'
import type { ToolDefinition, ToolExecutionContext } from './tool-types'

/** Minimal completed agent task record with sensible defaults. */
export function fakeTask(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: 'task-1',
    kind: 'agent',
    title: 'child',
    status: 'completed',
    background: false,
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

/** Completed agent-task result pairing a task record with output/summary. */
export function fakeAgentTaskResult(overrides: Partial<AgentTaskResult> = {}): AgentTaskResult {
  return {
    task: fakeTask(),
    output: 'child output',
    summary: 'child summary',
    ...overrides,
  }
}

/** Completed batch payload with per-task outputs. */
export function fakeAgentBatchResult(
  tasks: Array<{ id?: string; title?: string; output?: string }> = [
    { id: 'task-1', title: 'first', output: 'first output' },
    { id: 'task-2', title: 'second', output: 'second output' },
  ],
): AgentBatchResult {
  return {
    tasks: tasks.map((entry) => ({
      task: fakeTask({ id: entry.id ?? 'task-1', title: entry.title ?? 'child', background: true }),
      output: entry.output ?? 'child output',
    })),
  }
}

/** Options bag for `fakeAgentTaskRunner`; only what tests vary. */
export interface FakeAgentTaskRunnerOptions {
  onRun?: (input: RunAgentTaskInput) => Promise<AgentTaskResult>
  onRunBatch?: (input: RunAgentBatchInput) => Promise<AgentBatchResult>
  /** Record every `run` input here when provided. */
  capturedRuns?: RunAgentTaskInput[]
  /** Record every `runBatch` input here when provided. */
  capturedBatches?: RunAgentBatchInput[]
}

/**
 * Typed AgentTaskRunner double. Satisfies the real class type (no cast at the
 * call site); defaults return a completed result and record inputs.
 */
export function fakeAgentTaskRunner(options: FakeAgentTaskRunnerOptions = {}): AgentTaskRunner {
  const runner = {
    run: async (input: RunAgentTaskInput): Promise<AgentTaskResult> => {
      options.capturedRuns?.push(input)
      if (options.onRun) return options.onRun(input)
      return fakeAgentTaskResult({ task: fakeTask({ title: input.title ?? 'child' }) })
    },
    runBatch: async (input: RunAgentBatchInput): Promise<AgentBatchResult> => {
      options.capturedBatches?.push(input)
      if (options.onRunBatch) return options.onRunBatch(input)
      return fakeAgentBatchResult()
    },
    // streamBatch is part of the public protocol; tests that only use
    // run/runBatch get a default drain-through implementation.
    async *streamBatch(input: RunAgentBatchInput) {
      yield { type: 'started' as const, tasks: [] }
      const result = await runner.runBatch(input)
      yield { type: 'completed' as const, tasks: result.tasks }
      return result
    },
  }
  // The double implements the runner's public protocol
  // (run/runBatch/streamBatch); the class also carries private fields, so
  // narrow through unknown at this single documented boundary instead of
  // `as any` at every test call site.
  return runner as unknown as AgentTaskRunner
}

/** Minimal structured_output-style extra tool whose execute can be driven directly. */
export function fakeStructuredOutputTool(execute: (params: unknown) => Promise<string>): ToolSet[string] {
  return { execute } as unknown as ToolSet[string]
}

/** Fully-typed tool definition double with a caller-supplied execute. */
export function fakeToolDefinition<InputSchema extends ZodTypeAny, Output>(overrides: {
  id?: string
  inputSchema: InputSchema
  execute: (input: z.infer<InputSchema>, context: ToolExecutionContext) => Promise<Output>
}): ToolDefinition<InputSchema, Output> {
  return {
    id: overrides.id ?? 'test-tool',
    displayName: 'Test Tool',
    description: 'Typed test double.',
    inputSchema: overrides.inputSchema,
    execute: overrides.execute,
  }
}

/** Workflow snapshot as published on workflow task metadata. */
export function fakeWorkflowSnapshot(overrides: Partial<WorkflowSnapshot> = {}): WorkflowSnapshot {
  return {
    name: 'test_workflow',
    description: 'test workflow',
    phases: [],
    logs: [],
    agents: [],
    agentCount: 0,
    runningCount: 0,
    doneCount: 0,
    errorCount: 0,
    ...overrides,
  }
}

/** Read the workflow snapshot from task metadata with structural typing. */
export function workflowSnapshotFromMetadata(metadata: Record<string, unknown> | undefined): WorkflowSnapshot {
  const snapshot = metadata?.['workflowSnapshot']
  if (!snapshot || typeof snapshot !== 'object') throw new Error('workflow snapshot missing from task metadata')
  return snapshot as WorkflowSnapshot
}

/** AgentRunner double whose `run` resolves with canned output. */
export function fakeAgentRunner(run: (options: AgentRunnerOptions) => Promise<AgentRunnerResult>): AgentRunner {
  return { run } as unknown as AgentRunner
}

/** Run input with the required fields defaulted (role defaults to worker). */
export function fakeRunAgentTaskInput(overrides: Partial<RunAgentTaskInput> = {}): RunAgentTaskInput {
  return {
    role: 'worker' as AgentRole,
    prompt: 'inspect',
    apiKey: 'test-key',
    modelId: 'test-model',
    baseSystemPrompt: 'base',
    ...overrides,
  }
}

/** Batch input with the required fields defaulted. */
export function fakeRunAgentBatchInput(overrides: Partial<RunAgentBatchInput> = {}): RunAgentBatchInput {
  return {
    agents: [{ role: 'worker' as AgentRole, prompt: 'inspect' }],
    apiKey: 'test-key',
    modelId: 'test-model',
    baseSystemPrompt: 'base',
    ...overrides,
  }
}

/** Lazily-initialized TaskRuntime for tests (caller must `initialize()` first via helper). */
export async function fakeTaskRuntime(): Promise<TaskRuntime> {
  const runtime = new TaskRuntime()
  await runtime.initialize()
  return runtime
}
