import { stepCountIs, streamText, type LanguageModel, type LogWarningsFunction, type ToolCallRepairFunction, type ToolSet, type Warning } from 'ai'
import type { ModelMessage } from '@ai-sdk/provider-utils'

import type { OnInterrupt } from '../interrupts'
import { consumeModelStream, type ModelStreamHandlers } from './stream-model-turn'

type NonSystemModelMessage = Exclude<ModelMessage, { role: 'system' }>
type WarningLoggerOptions = Parameters<LogWarningsFunction>[0]

/** A message ready for the model. */
export interface SteeringText {
  text: string
  /** Said to the model along with it, but not by the user. */
  context?: string
}

export interface ModelStreamSteering {
  /**
   * Text the user typed while this turn was already running, oldest first.
   * Called once per step boundary; whatever it returns is consumed.
   */
  pull: () => string[]
  /** Turns what was typed into what is sent, for example by attaching mentioned files. */
  prepare?: (text: string) => Promise<SteeringText>
  /**
   * Notified with the texts that were actually injected, in order, before they
   * reach the model. Used to record them in the transcript.
   */
  onSteered?: (texts: readonly string[]) => void | Promise<void>
}

/** Shortens the message list when the context is nearly full. */
export type ModelStreamCompactor = (
  messages: readonly NonSystemModelMessage[],
  step: {
    stepNumber: number
    /** Size of the previous request and its reply as counted by the provider. */
    reportedTokens?: number
  },
) => Promise<readonly NonSystemModelMessage[]>

export interface ModelStreamRunOptions {
  streamId: string
  model: LanguageModel
  messages: ModelMessage[]
  tools: ToolSet
  /** Fixes calls that do not match any tool. */
  repairToolCall?: ToolCallRepairFunction<ToolSet>
  maxSteps: number
  signal?: AbortSignal
  logMetadata?: Record<string, unknown>
  handlers?: ModelStreamHandlers
  /**
   * Stable identifier for the conversation, used to improve prompt cache
   * routing (OpenAI `prompt_cache_key`, including the ChatGPT connector).
   */
  promptCacheKey?: string
  /**
   * Mid-turn user input. Without this the whole multi-step loop runs against
   * the message array captured when the turn started, so anything typed during
   * it can only be answered by a later turn.
   */
  steering?: ModelStreamSteering
  /**
   * Runs before every step. A long tool loop can outgrow the context window
   * within a single turn, where compaction between turns never gets a chance.
   */
  compact?: ModelStreamCompactor
  /**
   * Text from somewhere other than the user, such as another agent. Called once
   * per step boundary; it is added as it is, so it must say where it is from.
   */
  inbox?: () => readonly string[]
  /**
   * Announces a message that `steering` or `inbox` will hand over. While the
   * model has only been thinking, the step is dropped and started again with
   * the message. Text and tool calls are never thrown away.
   */
  onInterrupt?: OnInterrupt
  /**
   * Receives the messages that make up the context: before every step, and
   * once more with the reply when the stream ends normally. Each list is one
   * the conversation could be continued from.
   */
  onContext?: (messages: readonly NonSystemModelMessage[]) => void
}

export interface ModelStreamRunResult {
  text: string
  streamedText: string
  reasoning: string
  /** True when the user aborted the stream before it finished. */
  aborted: boolean
  /** Finish reason reported by the model (e.g. 'stop', 'length', 'tool-calls'). */
  finishReason?: string
  /** Number of completed model steps. */
  stepCount: number
}

export function splitInstructionsFromMessages(messages: readonly ModelMessage[]): {
  instructions?: string
  messages: NonSystemModelMessage[]
} {
  const instructions: string[] = []
  const nonSystemMessages: NonSystemModelMessage[] = []

  for (const message of messages) {
    if (message.role === 'system') {
      if (message.content.trim()) {
        instructions.push(message.content)
      }
      continue
    }

    nonSystemMessages.push(message)
  }

  return {
    instructions: instructions.length > 0 ? instructions.join('\n\n') : undefined,
    messages: nonSystemMessages,
  }
}

const CACHE_BREAKPOINT_COUNT = 2
const ANTHROPIC_CACHE_CONTROL = { anthropic: { cacheControl: { type: 'ephemeral' } } } as const

/**
 * Remove any cache breakpoints previously added by `withCacheBreakpoints`, so
 * that re-annotating between steps never accumulates breakpoints (Anthropic
 * allows at most 4 per request; system/tools may already consume some).
 */
export function stripCacheBreakpoints(messages: readonly NonSystemModelMessage[]): NonSystemModelMessage[] {
  return messages.map((message) => {
    const providerOptions = message.providerOptions
    if (!providerOptions || !('anthropic' in providerOptions)) {
      return message
    }
    const { anthropic, ...rest } = providerOptions
    const anthropicOptions = { ...(anthropic as Record<string, unknown>) }
    delete anthropicOptions.cacheControl
    const nextProviderOptions = {
      ...rest,
      ...(Object.keys(anthropicOptions).length > 0 ? { anthropic: anthropicOptions } : {}),
    }
    if (Object.keys(nextProviderOptions).length === 0) {
      const { providerOptions: _removed, ...bare } = message
      return bare as NonSystemModelMessage
    }
    return { ...message, providerOptions: nextProviderOptions } as NonSystemModelMessage
  })
}

/**
 * Mark the trailing messages as prompt-cache breakpoints. Anthropic (and
 * OpenRouter-routed Anthropic models) only cache prompt prefixes that end at
 * an explicit `cache_control` breakpoint; a breakpoint on the last message
 * caches everything before it (tools + system + history). Other providers
 * ignore the `anthropic` provider-options namespace.
 */
export function withCacheBreakpoints(messages: NonSystemModelMessage[]): NonSystemModelMessage[] {
  if (messages.length === 0) {
    return messages
  }

  const firstBreakpointIndex = Math.max(0, messages.length - CACHE_BREAKPOINT_COUNT)
  return messages.map((message, index) => {
    if (index < firstBreakpointIndex) {
      return message
    }
    return {
      ...message,
      providerOptions: { ...message.providerOptions, ...ANTHROPIC_CACHE_CONTROL },
    } as NonSystemModelMessage
  })
}

/**
 * Slide the cache breakpoints to the current trailing messages. Used by
 * `prepareStep` so intra-turn tool traffic appended after the initial
 * annotation still lands inside the cached prefix on subsequent steps.
 */
export function reannotateCacheBreakpoints(messages: readonly NonSystemModelMessage[]): NonSystemModelMessage[] {
  return withCacheBreakpoints(stripCacheBreakpoints(messages))
}

/**
 * Marker prefixed to injected text. Steering arrives in the middle of work the
 * model already committed to, so it has to be told this is a course
 * correction to apply now rather than a fresh request queued behind the
 * current one.
 */
export const STEERING_MESSAGE_PREFIX =
  '[Steering — the user sent this while you were working. Take it into account now; do not finish the previous plan first if this changes it.]'

export function formatSteeringMessage(text: string): string {
  return `${STEERING_MESSAGE_PREFIX}\n\n${text}`
}

/**
 * True when a user message may be appended after `messages`.
 *
 * An assistant message whose tool calls have no results yet must be followed
 * by those results; slipping a user turn in between produces a request the
 * provider rejects. In the normal step loop `prepareStep` runs after the
 * previous step's tool results were appended, so this only rules out the
 * edge cases (a step that ended on tool calls the loop has not resolved).
 */
export function acceptsSteeringInjection(messages: readonly ModelMessage[]): boolean {
  const last = messages[messages.length - 1]
  if (!last) {
    return false
  }
  if (last.role !== 'assistant' || typeof last.content === 'string') {
    return true
  }
  return !last.content.some((part) => part.type === 'tool-call')
}

export function appendSteeringMessages(
  messages: readonly NonSystemModelMessage[],
  texts: readonly string[],
): NonSystemModelMessage[] {
  if (texts.length === 0) {
    return [...messages]
  }
  return [
    ...messages,
    ...texts.map((text) => ({ role: 'user' as const, content: formatSteeringMessage(text) })),
  ]
}

/**
 * Drain pending steering into the step's message array. Nothing is pulled when
 * the array cannot accept a user message — pulling and then discarding would
 * lose input the user typed.
 */
export async function applySteering(
  messages: readonly NonSystemModelMessage[],
  steering: ModelStreamSteering | undefined,
): Promise<NonSystemModelMessage[]> {
  if (!steering || !acceptsSteeringInjection(messages)) {
    return [...messages]
  }

  const pulled = steering.pull()
  if (pulled.length === 0) {
    return [...messages]
  }
  // The input has been taken off the queue: if preparing fails, send it as typed.
  const inputs = await Promise.all(pulled.map(async (text): Promise<SteeringText> =>
    await steering.prepare?.(text).catch(() => undefined) ?? { text }))
  const texts = inputs.map(({ text }) => text)

  try {
    await steering.onSteered?.(texts)
  } catch {
    // Recording the steer in the transcript is best-effort; the model must
    // still see input that has already been taken off the queue.
  }

  return appendSteeringMessages(messages, inputs.map(({ text, context }) => (context ? `${context}\n\n${text}` : text)))
}

export function filterKnownAiSdkWarnings(warnings: readonly Warning[]): Warning[] {
  return warnings.filter((warning) => {
    if (warning.type !== 'other') {
      return true
    }
    return !warning.message.includes('System messages in the prompt or messages fields can be a security risk')
  })
}

function formatAiSdkWarning(warning: Warning, options: WarningLoggerOptions): string {
  const scope = options.provider && options.model ? ` (${options.provider} / ${options.model})` : ''
  const prefix = `AI SDK Warning${scope}:`

  switch (warning.type) {
    case 'unsupported':
      return `${prefix} The feature "${warning.feature}" is not supported.${warning.details ? ` ${warning.details}` : ''}`
    case 'compatibility':
      return `${prefix} The feature "${warning.feature}" is used in a compatibility mode.${warning.details ? ` ${warning.details}` : ''}`
    case 'deprecated':
      return `${prefix} Deprecated: "${warning.setting}". ${warning.message}`
    case 'other':
      return `${prefix} ${warning.message}`
  }
}

function logAiSdkWarnings(warnings: Warning[], options: WarningLoggerOptions): void {
  for (const warning of warnings) {
    const message = formatAiSdkWarning(warning, options)
    process.emitWarning(message, {
      type: warning.type === 'deprecated' ? 'DeprecationWarning' : 'Warning',
    })
  }
}

// Overlapping streams finish out of order. Share one wrapper until the last exits.
let activeStreams = 0
let restoreWarningLogger: (() => void) | undefined

async function withFilteredAiSdkWarnings<T>(run: () => Promise<T>): Promise<T> {
  const previousLogger = globalThis.AI_SDK_LOG_WARNINGS
  if (previousLogger === false) {
    return run()
  }

  const filter: LogWarningsFunction = (options) => {
    const warnings = filterKnownAiSdkWarnings(options.warnings)
    if (warnings.length === 0) {
      return
    }
    if (typeof previousLogger === 'function') {
      previousLogger({ ...options, warnings })
      return
    }
    logAiSdkWarnings(warnings, options)
  }

  if (activeStreams++ === 0) {
    globalThis.AI_SDK_LOG_WARNINGS = filter
    restoreWarningLogger = () => {
      if (globalThis.AI_SDK_LOG_WARNINGS === filter) globalThis.AI_SDK_LOG_WARNINGS = previousLogger
    }
  }
  try {
    return await run()
  } finally {
    if (--activeStreams === 0) {
      restoreWarningLogger?.()
      restoreWarningLogger = undefined
    }
  }
}

export class ModelStreamRunner {
  async run(options: ModelStreamRunOptions): Promise<ModelStreamRunResult> {
    let streamedText = ''
    let reasoning = ''
    const prompt = splitInstructionsFromMessages(options.messages)
    let context: readonly NonSystemModelMessage[] = prompt.messages
    let completedSteps = 0

    /** One stream, or null when it was dropped to start again from `context`. */
    const stream = async (): Promise<ModelStreamRunResult | null> => {
      const restart = new AbortController()
      let stopListening: (() => void) | undefined
      /** From here on the step has produced something worth keeping. */
      const commitStep = () => {
        stopListening?.()
        stopListening = undefined
      }
      const result = await streamText({
        model: options.model,
        instructions: prompt.instructions,
        // Cache breakpoints are added exclusively by `prepareStep`, which runs
        // before every step (including the first); annotating here as well
        // would be dead work.
        messages: [...context],
        tools: options.tools,
        repairToolCall: options.repairToolCall,
        stopWhen: stepCountIs(options.maxSteps - completedSteps),
        abortSignal: options.signal ? AbortSignal.any([options.signal, restart.signal]) : restart.signal,
        // Runs before every step, and the messages returned here carry forward
        // into later steps. Three jobs:
        //
        // 1. Inject anything the user typed since the last step, so mid-turn
        //    input reaches the model without waiting for the turn to end.
        // 2. Compact the messages when they are about to outgrow the context.
        // 3. (Re-)annotate the trailing messages as cache breakpoints: the
        //    loop appends tool traffic after the previous step's breakpoints,
        //    and a frozen breakpoint would re-send all intra-turn messages
        //    uncached on each step. The strip inside
        //    `reannotateCacheBreakpoints` stays required because the returned
        //    messages become the next step's input.
        prepareStep: async ({ messages, steps, stepNumber }) => {
          const steered = await applySteering(messages as NonSystemModelMessage[], options.steering)
          const received = acceptsSteeringInjection(steered) ? options.inbox?.() ?? [] : []
          const current = [...steered, ...received.map((content) => ({ role: 'user' as const, content }))]
          const usage = steps.at(-1)?.usage
          const compacted = await options.compact?.(current, {
            stepNumber,
            reportedTokens: usage?.inputTokens === undefined ? undefined : usage.inputTokens + (usage.outputTokens ?? 0),
          }) ?? current
          context = stripCacheBreakpoints(compacted)
          options.onContext?.(context)
          commitStep()
          // Also hears a message that came in while the context was compacted.
          stopListening = options.onInterrupt?.(() => restart.abort())
          return { messages: reannotateCacheBreakpoints(compacted) }
        },
        providerOptions: options.promptCacheKey
          ? { openai: { promptCacheKey: options.promptCacheKey } }
          : undefined,
      })

      const consumeResult = await consumeModelStream({
        stream: watchForOutput(result.fullStream as AsyncIterable<unknown>, commitStep),
        handlers: {
          onStepFinish: options.handlers?.onStepFinish,
          onReasoningDelta: async (text, part) => {
            reasoning += text
            await options.handlers?.onReasoningDelta?.(text, part)
          },
          onTextDelta: async (chunk, part) => {
            streamedText += chunk
            await options.handlers?.onTextDelta?.(chunk, part)
          },
          onToolCall: async (part) => {
            await options.handlers?.onToolCall?.(part)
          },
          onToolResult: async (part) => {
            await options.handlers?.onToolResult?.(part)
          },
          onToolError: async (part, errorMessage) => {
            await options.handlers?.onToolError?.(part, errorMessage)
          },
        },
      }).catch((error: unknown) => {
        if (restart.signal.aborted) return null
        throw error
      }).finally(commitStep)
      if (restart.signal.aborted && !options.signal?.aborted) {
        completedSteps += consumeResult?.stepCount ?? 0
        return null
      }
      if (!consumeResult) return { text: streamedText.trim(), streamedText, reasoning, aborted: true, stepCount: completedSteps }

      // After a user abort the SDK's result promises may reject or never
      // settle; fall back to the streamed text instead of awaiting them.
      const text = consumeResult.aborted ? streamedText.trim() : ((await result.text) || streamedText).trim()
      if (!consumeResult.aborted && options.onContext) {
        options.onContext([...context, ...((await result.steps).at(-1)?.response.messages ?? [])])
      }

      return {
        text,
        streamedText,
        reasoning,
        aborted: consumeResult.aborted,
        finishReason: consumeResult.finishReason,
        stepCount: completedSteps + consumeResult.stepCount,
      }
    }

    return await withFilteredAiSdkWarnings(async () => {
      for (;;) {
        const result = await stream()
        if (result) return result
        await options.handlers?.onRestart?.()
      }
    })
  }
}

/** Calls `onOutput` as soon as the stream carries text or the start of a tool call. */
async function* watchForOutput(stream: AsyncIterable<unknown>, onOutput: () => void): AsyncGenerator<unknown> {
  for await (const part of stream) {
    const { type } = part as { type?: string }
    if (type === 'text-delta' || type === 'tool-input-start' || type === 'tool-call') onOutput()
    yield part
  }
}
