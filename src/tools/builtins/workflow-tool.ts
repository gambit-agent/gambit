import { jsonSchema, tool, type ToolSet } from 'ai'
import type { z } from 'zod'

import {
  createWorkflowSnapshot,
  preview,
  recomputeWorkflowSnapshot,
  renderWorkflowText,
  type WorkflowSnapshot,
} from '../../workflows/workflow-display'
import type { CustomAgentDefinition } from '../../agents/agent-files'
import { delegationContext } from './agent-tools'
import { isInterrupted } from '../../lib/interrupts'
import { createSerialQueue } from '../../lib/serial-queue'
import { writeTaskOutput } from '../../tasks/task-output'
import type { TaskRecord, UpdateTaskInput } from '../../tasks/task-types'
import { parseWorkflowScript } from '../../workflows/workflow-parser'
import { runWorkflow } from '../../workflows/workflow-runtime'
import type { JsonSchema, WorkflowAgentRunOptions } from '../../workflows/workflow-types'
import type { AnyToolDefinition, ToolDefinition, ToolExecutionContext } from '../tool-types'
import { getInterruptNote } from './job-notes'
import { workflowSchema } from './schemas'
import { summarizeBuiltInToolCompletion } from './utils'

type WorkflowInput = z.infer<typeof workflowSchema>

interface StructuredOutputCapture {
  called: boolean
  value: unknown
}

const workflowDescription = [
  'Execute a deterministic JavaScript orchestrator with optional subagents.',
  'Use await callTool(name, input) for read, glob, grep, edit, write, patchFile, bash, webFetch, webSearch, listTasks, getTaskStatus, waitForTasks, readTaskOutput. Up to 64 calls, subject to current permissions.',
  "The script must start with export const meta = { name: 'short_snake_case', description: 'non-empty description' }.",
  'Available globals: agent(prompt, opts), parallel(thunks), pipeline(items, ...stages), phase(title), log(message), args, cwd, process.cwd(), and budget.',
  'Date.now(), new Date(), and Math.random() are unavailable in workflow scripts.',
  'Use for multi-step tool pipelines, parallel research, verification, or migrations.',
  'Do not use workflow for a single quick file read or edit.',
  'parallel() takes functions, not promises: await parallel(items.map(item => () => agent(...))).',
  'Every agent() call should include a unique short label option.',
  "agent options support label, phase, role ('default' | 'explorer' | 'worker' | 'reviewer', or a custom agent's name), model, isolation, and schema.",
  "isolation: 'worktree' runs the subagent in its own git worktree, created from the last commit. Its changes stay there; the result says how to bring them over.",
  'When opts.schema is a JSON Schema object, the subagent must call structured_output and agent() returns that object.',
  'Return a compact JSON-serializable workflow result with the important outputs and verdict.',
].join(' ')

export function createWorkflowTool(customAgents: readonly CustomAgentDefinition[] = []): AnyToolDefinition[] {
  const customNames = customAgents.map((agent) => agent.id)
  const workflowTool: ToolDefinition<typeof workflowSchema, string> = {
    id: 'workflow',
    displayName: 'Workflow',
    description: customNames.length > 0
      ? `${workflowDescription} Custom agents: ${customNames.join(', ')}.`
      : workflowDescription,
    inputSchema: workflowSchema,
    requiredCapabilities: ['agents'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('workflow', context.input, result, context.artifactPath),
    execute: async (input, context) => (await runWorkflowInContext(input, context, customNames)).output,
    getPermissionRequest: (input) => {
      const script = normalizeWorkflowScript(input.script)
      let name = 'dynamic workflow'
      try {
        name = parseWorkflowScript(script).meta.name
      } catch {
        // Let normal execution produce the parser error after permission evaluation.
      }
      return {
        subject: `Run ${name} with delegated agents`,
        metadata: {
          concurrency: input.concurrency,
          tokenBudget: input.tokenBudget,
        },
      }
    },
  }

  return [workflowTool]
}

export interface WorkflowContextRunOptions {
  /** Sees every agent's result as it ends, for callers that must keep partial work. */
  onAgentEnd?: (event: { label: string; phase?: string; result: unknown }) => void
  /** False when a user message must not detach this run from the turn. Defaults true. */
  allowBackground?: boolean
  /** Host functions usable as globals in the script; see WorkflowRunOptions.helpers. */
  helpers?: Readonly<Record<string, (...args: unknown[]) => unknown>>
}

export interface WorkflowContextRunOutcome {
  output: string
  result: unknown
  snapshot: WorkflowSnapshot
}

/**
 * Run a workflow script through the same task, progress, cancellation and
 * structured-output path as the workflow tool. Exported for built-in commands
 * such as /review that drive their own script before the model's turn.
 */
export async function runWorkflowInContext(
  input: WorkflowInput,
  context: ToolExecutionContext,
  customAgents: readonly string[],
  options: WorkflowContextRunOptions = {},
): Promise<WorkflowContextRunOutcome> {
  const { runner, shared } = delegationContext(context)
  const script = normalizeWorkflowScript(input.script)
  const parsed = parseWorkflowScript(script)
  let snapshot: WorkflowSnapshot = createWorkflowSnapshot(parsed.meta)
  let workflowTask: TaskRecord | null = null
  const workflowUpdateQueue = createSerialQueue()

  const workflowMetadata = () => ({
    workflowName: snapshot.name,
    workflowDescription: snapshot.description,
    workflowSnapshot: snapshot,
    concurrency: input.concurrency ?? null,
    tokenBudget: input.tokenBudget ?? null,
  })

  const queueWorkflowTaskUpdate = (patch: UpdateTaskInput) => {
    if (!context.taskRuntime || !workflowTask) {
      return
    }

    const taskId = workflowTask.id
    void workflowUpdateQueue
      .run(async () => {
        const updated = await context.taskRuntime!.updateTask(taskId, {
          ...patch,
          metadata: {
            ...(workflowTask?.metadata ?? {}),
            ...(patch.metadata ?? {}),
          },
        })
        if (updated) {
          workflowTask = updated
        }
      })
      .catch(() => undefined)
  }

  const flushWorkflowTaskUpdates = async () => {
    await workflowUpdateQueue.flush()
  }

  const update = () => {
    snapshot = recomputeWorkflowSnapshot(snapshot)
    queueWorkflowTaskUpdate({
      progressSummary: formatWorkflowProgressSummary(snapshot),
      metadata: workflowMetadata(),
    })
  }

  const recordPhase = (title: string | undefined) => {
    if (!title) {
      return
    }
    if (!snapshot.phases.includes(title)) {
      snapshot.phases.push(title)
    }
  }

  if (context.taskRuntime) {
    workflowTask = await context.taskRuntime.createTask({
      kind: 'workflow',
      title: `Workflow - ${parsed.meta.name}`,
      background: false,
      status: 'running',
      startedAt: new Date().toISOString(),
      progressSummary: parsed.meta.description || 'Workflow running',
      sessionId: context.sessionId,
      metadata: workflowMetadata(),
    })
  }

  const controller = new AbortController()
  const { signal } = controller
  const onAbort = () => controller.abort()
  if (context.signal?.aborted) onAbort()
  else context.signal?.addEventListener('abort', onAbort, { once: true })
  const unregister = workflowTask && context.taskRuntime?.registerController(workflowTask.id, controller)

  const worktreeNotes: string[] = []
  const agent = {
    run: async (prompt: string, options: WorkflowAgentRunOptions) => {
      const capture: StructuredOutputCapture = { called: false, value: undefined }
      const extraTools = options.schema ? createStructuredOutputTools(options.schema, capture) : undefined
      const result = await runner.run({
        ...shared,
        role: options.role,
        prompt: buildWorkflowAgentPrompt(prompt, options, Boolean(options.schema)),
        title: options.label,
        background: false,
        isolation: options.isolation,
        model: options.modelId,
        extraTools,
        partOf: workflowTask?.id,
        signal: options.signal,
      })

      if (options.schema) {
        // The structured result has no room for where the changes are.
        if (result.worktree) worktreeNotes.push(`${options.label}: ${result.worktree.note}`)
        if (!capture.called) {
          throw new Error('Workflow subagent finished without calling structured_output')
        }
        return capture.value
      }

      return result.output
    },
  }

  let movedToBackground = false
  const execute = async (): Promise<WorkflowContextRunOutcome> => {
    try {
      const result = await runWorkflow(script, {
        cwd: context.cwd ?? context.workspaceRoot,
        args: input.args,
        agent,
        customAgents,
        signal,
        callTool: context.callTool,
        helpers: options.helpers,
        concurrency: input.concurrency,
        tokenBudget: input.tokenBudget,
        onLog(message) {
          snapshot.logs.push(message)
          update()
        },
        onPhase(title) {
          snapshot.currentPhase = title
          recordPhase(title)
          update()
        },
        onAgentStart(event) {
          recordPhase(event.phase)
          snapshot.agents.push({
            id: snapshot.agents.length + 1,
            label: event.label,
            phase: event.phase,
            prompt: event.prompt,
            status: 'running',
          })
          update()
        },
        onAgentEnd(event) {
          const agentSnapshot = [...snapshot.agents]
            .reverse()
            .find((item) => item.label === event.label && item.status === 'running')
          if (agentSnapshot) {
            agentSnapshot.status = event.result === null ? 'error' : 'done'
            agentSnapshot.resultPreview = preview(event.result)
          }
          options.onAgentEnd?.(event)
          update()
        },
      })

      if (result.agentCount === 0 && result.toolCount === 0) {
        throw new Error('workflow scripts must call agent() or callTool() at least once')
      }

      snapshot.result = result.result
      snapshot.durationMs = result.durationMs
      snapshot = recomputeWorkflowSnapshot(snapshot)

      const output = [
        `Workflow ${result.meta.name} completed with ${result.agentCount} agent(s).`,
        ...(result.toolCount ? [`Tool calls: ${result.toolCount}`] : []),
        '',
        renderWorkflowText(snapshot, true, { maxAgents: 12, maxLogs: 4, showResultPreviews: true }),
        '',
        'Result:',
        JSON.stringify(result.result, null, 2),
        ...worktreeNotes.map((note) => `\n${note}`),
      ].join('\n')

      await flushWorkflowTaskUpdates()
      if (context.taskRuntime && workflowTask) {
        await writeTaskOutput(workflowTask.id, output)
        const { awaited } = context.taskRuntime.beginFinishing(workflowTask.id)
        const ended = await context.taskRuntime.updateTask(workflowTask.id, {
          status: 'completed',
          finishedAt: new Date().toISOString(),
          progressSummary: formatWorkflowProgressSummary(snapshot),
          metadata: workflowMetadata(),
        })
        if (movedToBackground && !awaited && ended?.status === 'completed') context.taskRuntime.onJobEnd?.(ended, output)
      }

      signal.throwIfAborted()
      return { output, result: result.result, snapshot }
    } catch (error) {
      await flushWorkflowTaskUpdates()
      if (context.taskRuntime && workflowTask) {
        const { awaited } = context.taskRuntime.beginFinishing(workflowTask.id)
        const ended = await context.taskRuntime.updateTask(workflowTask.id, {
          status: signal.aborted ? 'cancelled' : 'failed',
          finishedAt: new Date().toISOString(),
          progressSummary: signal.aborted ? 'Workflow cancelled' : 'Workflow failed',
          error: signal.aborted ? null : error instanceof Error ? error.message : String(error),
          metadata: workflowMetadata(),
        })
        if (movedToBackground && !awaited && ended?.status === 'failed') context.taskRuntime.onJobEnd?.(ended, '')
      }
      throw error
    } finally {
      context.signal?.removeEventListener('abort', onAbort)
      unregister?.()
    }
  }

  const run = execute()
  if (!context.taskRuntime || !workflowTask) return run
  const { id, title } = workflowTask
  if (options.allowBackground === false) {
    // The caller goes on with its turn and reports the result itself; list it as background work meanwhile.
    void isInterrupted(run, context.onInterrupt).then(async (interrupted) => {
      if (interrupted && !signal.aborted && !context.taskRuntime?.isFinishing(id)) await context.taskRuntime?.updateTask(id, { background: true })
    }).catch(() => undefined)
    return run
  }
  const interrupted = await isInterrupted(run, context.onInterrupt)
  if (!interrupted || signal.aborted || context.taskRuntime.isFinishing(id)) return run
  movedToBackground = true
  context.signal?.removeEventListener('abort', onAbort)
  await context.taskRuntime.updateTask(id, { background: true })
  // Its errors reach the model as a report.
  run.catch(() => undefined)
  return {
    output: `"${title}" (task ${id}) keeps running in the background. Its result will be reported to you when it finishes.\n\n${getInterruptNote(context)}`,
    result: undefined,
    snapshot,
  }
}

function createStructuredOutputTools(schema: JsonSchema, capture: StructuredOutputCapture): ToolSet {
  return {
    structured_output: tool({
      description: [
        'Return the final machine-readable result for this workflow subagent.',
        'Call this exactly once when the task is complete.',
        'Do not use prose as the final answer instead of this tool.',
      ].join(' '),
      // JSON-Schema bridge: the AI SDK's jsonSchema() takes a JSON Schema
      // object while our parser produces its own JsonSchema interface; the
      // shapes are structurally identical, so narrow through a record type.
      inputSchema: jsonSchema(schema as unknown as Record<string, unknown>),
      execute: async (params: unknown) => {
        if (capture.called) {
          throw new Error('structured_output was already called')
        }
        capture.called = true
        capture.value = params
        return 'Structured output received.'
      },
    }),
  } as ToolSet
}

function buildWorkflowAgentPrompt(
  prompt: string,
  options: WorkflowAgentRunOptions,
  structured: boolean,
): string {
  const parts = [
    options.instructions,
    `Workflow task label: ${options.label}`,
    prompt,
  ].filter(Boolean)

  if (structured) {
    parts.push(
      [
        'Final output contract:',
        '- Your final action MUST be a structured_output tool call.',
        '- The structured_output arguments are the return value of this workflow subagent.',
        '- Do not emit a prose final answer instead of structured_output.',
        '- If you need to inspect files or run commands first, do so, then call structured_output exactly once.',
      ].join('\n'),
    )
  }

  return parts.join('\n\n')
}

function normalizeWorkflowScript(script: string): string {
  let text = script.trim()
  const fence = text.match(/^```(?:js|javascript)?\s*\n([\s\S]*?)\n```$/i)
  if (fence) {
    text = fence[1]?.trim() ?? ''
  }
  return text
}

function formatWorkflowProgressSummary(snapshot: WorkflowSnapshot): string {
  const parts = [`${snapshot.doneCount}/${snapshot.agentCount} agents`]
  if (snapshot.runningCount > 0) {
    parts.push(`${snapshot.runningCount} running`)
  }
  if (snapshot.errorCount > 0) {
    parts.push(`${snapshot.errorCount} failed`)
  }
  if (snapshot.currentPhase) {
    parts.push(snapshot.currentPhase)
  }
  return `Workflow ${snapshot.name}: ${parts.join(' / ')}`
}
