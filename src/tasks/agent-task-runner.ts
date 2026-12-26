import { existsSync } from 'node:fs'
import type { ModelMessage } from '@ai-sdk/provider-utils'
import type { ToolSet } from 'ai'

import { createLimiter } from '../lib/concurrency'
import { generateId } from '../lib/id'
import { isInterrupted, type OnInterrupt } from '../lib/interrupts'
import { createSerialQueue } from '../lib/serial-queue'
import { AgentMailbox } from '../agents/agent-mailbox'
import { type AgentRunHandle, createAgentRun, reopenAgentRun } from '../agents/agent-runtime'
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
  /** Task of the workflow the agent works for. */
  partOf?: string
  /** For a member of a team, which stays available until the team is done. */
  membership?: {
    tools: ToolSet
    waitForWork: NonNullable<AgentRunnerOptions['waitForWork']>
    onMessage: () => void
    /** Called in place of a report, however the agent ended. */
    onEnd: (task: TaskRecord, result?: AgentTaskResult) => void
  }
  signal?: AbortSignal
  /** Lets a caller that is waiting be interrupted by the user; the agent then goes on in the background. */
  onInterrupt?: OnInterrupt
  /** Conversation/session this task was requested from (used to scope listings). */
  sessionId?: string
}

export interface AgentTaskResult {
  task: TaskRecord
  output: string
  summary: string
  /** Set when an isolated agent left changes to bring over. */
  worktree?: KeptWorktree
  /** The user interrupted the wait. The agent keeps working and reports later. */
  movedToBackground?: boolean
}

export interface MessageAgentInput
  extends Omit<RunAgentTaskInput, 'role' | 'prompt' | 'title' | 'isolation' | 'model' | 'extraTools' | 'membership'> {
  taskId: string
  message: string
  /** The user wrote to the agent directly, past the one that started it. */
  fromUser?: boolean
}

export type MessageAgentResult =
  /** The agent was working and reads the message before its next step. */
  | { delivered: true; task: TaskRecord }
  /** The agent had finished and went back to work. */
  | ({ delivered: false } & AgentTaskResult)

/** A finished agent that is being put back to work. */
interface ResumedAgent {
  task: TaskRecord
  run: AgentRunHandle
  messages: readonly ModelMessage[]
}

/** An agent that is set up, reachable by message, and ready to run. */
interface PreparedAgent {
  task: TaskRecord
  execute: () => Promise<AgentTaskResult>
  /** Go on without the caller. False when the agent is already finishing. */
  detach: () => boolean
}

export interface RunAgentBatchItemInput {
  role: AgentRole
  prompt: string
  title?: string
  isolation?: 'worktree'
}

export interface RunAgentBatchInput
  extends Omit<RunAgentTaskInput, 'role' | 'prompt' | 'title' | 'extraTools' | 'isolation' | 'model' | 'membership'> {
  agents: RunAgentBatchItemInput[]
  concurrency?: number
}

export interface AgentBatchTaskResult {
  task: TaskRecord
  output: string
}

export interface AgentBatchResult {
  tasks: AgentBatchTaskResult[]
  /** Agents that went on in the background because the user interrupted the wait. */
  movedToBackground?: TaskRecord[]
}

export type AgentBatchEvent =
  | { type: 'started'; tasks: TaskRecord[] }
  | { type: 'progress'; tasks: TaskRecord[] }
  | { type: 'completed'; tasks: AgentBatchTaskResult[] }

/** Starts a message the user typed in the agent's own view. */
export const USER_MESSAGE_HEADING = '[Message from the user, sent to you directly. Take it into account now.]'

export class AgentTaskRunner {
  private readonly mailboxes = new Map<string, AgentMailbox>()
  /** Runs in progress, including the moments after the agent's last step. */
  private readonly runs = new Map<string, Promise<void>>()
  private readonly detachers = new Map<string, () => boolean>()
  /** Runs nobody is awaiting, with the conversation they belong to. */
  private readonly detached = new Map<string, { sessionId?: string; done: Promise<void> }>()
  private readonly messageQueue = createSerialQueue()

  constructor(
    private readonly taskRuntime: TaskRuntime,
    private readonly agentRunner: AgentRunner,
    private readonly createChildTools: AgentRunnerOptions['createTools'],
    /** Called when an agent nobody is awaiting completes or fails. */
    private readonly onDetachedEnd?: (task: TaskRecord, output: string) => void,
  ) {}

  /** Leave a message for an agent that is working. False when it is not. */
  deliver(taskId: string, message: string, options?: { urgent?: boolean }): boolean {
    return this.mailboxes.get(taskId)?.post(message, options) ?? false
  }

  /** Wait until every background agent of a conversation has ended and reported. */
  async waitForDetached(sessionId?: string): Promise<void> {
    for (;;) {
      const running = [...this.detached.values()].filter((run) => run.sessionId === sessionId)
      if (running.length === 0) return
      await Promise.all(running.map((run) => run.done))
    }
  }

  countDetached(sessionId?: string): number {
    return [...this.detached.values()].filter((run) => run.sessionId === sessionId).length
  }

  /** Steer a working agent, or continue a finished one from where it stopped. */
  async message(input: MessageAgentInput): Promise<MessageAgentResult> {
    const result = await this.deliverOrResume(input)
    if (input.fromUser) {
      // Its starter reads this in the report. Otherwise the result would not match the task it gave.
      const { metadata } = this.taskRuntime.getSnapshot().tasks.find(({ id }) => id === input.taskId) ?? result.task
      const earlier = Array.isArray(metadata?.userMessages) ? metadata.userMessages : []
      await this.taskRuntime.updateTask(input.taskId, { metadata: { ...metadata, userMessages: [...earlier, input.message] } })
    }
    return result
  }

  private async deliverOrResume({ taskId, message, fromUser, ...input }: MessageAgentInput): Promise<MessageAgentResult> {
    const heading = fromUser ? USER_MESSAGE_HEADING : '[Message from the agent that started you. Take it into account now.]'
    for (;;) {
      input.signal?.throwIfAborted()
      const next = await this.messageQueue.run(async () => {
        const task = await this.findMessageTarget(taskId, input)
        if (this.deliver(taskId, `${heading}\n\n${message}`, { urgent: true })) {
          return { delivered: task }
        }
        const ending = this.runs.get(taskId)
        return ending ? { ending } : { prepared: await this.prepareResume(task, fromUser ? `${heading}\n\n${message}` : message, input) }
      })
      if (next.delivered) return { delivered: true, task: next.delivered }
      if (next.prepared) return { delivered: false, ...await this.begin(next.prepared, input) }
      // Past its last step but not finished yet; it can be resumed right after.
      await next.ending
    }
  }

  private async findMessageTarget(
    taskId: string,
    input: Pick<MessageAgentInput, 'sessionId' | 'agentExecutionOptions'>,
  ): Promise<TaskRecord> {
    const task = await this.taskRuntime.getTask(taskId)
    if (task?.kind !== 'agent' || (input.sessionId && task.sessionId !== input.sessionId)) {
      throw new Error(`Agent not found: ${taskId}`)
    }
    // Otherwise a restricted agent could have a more capable one act for it.
    const caller = input.agentExecutionOptions?.agentTaskId
    if (caller && task.metadata?.startedBy !== caller) {
      throw new Error(`An agent can only message agents it started itself; ${taskId} is not one of them.`)
    }
    return task
  }

  private async prepareResume(
    task: TaskRecord,
    message: string,
    input: Omit<MessageAgentInput, 'taskId' | 'message'>,
  ): Promise<PreparedAgent> {
    if (!isTerminalTaskStatus(task.status)) {
      throw new Error(`Agent ${task.id} is running in another Gambit window.`)
    }
    const saved = typeof task.metadata?.agentRunId === 'string' ? await reopenAgentRun(task.metadata.agentRunId) : null
    if (!saved) {
      throw new Error(`Agent ${task.id} left no saved context to continue from. Start a new agent instead.`)
    }
    const stoppedEarly = task.status !== 'completed'
      && '[You were stopped before you finished. Your last actions may have taken effect without being recorded above; check before repeating them.]'
    return this.prepare(
      {
        ...input,
        role: saved.run.record.role,
        prompt: [stoppedEarly, message].filter(Boolean).join('\n\n'),
        // Reasoning in the saved context only makes sense to the model that wrote it.
        model: saved.run.record.modelId,
        isolation: saved.run.record.isolation,
      },
      { resumed: { task, ...saved } },
    )
  }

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
    let movedToBackground: TaskRecord[] = []
    const interrupted = new AbortController()
    const stopListening = input.onInterrupt?.(() => interrupted.abort())
    try {
      for await (const tasks of this.taskRuntime.watchTasks(taskIds, {
        signal: input.signal ? AbortSignal.any([input.signal, interrupted.signal]) : interrupted.signal,
      })) {
        latestTasks = tasks
        yield { type: 'progress', tasks }
      }
    } catch (error) {
      if (!interrupted.signal.aborted || input.signal?.aborted) throw error
      const moved = new Set(taskIds.filter((id) => this.detachers.get(id)?.()))
      await Promise.all(taskIds.filter((id) => !moved.has(id)).map((id) => this.runs.get(id)))
      const { tasks } = this.taskRuntime.getSnapshot()
      const current = startedTasks.map((task) => tasks.find(({ id }) => id === task.id) ?? task)
      movedToBackground = current.filter(({ id }) => moved.has(id))
      latestTasks = current.filter(({ id }) => !moved.has(id))
    } finally {
      stopListening?.()
    }

    const missing = taskIds.filter(
      (id) => ![...latestTasks, ...movedToBackground].some((task) => task.id === id),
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
    const result = { tasks, ...(movedToBackground.length > 0 ? { movedToBackground } : {}) }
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
    return this.start(input)
  }

  private async start(
    input: RunAgentTaskInput,
    limit?: ReturnType<typeof createLimiter>,
    /** False when a batch runs in the background internally but its caller awaits the results. */
    detached?: boolean,
  ): Promise<AgentTaskResult> {
    input.signal?.throwIfAborted()
    return this.begin(await this.prepare(input, { limit, detached }), input)
  }

  private async begin(
    { task, execute, detach }: PreparedAgent,
    { background = true, onInterrupt }: Pick<RunAgentTaskInput, 'background' | 'onInterrupt'>,
  ): Promise<AgentTaskResult> {
    const run = execute()
    if (!background) {
      const interrupted = await isInterrupted(run, onInterrupt)
      if (!interrupted || !detach()) return run
      run.catch(() => undefined)
      return { task, output: '', summary: 'Delegated agent moved to the background', movedToBackground: true }
    }
    // Background errors are persisted through task state.
    run.catch(() => undefined)
    return { task, output: '', summary: 'Delegated agent running in background' }
  }

  private async prepare(
    input: RunAgentTaskInput,
    options: { limit?: ReturnType<typeof createLimiter>; detached?: boolean; resumed?: ResumedAgent },
  ): Promise<PreparedAgent> {
    const { limit, resumed } = options
    let detached = options.detached ?? input.background ?? true
    // Work nobody awaits outlives the turn that started it.
    const signal = detached ? undefined : input.signal
    const definition = await resolveAgentDefinition(input.role)
    const modelId = input.model ?? definition.modelId ?? input.modelId
    if (modelId !== input.modelId && modelNeedsOpenRouterApiKey(modelId) && !input.apiKey.trim()) {
      throw new Error(`The ${definition.id} agent uses ${modelId}, which needs OpenRouter (/connect openrouter).`)
    }
    const isolation = input.isolation ?? definition.isolation

    const runHandle = resumed?.run ?? await createAgentRun(
      definition,
      input.title ?? `${definition.role} · ${input.prompt.slice(0, 40)}`,
      { modelId, isolation },
    )

    const metadata = {
      agentRunId: runHandle.record.id,
      agentRole: definition.role,
      startedBy: input.agentExecutionOptions?.agentTaskId,
      partOf: input.partOf,
    }
    const createdTask = resumed
      ? await this.taskRuntime.reopenTask(resumed.task.id, {
          background: input.background ?? true,
          startedAt: new Date().toISOString(),
          progressSummary: 'Continuing after a message',
          metadata,
        })
      : await this.taskRuntime.createTask({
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
          metadata,
        })
    if (!createdTask) {
      throw new Error(`Agent ${resumed?.task.id} is already running in another Gambit window.`)
    }
    const mailbox = new AgentMailbox()
    mailbox.onPost = input.membership?.onMessage
    this.mailboxes.set(createdTask.id, mailbox)

    const controller = new AbortController()
    const unregister = this.taskRuntime.registerController(
      createdTask.id,
      controller,
    )
    controller.signal.addEventListener('abort', () => mailbox.close(), { once: true })
    const onAbort = () => controller.abort()
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })

    let worktree: AgentWorktree | null = null
    let keptWorktree: KeptWorktree | null = null
    /** Runs however the agent ended: a failed one may still have useful changes. */
    const finishWorktree = async (): Promise<void> => {
      if (!worktree) return
      const finished = worktree
      worktree = null
      try {
        keptWorktree = await finishAgentWorktree(finished)
        await runHandle.setWorktree(keptWorktree ? finished : undefined)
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
      let prompt = input.prompt
      const savedWorktree = runHandle.record.worktree
      if (savedWorktree && existsSync(savedWorktree.path)) {
        worktree = savedWorktree
      } else if (isolation === 'worktree') {
        worktree = await createAgentWorktree(parentRoot, resumed ? generateId() : runHandle.record.id)
        controller.signal.throwIfAborted()
        if (resumed) {
          prompt = `[Your earlier worktree is gone. This is a new one, created from the last commit, so changes you made before may be missing.]\n\n${prompt}`
        }
      }
      return this.agentRunner.run({
        definition,
        prompt,
        mailbox,
        history: resumed?.messages,
        saveMessages: runHandle.saveMessages,
        apiKey: input.apiKey,
        modelId,
        reasoningEffort: definition.reasoningEffort ?? input.reasoningEffort,
        // Pins one host of the delegating agent's model; another model may not be there.
        providerSlug: modelId === input.modelId ? input.providerSlug : null,
        baseSystemPrompt: worktree
          ? `${input.baseSystemPrompt}\n\n${describeWorktreeToAgent(worktree)}`
          : input.baseSystemPrompt,
        agentExecutionOptions: {
          apiKey: input.apiKey,
          modelId: input.modelId,
          baseSystemPrompt: input.baseSystemPrompt,
          ...input.agentExecutionOptions,
          ...(worktree ? { workspaceRoot: worktree.workspaceRoot } : {}),
          agentTaskId: createdTask.id,
        },
        createTools: this.createChildTools,
        sessionId: input.sessionId,
        extraTools: input.membership?.tools ?? input.extraTools,
        waitForWork: input.membership?.waitForWork,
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

    /** Decide now whether to report, before saving the result lets a waiting caller go. */
    const startFinishing = (): boolean => {
      const { awaited } = this.taskRuntime.beginFinishing(createdTask.id)
      return detached && !awaited
    }

    const detach = (): boolean => {
      if (this.taskRuntime.isFinishing(createdTask.id) || controller.signal.aborted) return false
      if (detached) return true
      detached = true
      signal?.removeEventListener('abort', onAbort)
      const done = this.runs.get(createdTask.id)
      if (done) this.detached.set(createdTask.id, { sessionId: input.sessionId, done })
      void this.taskRuntime.updateTask(createdTask.id, { background: true })
      return true
    }

    /** Report to whoever started the agent, unless they are already waiting for it. */
    const reportEnd = (task: TaskRecord, output: string, wanted: boolean): void => {
      if (wanted && !input.membership) this.onDetachedEnd?.(task, output)
    }

    const runToEnd = async (): Promise<AgentTaskResult> => {
      try {
        const result = await (limit
          ? limit(runAgent, controller.signal)
          : runAgent())
        controller.signal.throwIfAborted()
        await finishWorktree()
        const output = keptWorktree ? `${result.output}\n\n${keptWorktree.note}` : result.output
        await runHandle.complete(output, result.summary)
        const report = startFinishing()
        const completedTask = await this.taskRuntime.updateTask(
          createdTask.id,
          {
            status: 'completed',
            finishedAt: new Date().toISOString(),
            progressSummary: result.summary,
          },
        )

        // Cancelled at the last moment: the store keeps that status.
        if (completedTask?.status === 'completed') reportEnd(completedTask, output, report)
        const ended: AgentTaskResult = {
          task: completedTask ?? createdTask,
          output,
          summary: result.summary,
          ...(keptWorktree ? { worktree: keptWorktree } : {}),
        }
        input.membership?.onEnd(ended.task, ended)
        return ended
      } catch (error) {
        await finishWorktree()
        await runHandle.fail(error)
        const reason = error instanceof Error ? error.message : String(error)
        const message = keptWorktree ? `${reason}\n\n${keptWorktree.note}` : reason
        const cancelled = controller.signal.aborted
        const report = startFinishing()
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
          const ended: AgentTaskResult = {
            task: failedTask ?? { ...createdTask, status: 'cancelled' },
            output: (keptWorktree as KeptWorktree | null)?.note ?? '',
            summary: 'Delegated agent cancelled',
            ...(keptWorktree ? { worktree: keptWorktree } : {}),
          }
          input.membership?.onEnd(ended.task, ended)
          return ended
        }
        input.membership?.onEnd(failedTask ?? { ...createdTask, status: 'failed', error: message })
        reportEnd(failedTask ?? { ...createdTask, status: 'failed', error: message }, '', report)
        throw Object.assign(new Error(message), {
          task: failedTask ?? createdTask,
        })
      } finally {
        signal?.removeEventListener('abort', onAbort)
        mailbox.close()
        this.mailboxes.delete(createdTask.id)
        unregister()
      }
    }

    const execute = (): Promise<AgentTaskResult> => {
      const run = runToEnd()
      const done = run.then(() => undefined, () => undefined).then(() => {
        this.runs.delete(createdTask.id)
        this.detachers.delete(createdTask.id)
        this.detached.delete(createdTask.id)
      })
      this.runs.set(createdTask.id, done)
      this.detachers.set(createdTask.id, detach)
      if (detached) this.detached.set(createdTask.id, { sessionId: input.sessionId, done })
      return run
    }

    return { task: createdTask, execute, detach }
  }
}
