import { type ToolSet } from 'ai'

import { reportWarning } from '../lib/diagnostics'
import { generateId } from '../lib/id'
import { toCoreMessages } from '../lib/messages'
import { buildModelRuntimeSettings, createModelSelector, type ReasoningEffort } from '../lib/model'
import { ModelStreamRunner } from '../lib/streaming/model-stream-runner'
import { formatToolEvent } from '../lib/toolSummaries'
import { getCompactionThreshold, getModelContextLength } from '../lib/model-info'
import { maxAgentSteps } from '../config'
import { createStepCompactor, estimatePromptOverhead } from '../conversation/step-compaction'
import { createSummarizer } from '../conversation/summarizer'
import { loadSkillInstructions } from '../lib/skills'
import { ToolRestriction } from '../tools/tool-restriction'
import type { AgentDefinition } from './agent-types'
import type { ConversationMessage } from '../conversation/conversation-types'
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
    allowedToolIds?: readonly string[],
    agentExecutionOptions?: ToolExecutionContext['agentExecutionOptions'],
    sessionId?: string,
    signal?: AbortSignal,
  ) => Promise<ToolSet>
  extraTools?: ToolSet
  appendTranscript: (entry: unknown) => Promise<void>
  updateProgress: (summary: string) => Promise<void>
  signal?: AbortSignal
  /** Conversation/session this agent run belongs to (used to scope listings). */
  sessionId?: string
  /** Override for the model stream runner (used by tests). */
  streamRunner?: Pick<ModelStreamRunner, 'run'>
}

export interface AgentRunnerResult {
  output: string
  summary: string
}

/** The definition's instructions, its skills, and how long it may run. */
async function buildAgentInstructions(definition: AgentDefinition): Promise<string> {
  const skills = await loadSkillInstructions(definition.skills ?? [])
  if (skills.missing.length > 0) {
    reportWarning(`Agent "${definition.id}" lists skills that are not installed: ${skills.missing.join(', ')}`)
  }
  return [
    definition.systemPromptAddendum,
    skills.content,
    definition.maxTurns
      && `You are stopped after ${definition.maxTurns} model turns. A turn can hold several tool calls. Write your final answer before then.`,
  ].filter(Boolean).join('\n\n')
}

/**
 * Runs a single background agent turn with its own tool context and transcript.
 * Streams reasoning and tool calls back to the caller via progress callbacks.
 */
export class AgentRunner {
  async run(options: AgentRunnerOptions): Promise<AgentRunnerResult> {
    const { definition } = options
    const parentTools = options.agentExecutionOptions?.toolIds
    const parentRestriction = options.agentExecutionOptions?.toolRestriction
    const maxSteps = Math.min(definition.maxTurns ?? Infinity, options.agentExecutionOptions?.maxSteps ?? maxAgentSteps)
    const tools = await options.createTools(
      options.definition.allowedToolIds?.filter(id => !parentTools || parentTools.includes(id)),
      {
        apiKey: options.apiKey,
        modelId: options.modelId,
        reasoningEffort: options.reasoningEffort,
        providerSlug: options.providerSlug,
        baseSystemPrompt: options.baseSystemPrompt,
        delegationDepth: options.agentExecutionOptions?.delegationDepth ?? 1,
        maxDelegationDepth: options.agentExecutionOptions?.maxDelegationDepth,
        maxSteps: options.agentExecutionOptions?.maxSteps,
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
    )
    const mergedTools = {
      ...tools,
      ...(options.extraTools ?? {}),
    }
    const selectModel = createModelSelector(options.apiKey)
    const modelSettings = buildModelRuntimeSettings({
      reasoningEffort: options.reasoningEffort,
      providerSlug: options.providerSlug,
    })

    // Compose the ephemeral system prompt for this agent run.
    const systemPrompt = [
      options.baseSystemPrompt,
      await buildAgentInstructions(definition),
    ]
      .filter(Boolean)
      .join('\n\n')

    const overheadTokens = await estimatePromptOverhead(systemPrompt, mergedTools)

    const history: ConversationMessage[] = [
      {
        id: `${options.definition.id}-system`,
        role: 'system',
        content: systemPrompt,
        timestamp: new Date().toISOString(),
        hidden: true,
      },
      {
        id: `${options.definition.id}-user`,
        role: 'user',
        content: options.prompt,
        timestamp: new Date().toISOString(),
      },
    ]

    await options.appendTranscript({
      type: 'system',
      content: systemPrompt,
      timestamp: new Date().toISOString(),
    })
    await options.appendTranscript({
      type: 'user',
      content: options.prompt,
      timestamp: new Date().toISOString(),
    })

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
        model: selectModel(options.modelId, modelSettings),
        messages: toCoreMessages(
          history.map((message) => ({
            ...message,
            timestamp: new Date(message.timestamp),
          })),
        ),
        tools: mergedTools,
        maxSteps,
        signal: options.signal,
        promptCacheKey: turnId,
        compact: createStepCompactor({
          getMaxTokens: async () => getCompactionThreshold(await getModelContextLength(options.modelId, options.apiKey)),
          overheadTokens,
          summarize: createSummarizer({
            apiKey: options.apiKey,
            modelId: options.modelId,
            providerSlug: options.providerSlug,
            signal: options.signal,
          }),
          onCompact: () => options.updateProgress('Compacting context'),
        }),
        logMetadata: {
          agentId: options.definition.id,
          modelId: options.modelId,
          reasoningEffort: options.reasoningEffort ?? null,
          providerSlug: options.providerSlug ?? null,
          messageCount: history.length,
          toolCount: Object.keys(mergedTools).length,
        },
        handlers: {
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
          onToolCall: async (part) => {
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
        onToolResult: async (part) => {
          if (part.preliminary) {
            return
          }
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
        onToolError: async (part, errorMessage) => {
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

    return {
      output: finalText,
      summary: finalText.slice(0, 200) || `Completed ${options.definition.id} agent run`,
    }
  }
}
