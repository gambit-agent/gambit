import type { ToolSet } from 'ai'

import { createLimiter } from '../lib/concurrency'
import { createAgentRun } from '../agents/agent-runtime'
import {
  type AgentWorktree,
  createAgentWorktree,
  describeWorktreeToAgent,
  finishAgentWorktree,
  type KeptWorktree,
} from '../agents/agent-worktree'
import { workspaceRoot } from '../config'
import { reportWarning } from '../lib/diagnostics'
import { AgentRunner, type AgentRunnerOptions } from '../agents/agent-runner'
import { resolveAgentDefinition } from '../agents/agent-definitions'
import { modelNeedsOpenRouterApiKey, type ReasoningEffort } from '../lib/model'
import type { AgentRole } from '../agents/agent-types'
import { readOutputFileTail } from './task-output'
import { isTerminalTaskStatus, TaskRuntime } from './task-runtime'
import type { TaskRecord } from './task-types'
import type { ToolExecutionContext } from '../tools/tool-types'

const MAX_BATCH_RESULT_OUTPUT_BYTES = 64 * 1024

export interface RunAgentTaskInput {
  role: AgentRole
  prompt: string
  title?: string
  background?: boolean
  /** Run in a separate git worktree instead of the shared workspace. */
  isolation?: 'worktree'
  /** Model asked for in this call. It wins over the agent's own model. */
  model?: string
  apiKey: string
  /** Model of the delegating agent, used when nothing else is set. */
  modelId: string
  reasoningEffort?: ReasoningEffort | null
  providerSlug?: string | null
  baseSystemPrompt: string
  agentExecutionOptions?: ToolExecutionContext['agentExecutionOptions']
  extraTools?: ToolSet
  signal?: AbortSignal
  /** Conversation/session this task was requested from (used to scope listings). */
  sessionId?: string
}

export interface AgentTaskResult {
  task: TaskRecord
  output: string
  summary: string
  /** Set when an isolated agent left changes to bring over. */
  worktree?: KeptWorktree
}

export interface RunAgentBatchItemInput {
  role: AgentRole
  prompt: string
  title?: string
  isolation?: 'worktree'
}

export interface RunAgentBatchInput
  extends Omit<RunAgentTaskInput, 'role' | 'prompt' | 'title' | 'extraTools' | 'isolation' | 'model'> {
  agents: RunAgentBatchItemInput[]
  concurrency?: number
}

export interface AgentBatchTaskResult {
  task: TaskRecord
  output: string
}

export interface AgentBatchResult {
  tasks: AgentBatchTaskResult[]
}

export type AgentBatchEvent =
  | { type: 'started'; tasks: TaskRecord[] }
  | { type: 'progress'; tasks: TaskRecord[] }
  | { type: 'completed'; tasks: AgentBatchTaskResult[] }

export class AgentTaskRunner {
  constructor(
    private readonly taskRuntime: TaskRuntime,
    private readonly agentRunner: AgentRunner,
    private readonly createChildTools: AgentRunnerOptions['createTools'],
    /** Called when an agent nobody is awaiting fails, since its error has no caller to reach. */
    private readonly onDetachedFailure?: (task: TaskRecord) => void,
  ) {}

  async *streamBatch(
    input: RunAgentBatchInput,
  ): AsyncGenerator<AgentBatchEvent, AgentBatchResult> {
    if (input.agents.length === 0) {
      const empty = { tasks: [] }
      yield { type: 'completed', tasks: [] }
      return empty
    }

    const { agents, concurrency = 4, background, ...shared } = input
    input.signal?.throwIfAborted()
    const limit = createLimiter(Math.min(concurrency, 16))
    const launchResults = await Promise.allSettled(
      agents.map((agent) =>
        this.start(
          {
            ...shared,
            ...agent,
            background: true,
            signal: background ? undefined : shared.signal,
          },
          limit,
          Boolean(background),
        ),
      ),
    )
    const failedLaunch = launchResults.find(
      (result) => result.status === 'rejected',
    )
    const launched = launchResults.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : [],
    )
    if (failedLaunch?.status === 'rejected') {
      await Promise.allSettled(
        launched.map((result) => this.taskRuntime.cancelTask(result.task.id)),
      )
      throw failedLaunch.reason
    }

    const startedTasks = launched.map((result) => result.task)
    const taskIds = startedTasks.map((task) => task.id)
    yield { type: 'started', tasks: startedTasks }

    if (background) return { tasks: launched }

    let latestTasks = startedTasks
    for await (const tasks of this.taskRuntime.watchTasks(taskIds, {
      signal: input.signal,
    })) {
      latestTasks = tasks
      yield { type: 'progress', tasks }
    }

    const missing = taskIds.filter(
      (id) => !latestTasks.some((task) => task.id === id),
    )
    if (missing.length > 0) {
      throw new Error(
        `Agent tasks disappeared before completion: ${missing.join(', ')}`,
      )
    }

    const nonTerminal = latestTasks.filter(
      (task) => !isTerminalTaskStatus(task.status),
    )
    if (nonTerminal.length > 0) {
      throw new Error(
        `Agent tasks did not finish: ${nonTerminal.map((task) => task.id).join(', ')}`,
      )
    }

    const tasks = await Promise.all(
      latestTasks.map(async (task) => ({
        task,
        output: task.outputPath
          ? (
              await readOutputFileTail(
                task.outputPath,
                MAX_BATCH_RESULT_OUTPUT_BYTES,
              )
            ).text
          : '',
      })),
    )
    const result = { tasks }
    yield { type: 'completed', tasks }
    return result
  }

  async runBatch(input: RunAgentBatchInput): Promise<AgentBatchResult> {
    const stream = this.streamBatch(input)
    let next = await stream.next()
    while (!next.done) {
      next = await stream.next()
    }
    return next.value
  }

  async run(input: RunAgentTaskInput): Promise<AgentTaskResult> {
    input.signal?.throwIfAborted()
    return this.start(
      (input.background ?? true) ? { ...input, signal: undefined } : input,
    )
  }

  private async start(
    input: RunAgentTaskInput,
    limit?: ReturnType<typeof createLimiter>,
    /** False when a batch runs in the background internally but its caller awaits the results. */
    detached = input.background ?? true,
  ): Promise<AgentTaskResult> {
    const definition = await resolveAgentDefinition(input.role)
    const modelId = input.model ?? definition.modelId ?? input.modelId
    if (modelId !== input.modelId && modelNeedsOpenRouterApiKey(modelId) && !input.apiKey.trim()) {
      throw new Error(`The ${definition.id} agent uses ${modelId}, which needs OpenRouter (/connect openrouter).`)
    }
    const isolation = input.isolation ?? definition.isolation

    const runHandle = await createAgentRun(
      definition,
      input.title ?? `${definition.role} · ${input.prompt.slice(0, 40)}`,
    )

    const createdTask = await this.taskRuntime.createTask({
      kind: 'agent',
      title: input.title ?? `Agent · ${definition.role}`,
      background: input.background ?? true,
      status: limit ? 'pending' : 'running',
      startedAt: limit ? undefined : new Date().toISOString(),
      progressSummary: limit
        ? 'Queued for a batch slot'
        : 'Starting delegated agent',
      outputPath: runHandle.record.outputPath,
      transcriptPath: runHandle.record.transcriptPath,
      sessionId: input.sessionId,
      metadata: {
        agentRunId: runHandle.record.id,
        agentRole: definition.role,
      },
    })

    const controller = new AbortController()
    const unregister = this.taskRuntime.registerController(
      createdTask.id,
      controller,
    )
    const onAbort = () => controller.abort()
    if (input.signal) {
      if (input.signal.aborted) {
        controller.abort()
      } else {
        input.signal.addEventListener('abort', onAbort, { once: true })
      }
    }

    let worktree: AgentWorktree | null = null
    let keptWorktree: KeptWorktree | null = null
    /** Runs however the agent ended: a failed one may still have useful changes. */
    const finishWorktree = async (): Promise<void> => {
      if (!worktree) return
      const finished = worktree
      worktree = null
      try {
        keptWorktree = await finishAgentWorktree(finished)
      } catch (error) {
        reportWarning(`Could not finish the worktree ${finished.path}; it was left in place:`, error)
      }
    }

    const runAgent = async () => {
      if (limit) {
        await this.taskRuntime.updateTask(createdTask.id, {
          status: 'running',
          startedAt: new Date().toISOString(),
          progressSummary: 'Starting delegated agent',
        })
      }
      controller.signal.throwIfAborted()
      const parentRoot = input.agentExecutionOptions?.workspaceRoot ?? workspaceRoot
      if (isolation === 'worktree') {
        worktree = await createAgentWorktree(parentRoot, runHandle.record.id)
        controller.signal.throwIfAborted()
      }
      return this.agentRunner.run({
        definition,
        prompt: input.prompt,
        apiKey: input.apiKey,
        modelId,
        reasoningEffort: definition.reasoningEffort ?? input.reasoningEffort,
        // Pins one host of the delegating agent's model; another model may not be there.
        providerSlug: modelId === input.modelId ? input.providerSlug : null,
        baseSystemPrompt: worktree
          ? `${input.baseSystemPrompt}\n\n${describeWorktreeToAgent(worktree)}`
          : input.baseSystemPrompt,
        agentExecutionOptions: worktree
          ? {
              apiKey: input.apiKey,
              modelId: input.modelId,
              baseSystemPrompt: input.baseSystemPrompt,
              ...input.agentExecutionOptions,
              workspaceRoot: worktree.workspaceRoot,
            }
          : input.agentExecutionOptions,
        createTools: this.createChildTools,
        sessionId: input.sessionId,
        extraTools: input.extraTools,
        appendTranscript: runHandle.appendTranscript,
        updateProgress: async (summary) => {
          await runHandle.updateProgress(summary)
          await this.taskRuntime.updateTask(createdTask.id, {
            progressSummary: summary,
          })
        },
        signal: controller.signal,
      })
    }

    const execute = async (): Promise<AgentTaskResult> => {
      try {
        const result = await (limit
          ? limit(runAgent, controller.signal)
          : runAgent())
        controller.signal.throwIfAborted()
        await finishWorktree()
        const output = keptWorktree ? `${result.output}\n\n${keptWorktree.note}` : result.output
        await runHandle.complete(output, result.summary)
        const completedTask = await this.taskRuntime.updateTask(
          createdTask.id,
          {
            status: 'completed',
            finishedAt: new Date().toISOString(),
            progressSummary: result.summary,
          },
        )

        return {
          task: completedTask ?? createdTask,
          output,
          summary: result.summary,
          ...(keptWorktree ? { worktree: keptWorktree } : {}),
        }
      } catch (error) {
        await finishWorktree()
        await runHandle.fail(error)
        const reason = error instanceof Error ? error.message : String(error)
        const message = keptWorktree ? `${reason}\n\n${keptWorktree.note}` : reason
        const cancelled = controller.signal.aborted
        const failedTask = await this.taskRuntime.updateTask(createdTask.id, {
          status: cancelled ? 'cancelled' : 'failed',
          finishedAt: new Date().toISOString(),
          progressSummary: cancelled
            ? keptWorktree
              ? `Delegated agent cancelled. Its partial changes are in ${(keptWorktree as KeptWorktree).path}`
              : 'Delegated agent cancelled'
            : 'Delegated agent failed',
          error: cancelled ? null : message,
        })
        if (cancelled) {
          return {
            task: failedTask ?? createdTask,
            output: (keptWorktree as KeptWorktree | null)?.note ?? '',
            summary: 'Delegated agent cancelled',
          }
        }
        throw Object.assign(new Error(message), {
          task: failedTask ?? createdTask,
        })
      } finally {
        if (input.signal) {
          input.signal.removeEventListener('abort', onAbort)
        }
        unregister()
      }
    }

    if (input.background ?? true) {
      void execute().catch((error: { task?: TaskRecord }) => {
        // Background errors are persisted through task state.
        if (detached && error.task) this.onDetachedFailure?.(error.task)
      })

      return {
        task: createdTask,
        output: '',
        summary: 'Delegated agent running in background',
      }
    }

    return execute()
  }
}
