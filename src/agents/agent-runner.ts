import type { ModelMessage } from '@ai-sdk/provider-utils'
import type { LanguageModel, ToolSet } from 'ai'

import { reportWarning } from '../lib/diagnostics'
import { describeModel } from '../lib/environment-context'
import { generateId } from '../lib/id'
import type { OnInterrupt } from '../lib/interrupts'
import { buildModelRuntimeSettings, createModelSelector, type ReasoningEffort } from '../lib/model'
import { ModelStreamRunner } from '../lib/streaming/model-stream-runner'
import { formatToolEvent } from '../lib/toolSummaries'
import { getCompactionThreshold, getModelContextLength } from '../lib/model-info'
import { maxAgentSteps } from '../config'
import { createStepCompactor, estimatePromptOverhead } from '../conversation/step-compaction'
import { createSummarizer } from '../conversation/summarizer'
import { unwrapToolCall } from '../tools/on-demand-tools'
import { ToolRestriction } from '../tools/tool-restriction'
import { type AgentToolAccess, getAgentToolAccess } from './agent-access'
import { buildAgentInstructions } from './agent-instructions'
import { PROJECT_DOC_SEPARATOR } from '../lib/projectDocs'
import type { AgentMailbox } from './agent-mailbox'
import type { AgentDefinition } from './agent-types'
import { formatHookContext, getUnfinishedWork } from '../hooks/command-hooks'
import type { HookManager } from '../hooks/plugin-hooks'
import type { UsageMeter, UsageSource } from '../lib/usage-types'
import type { UsageTracker } from '../session/usage-tracker'
import type { ToolExecutionContext } from '../tools/tool-types'

const AGENT_PROGRESS_INTERVAL_MS = 250
const AGENT_TEXT_PROGRESS_CHAR_DELTA = 500

/**
 * External dependencies injected into AgentRunner so it can operate
 * independently of the main conversation loop (used for background tasks).
 */
export interface AgentRunnerOptions {
  definition: AgentDefinition
  prompt: string
  apiKey: string
  modelId: string
  reasoningEffort?: ReasoningEffort | null
  providerSlug?: string | null
  baseSystemPrompt: string
  agentExecutionOptions?: ToolExecutionContext['agentExecutionOptions']
  createTools: (
    access: AgentToolAccess,
    agentExecutionOptions?: ToolExecutionContext['agentExecutionOptions'],
    sessionId?: string,
    signal?: AbortSignal,
    onInterrupt?: OnInterrupt,
  ) => Promise<ToolSet>
  extraTools?: ToolSet
  appendTranscript: (entry: unknown) => Promise<void>
  updateProgress: (summary: string) => Promise<void>
  signal?: AbortSignal
  /** Messages that arrive while the agent works. */
  mailbox?: AgentMailbox
  /** Context of an earlier run to continue from. */
  history?: readonly ModelMessage[]
  /** Receives the context whenever a round ends, however it ended. */
  saveMessages?: (messages: readonly ModelMessage[]) => Promise<void>
  /** Conversation/session this agent run belongs to (used to scope listings). */
  sessionId?: string
  /**
   * For an agent that stays available: resolves with what to do next, or null
   * when it should read its messages, or stop if there are none.
   */
  waitForWork?: (output: string) => Promise<string | null>
  /** Override for the model stream runner (used by tests). */
  streamRunner?: Pick<ModelStreamRunner, 'run'>
}

export interface AgentRunnerResult {
  output: string
  summary: string
}

interface AgentRound {
  model: LanguageModel
  systemPrompt: string
  tools: ToolSet
  overheadTokens: number
  maxSteps: number
  messages: readonly ModelMessage[]
}

/**
 * Runs a single background agent turn with its own tool context and transcript.
 * Streams reasoning and tool calls back to the caller via progress callbacks.
 */
export class AgentRunner {
  constructor(private readonly usage?: UsageTracker, private readonly hooks?: HookManager) {}

  async run(options: AgentRunnerOptions): Promise<AgentRunnerResult> {
    const { definition } = options
    const parentRestriction = options.agentExecutionOptions?.toolRestriction
    const maxSteps = Math.min(definition.maxTurns ?? Infinity, options.agentExecutionOptions?.maxSteps ?? maxAgentSteps)
    const tools = await options.createTools(
      getAgentToolAccess(definition, options.agentExecutionOptions?.toolIds),
      {
        apiKey: options.apiKey,
        modelId: options.modelId,
        reasoningEffort: options.reasoningEffort,
        providerSlug: options.providerSlug,
        baseSystemPrompt: options.baseSystemPrompt,
        delegationDepth: options.agentExecutionOptions?.delegationDepth ?? 1,
        maxDelegationDepth: options.agentExecutionOptions?.maxDelegationDepth,
        maxSteps: options.agentExecutionOptions?.maxSteps,
        agentTaskId: options.agentExecutionOptions?.agentTaskId,
        agentRole: definition.id,
        toolRestriction: definition.toolRules
          ? new ToolRestriction({
              source: `agent "${definition.id}"`,
              allowedTools: definition.toolRules,
              parent: parentRestriction,
            })
          : parentRestriction,
        workspaceRoot: options.agentExecutionOptions?.workspaceRoot,
      },
      options.sessionId,
      options.signal,
      options.mailbox?.onInterrupt,
    )
    const mergedTools = {
      ...tools,
      ...(options.extraTools ?? {}),
    }
    const selectModel = createModelSelector(options.apiKey, this.createMeter(options, 'agent'))
    const modelSettings = buildModelRuntimeSettings({
      reasoningEffort: options.reasoningEffort,
      providerSlug: options.providerSlug,
    })

    // Compose the ephemeral system prompt for this agent run.
    // A reviewer gets the project rules from the default branch in its prompt;
    // workspace project docs would let a change weaken its own review.
    const baseSystemPrompt = definition.id === 'reviewer'
      ? (options.baseSystemPrompt.split(PROJECT_DOC_SEPARATOR)[0] ?? '')
      : options.baseSystemPrompt
    const systemPrompt = [
      baseSystemPrompt,
      await buildAgentInstructions(definition),
      describeModel(options.modelId),
    ]
      .filter(Boolean)
      .join('\n\n')

    const overheadTokens = await estimatePromptOverhead(systemPrompt, mergedTools)

    if (!options.history) {
      await options.appendTranscript({
        type: 'system',
        content: systemPrompt,
        timestamp: new Date().toISOString(),
      })
    }

    const outputs: string[] = []
    let messages = options.history ?? []
    const about = {
      subject: definition.id,
      agent: { id: options.agentExecutionOptions?.agentTaskId, type: definition.id },
      sessionID: options.sessionId,
      cwd: options.agentExecutionOptions?.workspaceRoot,
      signal: options.signal,
    }
    const started = options.history ? undefined : await this.hooks?.announce('SubagentStart', about)
    let received = [[options.prompt, formatHookContext(started?.context ?? [])].filter(Boolean).join('\n\n')]
    let sentBack = 0
    try {
      // A message can arrive after the agent's last step. It gets another round
      // instead of being dropped.
      while (received.length > 0) {
        for (const content of received) await this.recordReceived(options, content)
        const round = await this.runRound(options, {
          model: selectModel(options.modelId, modelSettings),
          systemPrompt,
          tools: mergedTools,
          overheadTokens,
          maxSteps,
          messages: [...messages, ...received.map((content) => ({ role: 'user' as const, content }))],
        })
        outputs.push(round.output)
        if (round.aborted) break
        messages = round.messages
        received = options.mailbox?.take() ?? []
        if (received.length > 0) continue
        // While the mailbox is still open, so that nothing is lost during the hooks.
        const ending = await this.hooks?.announce('SubagentStop', {
          ...about, data: { stop_hook_active: sentBack > 0, last_assistant_message: round.output },
        })
        const unfinished = getUnfinishedWork(ending, sentBack)
        if (unfinished) {
          sentBack += 1
          received = [unfinished, ...(options.mailbox?.take() ?? [])]
        } else {
          received = options.mailbox?.take() ?? []
          if (received.length > 0) continue
          if (options.waitForWork) await options.updateProgress('Waiting for a task or a message')
          // Nothing may come between looking at the mailbox and starting to listen.
          received = options.mailbox?.take() ?? []
          if (received.length > 0) continue
          const work = await options.waitForWork?.(round.output)
          sentBack = 0
          received = work ? [work, ...(options.mailbox?.take() ?? [])] : options.mailbox?.takeOrClose() ?? []
        }
      }
    } finally {
      options.mailbox?.close()
    }

    const output = outputs.filter(Boolean).join('\n\n')
    return {
      output,
      summary: output.slice(0, 200) || `Completed ${options.definition.id} agent run`,
    }
  }

  private createMeter({ sessionId, agentExecutionOptions }: AgentRunnerOptions, source: UsageSource): UsageMeter | undefined {
    return sessionId ? this.usage?.createMeter({ conversationId: sessionId, source, taskId: agentExecutionOptions?.agentTaskId }) : undefined
  }

  private async recordReceived(options: AgentRunnerOptions, content: string): Promise<void> {
    await options.appendTranscript({ type: 'user', content, timestamp: new Date().toISOString() })
  }

  /** Stream until the model stops calling tools, reaches its limit, or is aborted. */
  private async runRound(
    options: AgentRunnerOptions,
    { model, systemPrompt, tools, overheadTokens, maxSteps, messages }: AgentRound,
  ): Promise<{ output: string; aborted: boolean; messages: readonly ModelMessage[] }> {
    let context = messages
    const saveContext = async (): Promise<void> => {
      try {
        await options.saveMessages?.(context)
      } catch (error) {
        reportWarning('Could not save an agent\'s context, so it cannot be resumed later:', error)
      }
    }

    const turnId = `agent-${options.definition.id}-${generateId()}`
    // Tool calls that streamed a 'tool-call' transcript entry but no matching
    // result/error yet. If the run aborts, these are marked cancelled below so
    // the transcript never keeps dangling 'started' entries.
    const inFlightToolCalls = new Map<string, { toolName: string; input: unknown }>()
    let assistantContent = ''
    let reasoningContent = ''
    let reasoningFlushedLength = 0
    let lastTextProgressAt = 0
    let lastTextProgressChars = 0
    let lastReasoningProgressAt = 0

    // Flush all reasoning accumulated since the previous flush at natural
    // boundaries (before each tool call and at the end of the run), so the
    // transcript captures the full reasoning rather than only the first delta.
    const flushReasoning = async () => {
      const pending = reasoningContent.slice(reasoningFlushedLength)
      if (!pending.trim()) {
        return
      }
      reasoningFlushedLength = reasoningContent.length
      await options.appendTranscript({
        type: 'reasoning',
        content: pending.trim(),
        timestamp: new Date().toISOString(),
      })
    }

    // Mark any dangling 'tool-call' entries cancelled so the transcript never
    // keeps 'started' entries after an abort or an unexpected stream error.
    const cancelInFlightToolCalls = async () => {
      if (inFlightToolCalls.size === 0) {
        return
      }
      for (const [toolCallId, call] of inFlightToolCalls) {
        await options.appendTranscript({
          type: 'tool-cancelled',
          toolCallId,
          toolName: call.toolName,
          input: call.input,
          timestamp: new Date().toISOString(),
        })
      }
      inFlightToolCalls.clear()
    }

    let result
    try {
      result = await (options.streamRunner ?? new ModelStreamRunner()).run({
        streamId: turnId,
        model,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
        tools,
        maxSteps,
        signal: options.signal,
        promptCacheKey: turnId,
        inbox: () => {
          const received = options.mailbox?.take() ?? []
          for (const content of received) void this.recordReceived(options, content).catch(() => undefined)
          return received
        },
        onInterrupt: options.mailbox?.onInterrupt,
        onContext: (next) => {
          context = next
        },
        compact: createStepCompactor({
          getMaxTokens: async () => getCompactionThreshold(await getModelContextLength(options.modelId, options.apiKey)),
          overheadTokens,
          summarize: createSummarizer({
            apiKey: options.apiKey,
            modelId: options.modelId,
            providerSlug: options.providerSlug,
            signal: options.signal,
            meter: this.createMeter(options, 'summary'),
          }),
          onCompact: () => options.updateProgress('Compacting context'),
        }),
        logMetadata: {
          agentId: options.definition.id,
          modelId: options.modelId,
          reasoningEffort: options.reasoningEffort ?? null,
          providerSlug: options.providerSlug ?? null,
          messageCount: messages.length,
          toolCount: Object.keys(tools).length,
        },
        handlers: {
          onRestart: flushReasoning,
          onTextDelta: async (chunk) => {
            assistantContent += chunk
            const now = Date.now()
            if (
              now - lastTextProgressAt >= AGENT_PROGRESS_INTERVAL_MS ||
              assistantContent.length - lastTextProgressChars >= AGENT_TEXT_PROGRESS_CHAR_DELTA
            ) {
              lastTextProgressAt = now
              lastTextProgressChars = assistantContent.length
              await options.updateProgress(`Agent writing response (${assistantContent.length} chars)`)
            }
          },
          onReasoningDelta: async (text) => {
            reasoningContent += text
            const preview = reasoningContent.trim().slice(0, 120)
            const now = Date.now()
            if (now - lastReasoningProgressAt >= AGENT_PROGRESS_INTERVAL_MS) {
              lastReasoningProgressAt = now
              await options.updateProgress(`Agent reasoning: ${preview}`)
            }
          },
          onToolCall: async (call) => {
            const part = unwrapToolCall(call)
            const summary = formatToolEvent({
              toolName: part.toolName ?? 'unknown',
              status: 'started',
              args: part.input ?? {},
              toolCallId: part.toolCallId,
          })
          await flushReasoning()
          if (part.toolCallId) {
            inFlightToolCalls.set(part.toolCallId, {
              toolName: part.toolName ?? 'unknown',
              input: part.input ?? {},
            })
          }
          await options.appendTranscript({
            type: 'tool-call',
            toolCallId: part.toolCallId,
            toolName: part.toolName ?? 'unknown',
            input: part.input ?? {},
            timestamp: new Date().toISOString(),
          })
          await options.updateProgress(summary)
        },
        onToolResult: async (call) => {
          if (call.preliminary) {
            return
          }
          const part = unwrapToolCall(call)
          const summary = formatToolEvent({
            toolName: part.toolName ?? 'unknown',
            status: 'completed',
            args: part.input ?? {},
            toolCallId: part.toolCallId,
            result: part.output,
          })
          if (part.toolCallId) {
            inFlightToolCalls.delete(part.toolCallId)
          }
          await flushReasoning()
          await options.appendTranscript({
            type: 'tool-result',
            toolCallId: part.toolCallId,
            toolName: part.toolName ?? 'unknown',
            input: part.input ?? {},
            output: part.output,
            timestamp: new Date().toISOString(),
          })
          await options.updateProgress(summary)
        },
        onToolError: async (call, errorMessage) => {
          const part = unwrapToolCall(call)
          if (part.toolCallId) {
            inFlightToolCalls.delete(part.toolCallId)
          }
          await flushReasoning()
          await options.appendTranscript({
            type: 'tool-error',
            toolCallId: part.toolCallId,
            toolName: part.toolName ?? 'unknown',
            input: part.input ?? {},
            error: errorMessage,
            timestamp: new Date().toISOString(),
          })
          await options.updateProgress(`Tool failed: ${part.toolName ?? 'unknown'}`)
        },
      },
      })
    } catch (error) {
      // The stream threw (e.g. network/API error): clean up the same way as
      // the abort path so the transcript has no dangling 'started' entries.
      await cancelInFlightToolCalls()
      await saveContext()
      try {
        await flushReasoning()
      } catch {
        // Never mask the original error with a cleanup failure.
      }
      throw error
    }

    // The transcript is append-only JSONL, so in-flight 'tool-call' entries
    // cannot be rewritten in place; append an explicit cancellation entry per
    // dangling call instead so readers see them as cancelled, not running.
    if (result.aborted) {
      await cancelInFlightToolCalls()
    }

    // Still calling tools on its last step: it was cut off rather than done.
    const cutOff = !result.aborted && result.finishReason === 'tool-calls' && result.stepCount >= maxSteps
    const finalText = [
      result.text || assistantContent.trim(),
      cutOff && `[Agent stopped at its limit of ${maxSteps} turns. Its work may be unfinished.]`,
    ].filter(Boolean).join('\n\n')
    // Reasoning already has its own transcript entries. Keep the delegation result concise.
    await flushReasoning()
    await options.appendTranscript({
      type: 'assistant',
      content: finalText,
      timestamp: new Date().toISOString(),
    })

    await saveContext()

    return { output: finalText, aborted: result.aborted, messages: context }
  }
}
