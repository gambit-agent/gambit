import { buildSwarmBatch } from '../agents/swarm'
import type { ReviewOutcome, ReviewPending, ReviewPlan, ReviewResult } from '../review/review-types'
import { summarizeReviewOutcome } from '../review/review-tool'
import { formatReviewBackgroundReport, formatReviewFailureReport } from '../review/review-report'
import { isInterrupted } from '../lib/interrupts'
import { generateId } from '../lib/id'
import { formatRuntimeNotice } from '../lib/messages'
import { buildModelRuntimeSettings, createModelSelector, type ReasoningEffort } from '../lib/model'
import { type ModelStreamRunOptions, ModelStreamRunner, type SteeringText } from '../lib/streaming/model-stream-runner'
import { formatToolEvent } from '../lib/toolSummaries'
import { DEFAULT_MODEL_CONTEXT_LENGTH, maxAgentSteps, maxDelegationDepth } from '../config'
import { reportWarning } from '../lib/diagnostics'
import { getTodos } from '../lib/todos'
import { formatSavedMemories, memoryPolicyPrompt } from '../memory/memory-prompt'
import { MemoryStore } from '../memory/memory-store'
import { createAiToolMap, createRuntimeToolSuite, listOnDemandTools, type RuntimeToolOptions, type RuntimeToolSuite } from '../tools/index'
import { countDefinitionTokens, unwrapToolCall } from '../tools/on-demand-tools'
import { ToolRestriction } from '../tools/tool-restriction'
import type { ToolExecutionContext } from '../tools/tool-types'
import type { ToolExecutionResult } from '../tools/tool-executor'
import { listMCPServerConfigs } from '../lib/mcp-config'
import { PROJECT_DOC_SEPARATOR } from '../lib/projectDocs'
import { compactConversation, estimateTokens, type Summarizer } from './compaction'
import { analyzeMessages, bySize, type ContextBreakdown } from './context-breakdown'
import { createStepCompactor, estimatePromptOverhead, measureTools } from './step-compaction'
import { createSummarizer, type CreateSummarizerOptions } from './summarizer'
import {
  appendRuntimeNotice,
  appendTurnNote as appendTurnNoteToStore,
  buildTruncationNote as buildTurnTruncationNote,
  cancelInFlightToolMessages as cancelStoreInFlightToolMessages,
  finalizeInFlightToolMessages as finalizeStoreInFlightToolMessages,
  persistExecutedToolMessages as persistStoreExecutedToolMessages,
} from './turn-finalization'
import { allowsSessionTool, createSessionRestriction, type SessionAgent } from '../agents/session-agent'
import { describeModel } from '../lib/environment-context'
import type { MessageAgentInput } from '../tasks/agent-task-runner'
import type { UsageMeter, UsageSource } from '../lib/usage-types'
import type { UsageTracker } from '../session/usage-tracker'
import type { AgentReports } from './agent-reports'
import type { SteeringBridge } from './steering'
import { extractToolPreamble, type ToolPreamble } from './tool-preamble'
import { buildGoalSystemPrompt } from './goal'
import { nextStepsPrompt } from './next-steps'
import { getModelContextLength, getCompactionThreshold } from '../lib/model-info'
import { usesEarlierReasoning } from '../lib/reasoning-support'
import { AssistantMessageBuilder } from './assistant-message-builder'
import { ConversationStore } from './conversation-store'
import { ExactHistory } from './exact-history'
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
  /** Machine and project facts appended to the system prompt. */
  describeEnvironment?: (conversationId: string) => Promise<string>
  /** Plan and running tasks, restated after compaction. */
  describeSessionState?: () => Promise<string>
  /** Override for the summary writer (used by tests). */
  createSummarizer?: (options: CreateSummarizerOptions) => Summarizer
  /** Override for the model stream runner (used by tests). */
  createModelStreamRunner?: () => Pick<ModelStreamRunner, 'run'>
  /**
   * Source of mid-turn user input. Omitted (or left unconnected) outside the
   * interactive REPL, which disables steering without changing the turn.
   */
  steering?: SteeringBridge
  /** Expands what the user typed mid-turn, as for a message of its own. */
  prepareSteering?: (text: string) => Promise<SteeringText>
  /** Counts what the conversation costs, and holds requests at its limit. */
  usage?: UsageTracker
  /** Results of background agents that arrive while a turn runs. */
  agentReports?: AgentReports
  /** The agent this conversation runs as. */
  sessionAgent?: SessionAgent | null
  /** End replies with what the user can do next. */
  offersNextSteps?: boolean
  /** Runs when a turn is over, before the conversation counts as idle. */
  onTurnEnd?: () => Promise<void>
}

export interface RunConversationTurnOptions {
  userInput: string
  swarm?: boolean
  review?: ReviewPlan
  apiKey: string
  modelId: string
  reasoningEffort?: ReasoningEffort | null
  providerSlug?: string | null
  showReasoning?: boolean
  signal?: AbortSignal
  allowedToolIds?: readonly string[]
  disabledToolIds?: readonly string[]
  /** `allowed-tools` of the command or skill the user started this turn with. */
  toolLimit?: { source: string; allowedTools: readonly string[] }
  systemPromptOverride?: string
  appendSystemPrompt?: string
}

export interface CompactConversationOptions {
  apiKey?: string
  modelId?: string
  providerSlug?: string | null
  signal?: AbortSignal
  /** Compact even though the context is not full. */
  force?: boolean
  /** What the summary should concentrate on. */
  focus?: string
}

/** Subagents follow the same goal and saved memories as the agent that starts them. */
export function buildDelegatedAgentBaseSystemPrompt(
  basePrompt: string,
  goalSystemPrompt: string | null,
  savedMemories = '',
  environment = '',
): string {
  return [basePrompt, goalSystemPrompt, savedMemories, environment].filter(Boolean).join('\n\n')
}

/**
 * Drives a single user → assistant → tool turn for the main interactive loop.
 * Handles streaming, reasoning display, tool execution, compaction, and error recovery.
 */
export class ConversationRunner {
  private activeTurn: Promise<void> = Promise.resolve()
  private readonly history = new ExactHistory()
  /** Tool definitions of the last request, and those it only named. */
  private lastTools: { sent: Map<string, number>; onDemand: ContextBreakdown['onDemand'] } | null = null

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
   * Replace older messages with a summary once the conversation nears the
   * model's context window, or right away with `force`.
   */
  async compact(options: CompactConversationOptions = {}): Promise<{
    compacted: boolean
    summarizedCount: number
    originalTokens: number
    compactedTokens: number
  }> {
    const { store } = this.dependencies
    const { messages, status, contextOverheadTokens } = store.getSnapshot()
    // Direct providers have no OpenRouter key; the lookup then uses the static
    // family table rather than the generic default.
    const contextLength = options.modelId
      ? await getModelContextLength(options.modelId, options.apiKey ?? '')
      : DEFAULT_MODEL_CONTEXT_LENGTH
    const maxTokens = getCompactionThreshold(contextLength)
    // Writing the summary takes a while; show that something is happening.
    const summarize = options.modelId ? this.createSummarizer({ ...options, modelId: options.modelId }) : undefined
    const result = await compactConversation(messages, {
      limitTokens: Math.max(maxTokens * 0.25, maxTokens - contextOverheadTokens),
      force: options.force,
      focus: options.focus,
      summarize: summarize && ((request) => {
        store.setStatus('running')
        return summarize(request)
      }),
      describeState: this.dependencies.describeSessionState,
      onSummaryError: (error) => {
        if (!options.signal?.aborted) {
          reportWarning('Could not summarize the conversation with the model; used a shorter automatic summary:', error)
        }
      },
    }).finally(() => store.setStatus(status))
    // Interrupted while summarizing: keep the conversation as it was rather
    // than trading it for the mechanical fallback.
    const compacted = result.compacted && !options.signal?.aborted
    if (compacted) {
      const todos = getTodos(messages)
      await store.replaceMessages(result.messages.map((message) =>
        message.metadata?.compactionSummary && todos.length > 0 ? { ...message, metadata: { ...message.metadata, todos } } : message))
      store.setStatus(status)
    }
    return {
      compacted,
      summarizedCount: result.summarizedCount,
      originalTokens: result.originalTokens,
      compactedTokens: result.compactedTokens,
    }
  }

  private readonly isToolAllowed = (toolId: string): boolean => {
    const { sessionAgent } = this.dependencies
    return !sessionAgent || allowsSessionTool(sessionAgent.definition, toolId)
  }

  private createSummarizer(options: CompactConversationOptions & { modelId: string }): Summarizer {
    return (this.dependencies.createSummarizer ?? createSummarizer)({
      apiKey: options.apiKey ?? '',
      modelId: options.modelId,
      providerSlug: options.providerSlug,
      signal: options.signal,
      meter: this.createMeter('summary'),
    })
  }

  private createMeter(source: UsageSource): UsageMeter | undefined {
    return this.dependencies.usage?.createMeter({ conversationId: this.dependencies.store.conversationId, source })
  }

  /**
   * Size of the prompt around the messages before the first turn has measured
   * it. MCP tools are left out: connecting to servers waits until they are needed.
   */
  async measureContextOverhead(): Promise<void> {
    const { store, baseSystemPrompt, sessionAgent } = this.dependencies
    if (store.getSnapshot().contextOverheadTokens > 0) return
    const [toolSuite, savedMemories] = await Promise.all([
      this.createToolSuite({ includeSpawnAgent: true, discoverMCPServerTools: false }),
      this.loadSavedMemories(),
    ])
    const tokens = await estimatePromptOverhead(
      [baseSystemPrompt, sessionAgent?.instructions, memoryPolicyPrompt, savedMemories].filter(Boolean).join('\n\n'),
      (await this.selectTools(toolSuite)).tools,
    )
    if (store.getSnapshot().contextOverheadTokens === 0) store.setContextOverhead(tokens)
  }

  /** The system prompt, and the pieces of it that agents get as well. */
  private async buildPrompt(options: Pick<RunConversationTurnOptions, 'systemPromptOverride' | 'appendSystemPrompt'> & { modelId?: string }) {
    const { store, describeEnvironment, baseSystemPrompt, sessionAgent, offersNextSteps } = this.dependencies
    // Read every turn so a memory saved, edited or forgotten anywhere applies at
    // once. The text only changes when the memories do, which keeps the system
    // prompt cacheable across turns.
    const savedMemories = await this.loadSavedMemories()
    const environment = await describeEnvironment?.(store.conversationId) ?? ''
    const basePrompt = options.systemPromptOverride ?? baseSystemPrompt
    const goalSystemPrompt = buildGoalSystemPrompt(store.getSnapshot().messages)
    const sections = [
      basePrompt,
      sessionAgent?.instructions,
      goalSystemPrompt,
      // Whoever replaces the instructions decides about replies as well.
      offersNextSteps && options.systemPromptOverride === undefined && nextStepsPrompt,
      options.appendSystemPrompt,
      memoryPolicyPrompt,
      savedMemories,
      environment,
      options.modelId && describeModel(options.modelId),
    ]
    return { basePrompt, goalSystemPrompt, savedMemories, environment, sections }
  }

  private async selectTools({ registry, executor }: RuntimeToolSuite, options: RuntimeToolOptions = {}) {
    const selection = { ...options, isToolAllowed: this.isToolAllowed, loadOnDemand: true }
    const tools = createAiToolMap(registry, executor, selection)
    const onDemand = listOnDemandTools(registry, selection)
    return {
      tools,
      sizes: { sent: await measureTools(tools), onDemand: { count: onDemand.length, tokens: countDefinitionTokens(onDemand) } },
    }
  }

  /** What the next request would be made of. */
  async measureContext({ modelId, apiKey = '' }: { modelId?: string; apiKey?: string } = {}): Promise<ContextBreakdown> {
    const { store, usage } = this.dependencies
    const { messages, conversationId } = store.getSnapshot()
    const [{ sections, basePrompt, savedMemories }, max] = await Promise.all([
      this.buildPrompt({ modelId }),
      modelId ? getModelContextLength(modelId, apiKey) : DEFAULT_MODEL_CONTEXT_LENGTH,
    ])
    // Without connecting to MCP servers, which waits until they are needed.
    const { sent: tools, onDemand } = this.lastTools
      ?? (await this.selectTools(await this.createToolSuite({ includeSpawnAgent: true, discoverMCPServerTools: false }))).sizes
    const sumTools = (isWanted: (id: string) => boolean) => [...tools].reduce((sum, [id, tokens]) => sum + (isWanted(id) ? tokens : 0), 0)
    const docs = estimateTokens(basePrompt.split(PROJECT_DOC_SEPARATOR).slice(1).join(PROJECT_DOC_SEPARATOR))
    const memory = estimateTokens(savedMemories)
    const analyzed = analyzeMessages(messages)
    const parts: ContextBreakdown['parts'] = {
      ...analyzed.parts,
      instructions: estimateTokens(sections.filter(Boolean).join('\n\n')) - docs - memory + analyzed.parts.instructions,
      docs,
      memory,
      tools: sumTools((id) => !id.startsWith('mcp__')),
      mcp: sumTools((id) => id.startsWith('mcp__')),
      reasoning: Math.ceil(this.history.countReasoning(messages) / 4),
    }
    const lastRequest = usage?.getEntries(conversationId).findLast(({ source, input }) => source === 'conversation' && input > 0)
    return {
      parts,
      tools: bySize(tools),
      onDemand,
      results: analyzed.results,
      items: analyzed.items,
      used: Object.values(parts).reduce((sum, tokens) => sum + tokens, 0),
      max,
      compactAt: getCompactionThreshold(max),
      measured: lastRequest ? lastRequest.input + lastRequest.output : null,
      hasUnknownMcpTools: !this.lastTools && listMCPServerConfigs({ enabledOnly: true }).length > 0,
    }
  }

  /**
   * Run one full turn: build system prompt, stream the model response,
   * execute any requested tools, and commit everything to the store.
   */
  runTurn(options: RunConversationTurnOptions): Promise<ConversationTurnRecord> {
    const turn = this.executeTurn(options)
    this.activeTurn = turn.then(() => undefined, () => undefined)
    return turn
  }

  /** Resolves once the last turn has saved what it did, also when it was interrupted. */
  waitForTurn(): Promise<void> {
    return this.activeTurn
  }

  private async executeTurn(options: RunConversationTurnOptions): Promise<ConversationTurnRecord> {
    this.dependencies.usage?.resume(this.dependencies.store.conversationId)
    const preflightToolContext = this.dependencies.createToolContext({ signal: options.signal })
    const toolSuitePromise = this.createToolSuite({
      includeSpawnAgent: true,
      discoverMCPServerTools: true,
      workspaceRoot: preflightToolContext.workspaceRoot,
    })
    void toolSuitePromise.catch(() => undefined)

    const { basePrompt, goalSystemPrompt, savedMemories, environment, sections } = await this.buildPrompt(options)
    const { sessionAgent } = this.dependencies
    const maxSteps = Math.min(maxAgentSteps, sessionAgent?.definition.maxTurns ?? Infinity)
    const systemPrompt = sections.filter(Boolean).join('\n\n')

    const baseToolContext = this.dependencies.createToolContext({
      signal: options.signal,
      agentExecutionOptions: {
        apiKey: options.apiKey,
        modelId: options.modelId,
        reasoningEffort: options.reasoningEffort,
        providerSlug: options.providerSlug,
        baseSystemPrompt: buildDelegatedAgentBaseSystemPrompt(basePrompt, goalSystemPrompt, savedMemories, environment),
        delegationDepth: 0,
        maxDelegationDepth: this.dependencies.maxDelegationDepth ?? maxDelegationDepth,
        maxSteps: maxAgentSteps,
      },
    })
    const toolContext = {
      ...baseToolContext,
      toolRestriction: new ToolRestriction({
        ...options.toolLimit,
        parent: sessionAgent ? createSessionRestriction(sessionAgent.definition) : undefined,
      }),
    }
    const toolSuite = await toolSuitePromise
    const { executor } = toolSuite
    const { tools, sizes } = await this.selectTools(toolSuite, {
      ...toolContext,
      allowedToolIds: options.allowedToolIds,
      disabledToolIds: options.disabledToolIds,
    })
    this.lastTools = sizes
    const overheadTokens = await estimatePromptOverhead(systemPrompt, tools)
    this.dependencies.store.setContextOverhead(overheadTokens)
    await this.compact({
      apiKey: options.apiKey,
      modelId: options.modelId,
      providerSlug: options.providerSlug,
      signal: options.signal,
    })
    const snapshot = this.dependencies.store.getSnapshot()
    const initialMessageCount = snapshot.messages.length

    const selectModel = createModelSelector(options.apiKey, this.createMeter('conversation'))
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

    /** Reasoning may only go back to the model and host it came from. */
    const modelKey = `${options.modelId} ${options.providerSlug ?? ''}`
    let sentMessages: Parameters<NonNullable<ModelStreamRunOptions['onContext']>>[0] = []

    try {
      if (options.review) {
        const toolCallId = generateId()
        const plan = options.review
        // The rules and the user's request are for the reviewers, not for this conversation.
        const args = { target: plan.target, fix: plan.fix, deep: plan.deep, showAll: plan.showAll }
        const conversationId = this.dependencies.store.conversationId
        await this.upsertToolMessage(toolCallId, {
          toolName: 'review',
          args,
          status: 'started',
          content: `Reviewing ${args.target.label}`,
        })
        // Its own controller so a message can detach the review from this turn.
        const reviewController = new AbortController()
        let detached = false
        const onTurnAbort = () => {
          if (!detached) reviewController.abort()
        }
        if (toolContext.signal?.aborted) reviewController.abort()
        else toolContext.signal?.addEventListener('abort', onTurnAbort, { once: true })
        const execution = executor.execute('review', plan, {
          ...toolContext,
          signal: reviewController.signal,
          toolCallId,
          agentExecutionOptions: toolContext.agentExecutionOptions && {
            ...toolContext.agentExecutionOptions,
            toolIds: Object.keys(tools),
          },
        })
        const raced = execution.then(
          (result) => ({ ok: true as const, result }),
          (error) => ({ ok: false as const, error }),
        )
        // A message answered right away: the review keeps running in the background.
        const interrupted = await isInterrupted(raced, toolContext.onInterrupt)
        if (interrupted) {
          detached = true
          toolContext.signal?.removeEventListener('abort', onTurnAbort)
          const pending: ReviewPending = {
            kind: 'review-pending',
            target: args.target,
            note: `The review of ${args.target.label} is still running in the background; its result will be reported when it finishes.`,
          }
          await this.upsertToolMessage(toolCallId, {
            toolName: 'review',
            args,
            result: pending,
            status: 'completed',
            content: summarizeReviewOutcome(pending),
          })
          void raced.then(async (outcome) => {
            if (!outcome.ok) {
              await this.reportBackgroundReviewFailure(conversationId, plan, outcome.error)
              return
            }
            await this.finishBackgroundReview(conversationId, toolCallId, plan, outcome.result.output as ReviewOutcome)
          }).catch((error) => reportWarning('Could not report a review:', error))
        } else {
          const outcome = await raced
          toolContext.signal?.removeEventListener('abort', onTurnAbort)
          if (!outcome.ok) throw outcome.error
          const result = outcome.result.output as ReviewOutcome
          await this.upsertToolMessage(toolCallId, {
            toolName: 'review',
            args,
            result,
            status: 'completed',
            content: summarizeReviewOutcome(result),
          })
          options.signal?.throwIfAborted()
        }
      }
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
      // Everything reported so far is in the history sent below.
      this.dependencies.agentReports?.startTurn()
      const result = await streamRunner.run({
        streamId: turn.id,
        model: selectModel(options.modelId, modelSettings),
        messages: this.history.build(modelKey, systemPrompt, this.dependencies.store.getSnapshot().messages),
        onContext: (messages) => {
          sentMessages = messages
        },
        tools,
        maxSteps,
        signal: options.signal,
        promptCacheKey: this.dependencies.store.conversationId,
        compact: createStepCompactor({
          getMaxTokens: async () => getCompactionThreshold(await getModelContextLength(options.modelId, options.apiKey)),
          overheadTokens,
          summarize: this.createSummarizer({ ...options, signal: options.signal }),
          describeState: this.dependencies.describeSessionState,
        }),
        inbox: () => (this.dependencies.agentReports?.take() ?? []).map(formatRuntimeNotice),
        onInterrupt: this.dependencies.steering?.onSteer,
        steering: this.dependencies.steering
          ? {
              pull: () => this.dependencies.steering!.pull(),
              prepare: this.dependencies.prepareSteering,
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
          onRestart: async () => {
            await assistantBuilder.startNextSegment()
          },
          onReasoningDelta: async (text) => {
            await assistantBuilder.appendReasoning(text)
          },
          onTextDelta: async (chunk) => {
            await assistantBuilder.appendText(chunk)
          },
          onToolCall: async (call) => {
            const part = unwrapToolCall(call)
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
              onDemand: part.onDemand,
              preamble: toolPreambles.get(toolCallId),
            })
          },
          onToolResult: async (call) => {
            if (call.preliminary) {
              return
            }
            const part = unwrapToolCall(call)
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
              onDemand: part.onDemand,
              preamble: toolPreambles.get(toolCallId),
            })
          },
          onToolError: async (call, errorMessage) => {
            const part = unwrapToolCall(call)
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
              onDemand: part.onDemand,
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
        this.dependencies.agentReports?.pause()
        this.cancelInFlightToolMessages(initialMessageCount)
      } else {
        const truncationNote = buildTurnTruncationNote(result.finishReason, result.stepCount, maxSteps)
        if (truncationNote) {
          finalContent = this.appendTurnNote(initialMessageCount, finalContent, truncationNote)
        } else if (sentMessages.length > 0 && usesEarlierReasoning(options.modelId)) {
          this.history.keep({
            model: modelKey,
            before: snapshot.messages,
            after: this.dependencies.store.getSnapshot().messages,
            messages: sentMessages,
            replyIds: assistantBuilder.messageIds,
          })
        }
      }

      turn.assistantOutput = finalContent

      const turnMessages = this.dependencies.store.getSnapshot().messages
        .slice(initialMessageCount)
        .filter((message) => !message.metadata?.runtimeNotice)
      await this.dependencies.store.persistMessages(turnMessages)
      await this.finishTurn()
      return turn
    } catch (error) {
      this.dependencies.agentReports?.pause(options.signal?.aborted ? 'interrupted' : 'failed')
      // Tools that already executed had real side effects: persist their
      // messages so the on-disk transcript matches what actually happened,
      // even though the assistant segments of the failed turn are dropped.
      // Tools still mid-execution when the error hit must not be persisted
      // frozen at 'started' (forever-spinner on resume): mark them failed.
      if (options.signal?.aborted) {
        this.cancelInFlightToolMessages(initialMessageCount)
        await this.persistExecutedToolMessages(initialMessageCount)
        assistantBuilder.removeTurnMessages()
        await this.finishTurn()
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
      await this.finishTurn()
      this.dependencies.store.setError(errorMessage)
      throw error
    }
  }

  /**
   * What an agent gets when it is started or resumed outside a turn, because
   * the user writes to it directly: the same prompt and limits as from a turn.
   */
  async getDelegationDefaults(
    model: Pick<RunConversationTurnOptions, 'apiKey' | 'modelId' | 'reasoningEffort' | 'providerSlug'>,
  ): Promise<Pick<MessageAgentInput, 'apiKey' | 'modelId' | 'reasoningEffort' | 'providerSlug' | 'baseSystemPrompt' | 'agentExecutionOptions' | 'sessionId'>> {
    const { store, baseSystemPrompt: basePrompt, describeEnvironment, sessionAgent } = this.dependencies
    const [savedMemories, environment, { registry }] = await Promise.all([
      this.loadSavedMemories(),
      describeEnvironment?.(store.conversationId) ?? '',
      this.createToolSuite({ includeSpawnAgent: true, discoverMCPServerTools: true }),
    ])
    const baseSystemPrompt = buildDelegatedAgentBaseSystemPrompt(
      basePrompt, buildGoalSystemPrompt(store.getSnapshot().messages), savedMemories, environment,
    )
    return {
      ...model,
      baseSystemPrompt,
      sessionId: store.conversationId,
      agentExecutionOptions: {
        ...model,
        baseSystemPrompt,
        delegationDepth: 1,
        maxDelegationDepth: this.dependencies.maxDelegationDepth ?? maxDelegationDepth,
        maxSteps: maxAgentSteps,
        toolIds: registry.list().map(({ id }) => id).filter(this.isToolAllowed),
        toolRestriction: sessionAgent ? createSessionRestriction(sessionAgent.definition) : undefined,
      },
    }
  }

  private async finishTurn(): Promise<void> {
    await this.dependencies.onTurnEnd?.().catch(() => undefined)
    this.dependencies.store.setStatus('idle')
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

  /** A review that went on after a user message finished: update its message and report it. */
  private async finishBackgroundReview(
    conversationId: string,
    toolCallId: string,
    plan: ReviewPlan,
    outcome: ReviewOutcome,
  ): Promise<void> {
    const { store, agentReports } = this.dependencies
    if (store.conversationId !== conversationId) return
    if (outcome.kind === 'review-pending') return
    const result: ReviewResult = outcome
    const rewritten = await store.rewriteMessage(toolCallId, {
      content: summarizeReviewOutcome(result),
      metadata: {
        toolCallId,
        toolName: 'review',
        toolArgs: { target: plan.target, fix: plan.fix, deep: plan.deep, showAll: plan.showAll },
        toolResult: result,
        toolStatus: 'completed',
      },
    }).catch(() => false)
    if (!rewritten) reportWarning('Could not update the review result in the transcript:', toolCallId)
    const report = formatReviewBackgroundReport(plan, result)
    await appendRuntimeNotice(store, report, {
      agentReport: 'completed',
      reportTitle: `Review of ${plan.target.label}`,
    })
    agentReports?.add(report)
  }

  private async reportBackgroundReviewFailure(conversationId: string, plan: ReviewPlan, error: unknown): Promise<void> {
    const { store, agentReports } = this.dependencies
    if (store.conversationId !== conversationId) return
    const report = formatReviewFailureReport(plan, error)
    await appendRuntimeNotice(store, report, {
      agentReport: 'failed',
      reportTitle: `Review of ${plan.target.label}`,
    })
    agentReports?.add(report)
  }

  private async loadSavedMemories(): Promise<string> {
    try {
      return formatSavedMemories(await this.dependencies.memoryStore.list())
    } catch (error) {
      // The turn is still useful without memories, but never silently.
      reportWarning('Saved memories could not be loaded:', error)
      return ''
    }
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
      onDemand?: boolean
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
          toolOnDemand: options.onDemand,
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
          toolOnDemand: options.onDemand,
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
