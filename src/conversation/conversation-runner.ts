import { buildSwarmBatch } from '../agents/swarm'
import { generateId } from '../lib/id'
import { toCoreMessages } from '../lib/messages'
import { buildModelRuntimeSettings, createModelSelector, type ReasoningEffort } from '../lib/model'
import { ModelStreamRunner } from '../lib/streaming/model-stream-runner'
import { formatToolEvent } from '../lib/toolSummaries'
import { maxAgentSteps, maxDelegationDepth } from '../config'
import { getMemoryPrompt } from '../memory/memory-prompt'
import { formatRelevantMemories } from '../memory/memory-retrieval'
import { MemoryStore } from '../memory/memory-store'
import { createAiToolMap, createRuntimeToolSuite, type RuntimeToolSuite } from '../tools/index'
import type { ToolExecutionContext } from '../tools/tool-types'
import type { ToolExecutionResult } from '../tools/tool-executor'
import { compactMessages } from './compaction'
import {
  appendRuntimeNotice,
  appendTurnNote as appendTurnNoteToStore,
  buildTruncationNote as buildTurnTruncationNote,
  cancelInFlightToolMessages as cancelStoreInFlightToolMessages,
  finalizeInFlightToolMessages as finalizeStoreInFlightToolMessages,
  persistExecutedToolMessages as persistStoreExecutedToolMessages,
} from './turn-finalization'
import type { SteeringBridge } from './steering'
import { extractToolPreamble, type ToolPreamble } from './tool-preamble'
import { buildGoalSystemPrompt, isGoalMessage } from './goal'
import { getModelContextLength, getCompactionThreshold } from '../lib/model-info'
import { AssistantMessageBuilder } from './assistant-message-builder'
import { ConversationStore } from './conversation-store'
import type { ConversationMessage, ConversationToolCall, ConversationTurnRecord } from './conversation-types'

/**
 * Dependencies required by ConversationRunner to execute a full turn.
 * Most references come from AppRuntime via `bootstrap.ts`.
 */
export interface ConversationRunnerDependencies {
  store: ConversationStore
  baseSystemPrompt: string
  maxDelegationDepth?: number
  memoryStore: MemoryStore
  createToolContext: (options?: {
    allowedToolIds?: readonly string[]
    signal?: AbortSignal
    agentExecutionOptions?: ToolExecutionContext['agentExecutionOptions']
  }) => Partial<ToolExecutionContext>
  createToolSuite?: (options?: {
    includeSpawnAgent?: boolean
    discoverMCPServerTools?: boolean
    workspaceRoot?: string
  }) => Promise<RuntimeToolSuite>
  /** Override for the model stream runner (used by tests). */
  createModelStreamRunner?: () => Pick<ModelStreamRunner, 'run'>
  /**
   * Source of mid-turn user input. Omitted (or left unconnected) outside the
   * interactive REPL, which disables steering without changing the turn.
   */
  steering?: SteeringBridge
}

export interface RunConversationTurnOptions {
  userInput: string
  swarm?: boolean
  apiKey: string
  modelId: string
  reasoningEffort?: ReasoningEffort | null
  providerSlug?: string | null
  showReasoning?: boolean
  signal?: AbortSignal
  allowedToolIds?: readonly string[]
  disabledToolIds?: readonly string[]
  systemPromptOverride?: string
  appendSystemPrompt?: string
}

export function buildDelegatedAgentBaseSystemPrompt(basePrompt: string, goalSystemPrompt: string | null): string {
  return [basePrompt, goalSystemPrompt].filter(Boolean).join('\n\n')
}

/**
 * Drives a single user → assistant → tool turn for the main interactive loop.
 * Handles streaming, reasoning display, tool execution, compaction, and error recovery.
 */
export class ConversationRunner {
  constructor(private readonly dependencies: ConversationRunnerDependencies) {}

  async appendMessage(message: ConversationMessage): Promise<void> {
    await this.dependencies.store.appendMessage(message)
  }

  /** Execute a single tool call and persist the result back into the conversation store. */
  async executeToolCall(
    toolCall: ConversationToolCall,
    context: Partial<ToolExecutionContext> = {},
  ): Promise<ToolExecutionResult> {
    const baseContext = this.dependencies.createToolContext()
    const executionContext = {
      ...baseContext,
      ...context,
      toolCallId: toolCall.toolCallId,
    }
    const { executor } = await this.createToolSuite({
      includeSpawnAgent: true,
      discoverMCPServerTools: true,
      workspaceRoot: executionContext.workspaceRoot,
    })
    const result = await executor.execute(toolCall.toolId, toolCall.input, executionContext)

    await this.dependencies.store.appendMessage({
      id: result.event.toolCallId,
      role: 'tool',
      content: result.summary,
      timestamp: result.event.finishedAt ?? result.event.startedAt,
      metadata: {
        toolCallId: result.event.toolCallId,
        toolName: result.event.toolId,
        toolArgs: result.event.input,
        toolResult: result.event.output,
        toolStatus: result.event.status,
        toolArtifactPath: result.event.artifactPath,
      },
    })

    return result
  }

  /**
   * Compact older messages into a summary if the conversation exceeds the
   * model's context window. Returns whether compaction actually occurred.
   */
  async compact(options?: { apiKey?: string; modelId?: string }): Promise<{ compacted: boolean; summarizedCount: number }> {
    const snapshot = this.dependencies.store.getSnapshot()
    let maxTokens: number | undefined
    if (options?.modelId) {
      // Direct providers have no OpenRouter key; the lookup then uses the static
      // family table rather than the generic default threshold.
      const contextLength = await getModelContextLength(options.modelId, options.apiKey ?? '')
      maxTokens = getCompactionThreshold(contextLength)
    }
    const result = compactMessages(snapshot.messages, { maxTokens })
    if (result.compacted) {
      await this.dependencies.store.replaceMessages(result.messages)
    }
    return { compacted: result.compacted, summarizedCount: result.summarizedCount }
  }

  /**
   * Run one full turn: build system prompt, stream the model response,
   * execute any requested tools, and commit everything to the store.
   */
  async runTurn(options: RunConversationTurnOptions): Promise<ConversationTurnRecord> {
    const relevantMemoriesPromise = this.dependencies.memoryStore.getRelevantMemories(options.userInput)
    void relevantMemoriesPromise.catch(() => undefined)
    const preflightToolContext = this.dependencies.createToolContext({ signal: options.signal })
    const toolSuitePromise = this.createToolSuite({
      includeSpawnAgent: true,
      discoverMCPServerTools: true,
      workspaceRoot: preflightToolContext.workspaceRoot,
    })
    void toolSuitePromise.catch(() => undefined)

    await this.compact({ apiKey: options.apiKey, modelId: options.modelId })

    // Recalled memories go into the message history (not the system prompt):
    // they vary with each user input, and a changing system prompt invalidates
    // the provider's prompt cache for the entire conversation prefix.
    await this.appendMemoryContext(formatRelevantMemories(await relevantMemoriesPromise))

    const snapshot = this.dependencies.store.getSnapshot()
    const initialMessageCount = snapshot.messages.length
    const basePrompt = options.systemPromptOverride ?? this.dependencies.baseSystemPrompt
    const goalSystemPrompt = buildGoalSystemPrompt(snapshot.messages)
    const systemPrompt = [
      basePrompt,
      goalSystemPrompt,
      options.appendSystemPrompt,
      getMemoryPrompt(),
    ]
      .filter(Boolean)
      .join('\n\n')

    const toolContext = this.dependencies.createToolContext({
      signal: options.signal,
      agentExecutionOptions: {
        apiKey: options.apiKey,
        modelId: options.modelId,
        reasoningEffort: options.reasoningEffort,
        providerSlug: options.providerSlug,
        baseSystemPrompt: buildDelegatedAgentBaseSystemPrompt(basePrompt, goalSystemPrompt),
        delegationDepth: 0,
        maxDelegationDepth: this.dependencies.maxDelegationDepth ?? maxDelegationDepth,
        maxSteps: maxAgentSteps,
      },
    })
    const { registry, executor } = await toolSuitePromise
    const tools = createAiToolMap(registry, executor, {
      ...toolContext,
      allowedToolIds: options.allowedToolIds,
      disabledToolIds: options.disabledToolIds,
    })

    const selectModel = createModelSelector(options.apiKey)
    const modelSettings = buildModelRuntimeSettings({
      reasoningEffort: options.reasoningEffort,
      providerSlug: options.providerSlug,
    })

    const turn: ConversationTurnRecord = {
      id: generateId(),
      startedAt: new Date().toISOString(),
      userInput: options.userInput,
    }

    this.dependencies.store.setStatus('running')
    this.dependencies.store.setError(null)

    const assistantBuilder = new AssistantMessageBuilder(this.dependencies.store, Boolean(options.showReasoning))
    // Reason the model gave for each call, keyed by tool call id. Held for the
    // whole turn because the tool message is rewritten on result and error,
    // and each rewrite replaces its metadata.
    const toolPreambles = new Map<string, ToolPreamble>()
    const streamRunner = this.dependencies.createModelStreamRunner?.() ?? new ModelStreamRunner()

    try {
      if (options.swarm) {
        if (!tools.runAgents) throw new Error('/swarm requires the runAgents tool.')
        const toolCallId = generateId()
        const args = buildSwarmBatch(options.userInput)
        const call = { toolName: 'runAgents', args, toolCallId }
        await this.upsertToolMessage(toolCallId, {
          ...call, status: 'started', content: 'Investigating with three explorers',
        })
        const { output: result } = await executor.execute(call.toolName, args, {
          ...toolContext, toolCallId,
          agentExecutionOptions: toolContext.agentExecutionOptions && {
            ...toolContext.agentExecutionOptions, toolIds: Object.keys(tools),
          },
        })
        options.signal?.throwIfAborted()
        await this.upsertToolMessage(toolCallId, {
          ...call, result, status: 'completed', content: formatToolEvent({ ...call, status: 'completed', result }),
        })
      }
      const result = await streamRunner.run({
        streamId: turn.id,
        model: selectModel(options.modelId, modelSettings),
        messages: toCoreMessages(
          [
            {
              id: `${turn.id}-system`,
              role: 'system',
              content: systemPrompt,
              timestamp: new Date(),
              hidden: true,
            },
            ...this.dependencies.store.getSnapshot().messages
              .filter((message) => !isGoalMessage(message))
              .map((message) => ({
                ...message,
                timestamp: new Date(message.timestamp),
              })),
          ],
        ),
        tools,
        maxSteps: maxAgentSteps,
        signal: options.signal,
        promptCacheKey: this.dependencies.store.conversationId,
        steering: this.dependencies.steering
          ? {
              pull: () => this.dependencies.steering!.pull(),
              onSteered: async (texts) => {
                await this.recordSteeredMessages(texts)
              },
            }
          : undefined,
        logMetadata: {
          modelId: options.modelId,
          reasoningEffort: options.reasoningEffort ?? null,
          providerSlug: options.providerSlug ?? null,
          messageCount: snapshot.messages.length,
          toolCount: Object.keys(tools).length,
        },
        handlers: {
          onStepFinish: (tokens) => assistantBuilder.finishStep(tokens),
          onReasoningDelta: async (text) => {
            await assistantBuilder.appendReasoning(text)
          },
          onTextDelta: async (chunk) => {
            await assistantBuilder.appendText(chunk)
          },
          onToolCall: async (part) => {
            // The text streamed since the last tool call is this call's
            // preamble, so closing the segment has to happen before anything
            // else can overwrite it.
            const closedSegment = await assistantBuilder.startNextSegment()
            const toolCallId = part.toolCallId ?? generateId()
            const preambleText = extractToolPreamble(closedSegment)
            if (preambleText && closedSegment) {
              toolPreambles.set(toolCallId, { text: preambleText, sourceId: closedSegment.id })
            }
            const content = formatToolEvent({
              toolName: part.toolName ?? 'unknown',
              status: 'started',
              args: part.input ?? {},
              toolCallId,
            })
            await this.upsertToolMessage(toolCallId, {
              toolName: part.toolName ?? 'unknown',
              content,
              args: part.input ?? {},
              status: 'started',
              preamble: toolPreambles.get(toolCallId),
            })
          },
          onToolResult: async (part) => {
            if (part.preliminary) {
              return
            }
            const toolCallId = part.toolCallId ?? generateId()
            const content = formatToolEvent({
              toolName: part.toolName ?? 'unknown',
              status: 'completed',
              args: part.input ?? {},
              toolCallId,
              result: part.output,
            })
            await this.upsertToolMessage(toolCallId, {
              toolName: part.toolName ?? 'unknown',
              content,
              args: part.input ?? {},
              result: part.output,
              status: 'completed',
              preamble: toolPreambles.get(toolCallId),
            })
          },
          onToolError: async (part, errorMessage) => {
            const toolCallId = part.toolCallId ?? generateId()
            const content = formatToolEvent({
              toolName: part.toolName ?? 'unknown',
              status: 'failed',
              args: part.input ?? {},
              toolCallId,
              result: `Error: ${errorMessage}`,
            })
            await this.upsertToolMessage(toolCallId, {
              toolName: part.toolName ?? 'unknown',
              content,
              args: part.input ?? {},
              result: `Error: ${errorMessage}`,
              status: 'failed',
              preamble: toolPreambles.get(toolCallId),
            })
          },
        },
      })

      let finalContent = await assistantBuilder.finish(result.text)
      turn.finishedAt = new Date().toISOString()
      turn.finishReason = result.finishReason

      if (result.aborted) {
        // The user aborted mid-turn: never persist the partial turn as a
        // success. In-flight tools are marked cancelled so replaying the
        // transcript produces honest tool results.
        turn.interrupted = true
        this.cancelInFlightToolMessages(initialMessageCount)
      } else {
        const truncationNote = this.buildTruncationNote(result.finishReason, result.stepCount)
        if (truncationNote) {
          finalContent = this.appendTurnNote(initialMessageCount, finalContent, truncationNote)
        }
      }

      turn.assistantOutput = finalContent

      const turnMessages = this.dependencies.store.getSnapshot().messages
        .slice(initialMessageCount)
        .filter((message) => !message.metadata?.runtimeNotice)
      await this.dependencies.store.persistMessages(turnMessages)
      this.dependencies.store.setStatus('idle')
      return turn
    } catch (error) {
      // Tools that already executed had real side effects: persist their
      // messages so the on-disk transcript matches what actually happened,
      // even though the assistant segments of the failed turn are dropped.
      // Tools still mid-execution when the error hit must not be persisted
      // frozen at 'started' (forever-spinner on resume): mark them failed.
      if (options.signal?.aborted) {
        this.cancelInFlightToolMessages(initialMessageCount)
        await this.persistExecutedToolMessages(initialMessageCount)
        assistantBuilder.removeTurnMessages()
        this.dependencies.store.setStatus('idle')
        return { ...turn, interrupted: true, finishedAt: new Date().toISOString() }
      }
      this.finalizeInFlightToolMessages(initialMessageCount, 'failed', '[interrupted by error]')
      await this.persistExecutedToolMessages(initialMessageCount)
      assistantBuilder.removeTurnMessages()
      const errorMessage = error instanceof Error ? error.message : String(error)
      // The error banner is dismissable and in-memory only. Leave a lasting
      // record so the user can see why work stopped, and so whichever model
      // continues knows the previous turn was cut short.
      await appendRuntimeNotice(
        this.dependencies.store,
        `Stopped before finishing: ${errorMessage}\nCompleted tool calls were kept. Send a message to continue, or switch models with /model.`,
      )
      this.dependencies.store.setStatus('idle')
      this.dependencies.store.setError(errorMessage)
      throw error
    }
  }

  /**
   * Record steering the model has just been handed as real user messages, so
   * the transcript shows the interjection where it actually landed rather than
   * making the model's change of course look unprompted. Persistence is left
   * to the end of the turn, matching assistant and tool messages.
   */
  private async recordSteeredMessages(texts: readonly string[]): Promise<void> {
    for (const text of texts) {
      await this.dependencies.store.pushMessage(
        {
          id: generateId(),
          role: 'user',
          content: text,
          timestamp: new Date().toISOString(),
          metadata: { steering: true },
        },
        { persist: false },
      )
    }
  }

  /** Mark this turn's in-flight ('started') tool messages as cancelled. */
  private cancelInFlightToolMessages(initialMessageCount: number): void {
    cancelStoreInFlightToolMessages(this.dependencies.store, initialMessageCount)
  }

  /**
   * Rewrite this turn's in-flight ('started') tool messages to a terminal
   * status. A tool persisted frozen at 'started' renders as a forever-spinner
   * when the conversation is resumed.
   */
  private finalizeInFlightToolMessages(
    initialMessageCount: number,
    status: 'cancelled' | 'failed',
    note: string,
  ): void {
    finalizeStoreInFlightToolMessages(this.dependencies.store, initialMessageCount, status, note)
  }

  /** Note appended when the model stopped from output-token or step exhaustion. */
  private buildTruncationNote(finishReason: string | undefined, stepCount: number): string | null {
    return buildTurnTruncationNote(finishReason, stepCount)
  }

  /** Append a visible note to the turn's final assistant message (or add one). */
  private appendTurnNote(initialMessageCount: number, finalContent: string, note: string): string {
    return appendTurnNoteToStore(this.dependencies.store, initialMessageCount, finalContent, note)
  }

  /**
   * On a mid-turn error, persist the parts of the turn that really happened:
   * tool messages recording executed side effects, and steering the user typed
   * mid-turn (dropping that would silently discard their input).
   */
  private async persistExecutedToolMessages(initialMessageCount: number): Promise<void> {
    await persistStoreExecutedToolMessages(this.dependencies.store, initialMessageCount)
  }

  /**
   * Persist recalled memory context as a hidden user-role message so it
   * replays identically on later turns (keeping the prompt prefix cacheable).
   * Exactly one memory-context message is kept: a new recall supersedes all
   * prior ones instead of accumulating a hidden blob per turn. Removing the
   * old early-position message changes the prompt prefix anyway, so one
   * stable-position memory message is strictly better for the cache than an
   * ever-growing pile of them. Skipped when empty or unchanged.
   */
  private async appendMemoryContext(memoryContext: string): Promise<void> {
    if (!memoryContext) {
      return
    }

    const messages = this.dependencies.store.getSnapshot().messages
    const priorMemoryMessages = messages.filter((message) => message.metadata?.memoryContext)
    const latest = priorMemoryMessages[priorMemoryMessages.length - 1]

    if (priorMemoryMessages.length === 1 && latest?.content === memoryContext) {
      return
    }

    const newMessage: ConversationMessage =
      latest?.content === memoryContext
        ? latest
        : {
            id: generateId(),
            role: 'user',
            content: memoryContext,
            timestamp: new Date().toISOString(),
            hidden: true,
            metadata: { memoryContext: true },
          }

    if (priorMemoryMessages.length === 0) {
      await this.dependencies.store.pushMessage(newMessage)
      return
    }

    // Supersede: drop every prior memory-context message and append the
    // current one, persisting the removal so resumed sessions replay a single
    // memory message too.
    const withoutMemory = messages.filter((message) => !message.metadata?.memoryContext)
    await this.dependencies.store.replaceMessages([...withoutMemory, newMessage])
  }

  /** Insert a new tool message or update an existing one by toolCallId. */
  private async upsertToolMessage(
    toolCallId: string,
    options: {
      toolName: string
      content: string
      args: unknown
      result?: unknown
      status: 'started' | 'completed' | 'failed'
      artifactPath?: string
      preamble?: ToolPreamble
    },
  ): Promise<void> {
    const existing = this.dependencies.store
      .getSnapshot()
      .messages.find((message) => message.metadata?.toolCallId === toolCallId || message.id === toolCallId)

    if (existing) {
      this.dependencies.store.updateMessage(existing.id, {
        content: options.content,
        metadata: {
          toolCallId,
          toolName: options.toolName,
          toolArgs: options.args,
          toolResult: options.result,
          toolStatus: options.status,
          toolArtifactPath: options.artifactPath,
          // Metadata is replaced wholesale here, so the preamble captured when
          // the call started has to be re-applied on every later update.
          toolPreamble: options.preamble?.text,
          toolPreambleSourceId: options.preamble?.sourceId,
        },
      })
      return
    }

    await this.dependencies.store.pushMessage(
      {
        id: toolCallId,
        role: 'tool',
        content: options.content,
        timestamp: new Date().toISOString(),
        metadata: {
          toolCallId,
          toolName: options.toolName,
          toolArgs: options.args,
          toolResult: options.result,
          toolStatus: options.status,
          toolArtifactPath: options.artifactPath,
          toolPreamble: options.preamble?.text,
          toolPreambleSourceId: options.preamble?.sourceId,
        },
      },
      { persist: false },
    )
  }

  private async createToolSuite(options: {
    includeSpawnAgent?: boolean
    discoverMCPServerTools?: boolean
    workspaceRoot?: string
  }): Promise<RuntimeToolSuite> {
    if (this.dependencies.createToolSuite) {
      return this.dependencies.createToolSuite(options)
    }

    return createRuntimeToolSuite({
      includeSpawnAgent: options.includeSpawnAgent,
      discoverMCPServerTools: options.discoverMCPServerTools,
      workspaceRoot: options.workspaceRoot,
    })
  }
}
