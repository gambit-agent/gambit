import type { ModelMessage } from '@ai-sdk/provider-utils'
import { asSchema, type ToolSet } from 'ai'

import { reportWarning } from '../lib/diagnostics'
import type { ModelStreamCompactor } from '../lib/streaming/model-stream-runner'
import {
  compact,
  type CompactedToolCall,
  type CompactionAdapter,
  ESTIMATED_IMAGE_TOKENS,
  estimateTokens,
  extractSummaryBody,
  isCompactionSummaryText,
  renderEntry,
  type Summarizer,
  truncateMiddle,
} from './compaction'

/** Compaction inside a running turn, where the context is a list of model messages. */

type StepMessage = Exclude<ModelMessage, { role: 'system' }>

const BINARY_PART_TYPES = new Set(['image', 'file', 'image-data', 'file-data', 'media'])

/** Serialized size without base64 payloads, which are not billed by length. */
function measure(value: unknown): { chars: number; images: number } {
  let images = 0
  const text = JSON.stringify(value, (_key, entry: unknown) => {
    if (entry instanceof Uint8Array) return undefined
    if (typeof entry === 'object' && entry !== null && BINARY_PART_TYPES.has(String((entry as { type?: unknown }).type))) {
      images += 1
      return undefined
    }
    return entry
  })
  return { chars: text?.length ?? 0, images }
}

const estimates = new WeakMap<StepMessage, number>()

function getText(message: StepMessage): string {
  if (typeof message.content === 'string') return message.content
  return message.content.flatMap((part) => {
    if (part.type === 'text') return [part.text]
    return part.type === 'file' ? ['[attached file]'] : []
  }).join('\n')
}

function outputText(output: unknown): string {
  const value = (output as { value?: unknown } | null | undefined)?.value
  return typeof value === 'string' ? value : JSON.stringify(value ?? output) ?? ''
}

/** A skill the user started arrives as a user message, but is not their request. */
function isSkillText(text: string): boolean {
  return text.trimStart().startsWith('<skill_content ')
}

function getToolCalls(message: StepMessage): CompactedToolCall[] {
  if (message.role === 'user') {
    const text = getText(message)
    return isSkillText(text) ? [{ name: 'activateSkill', input: undefined, output: text }] : []
  }
  if (typeof message.content === 'string') return []
  return message.content.flatMap((part): CompactedToolCall[] => {
    if (part.type === 'tool-call') return [{ name: part.toolName, input: part.input }]
    if (part.type === 'tool-result') return [{ name: part.toolName, input: undefined, output: outputText(part.output) }]
    return []
  })
}

const stepMessageAdapter: CompactionAdapter<StepMessage> = {
  tokens(message) {
    const cached = estimates.get(message)
    if (cached !== undefined) return cached
    const { chars, images } = measure(message.content)
    const tokens = Math.ceil(chars / 4) + images * ESTIMATED_IMAGE_TOKENS
    estimates.set(message, tokens)
    return tokens
  },
  isToolResult: (message) => message.role === 'tool',
  userText(message) {
    if (message.role !== 'user') return null
    const text = getText(message)
    return isCompactionSummaryText(text) || isSkillText(text) ? null : text
  },
  toolCalls: getToolCalls,
  render: (message, maxToolChars) => renderEntry(
    message.role === 'user' ? 'User' : 'Assistant',
    message.role === 'tool' || isSkillText(getText(message)) ? '' : getText(message),
    getToolCalls(message),
    maxToolChars,
  ),
  shrink(message, maxTokens) {
    if (message.role === 'tool') {
      const results = message.content.filter((part) => part.type === 'tool-result').length
      const maxChars = Math.floor((maxTokens * 4) / Math.max(1, results))
      return {
        ...message,
        content: message.content.map((part) => {
          if (part.type !== 'tool-result') return part
          const text = outputText(part.output)
          return text.length > maxChars
            ? { ...part, output: { type: 'text' as const, value: truncateMiddle(text, maxChars) } }
            : part
        }),
      }
    }
    // Assistant messages keep their tool calls and signed reasoning intact;
    // providers reject altered ones.
    if (message.role !== 'user') return message
    return {
      ...message,
      content: typeof message.content === 'string'
        ? truncateMiddle(message.content, maxTokens * 4)
        : message.content.map((part) => part.type === 'text' ? { ...part, text: truncateMiddle(part.text, maxTokens * 4) } : part),
    }
  },
  priorSummary(message) {
    if (message.role !== 'user') return null
    const text = getText(message)
    return isCompactionSummaryText(text) ? extractSummaryBody(text) : null
  },
  createSummary: (content) => ({ role: 'user', content }),
}

const toolEstimates = new WeakMap<object, number>()

/** Tokens each tool definition adds to every request, by tool. */
export async function measureTools(tools: ToolSet): Promise<Map<string, number>> {
  return new Map(await Promise.all(Object.entries(tools).map(async ([name, definition]): Promise<[string, number]> => {
    const cached = toolEstimates.get(definition)
    if (cached !== undefined) return [name, cached]
    let schema = ''
    try {
      schema = JSON.stringify(await asSchema(definition.inputSchema).jsonSchema)
    } catch {
      // A schema that cannot be serialized is rejected later, with a better error.
    }
    const description = typeof definition.description === 'string' ? definition.description : ''
    const tokens = estimateTokens(`${name}${description}${schema}`)
    toolEstimates.set(definition, tokens)
    return [name, tokens]
  })))
}

/** Tokens the system prompt and tool definitions add to every request. */
export async function estimatePromptOverhead(systemPrompt: string, tools: ToolSet): Promise<number> {
  return estimateTokens(systemPrompt) + [...(await measureTools(tools)).values()].reduce((sum, size) => sum + size, 0)
}

/** Compacting again this soon means the context refills as fast as it is emptied. */
const RAPID_STEP_GAP = 3
const MAX_RAPID_COMPACTIONS = 3

export interface StepCompactorOptions {
  /** Context size at which to compact. Resolved on first use. */
  getMaxTokens: () => Promise<number>
  overheadTokens: number
  summarize?: Summarizer
  describeState?: () => Promise<string>
  onCompact?: () => void | Promise<void>
}

export function createStepCompactor(options: StepCompactorOptions): ModelStreamCompactor {
  let maxTokens: Promise<number> | undefined
  let lastCompactedStep: number | null = null
  let rapidCompactions = 0
  let disabled = false

  return async (messages, { stepNumber, reportedTokens }) => {
    if (disabled) return messages
    maxTokens ??= options.getMaxTokens()
    const limit = await maxTokens
    const estimated = options.overheadTokens + messages.reduce((sum, message) => sum + stepMessageAdapter.tokens(message), 0)
    // The provider's count is exact, but only describes the previous request;
    // right after a compaction it still counts what was removed.
    const reported = lastCompactedStep === stepNumber - 1 ? 0 : reportedTokens ?? 0
    if (Math.max(estimated, reported) < limit) return messages

    if (lastCompactedStep !== null && stepNumber - lastCompactedStep <= RAPID_STEP_GAP) {
      rapidCompactions += 1
      if (rapidCompactions >= MAX_RAPID_COMPACTIONS) {
        disabled = true
        reportWarning('The context keeps filling up right after being compacted, so automatic compaction stopped for this turn. Work in smaller steps, or use a model with a larger context window.')
        return messages
      }
    } else {
      rapidCompactions = 0
    }

    await options.onCompact?.()
    const outcome = await compact(messages, stepMessageAdapter, {
      // Where the provider counts more than the estimate, allow less.
      limitTokens: Math.max(limit * 0.25, limit - options.overheadTokens) * Math.min(1, estimated / Math.max(1, reported)),
      summarize: options.summarize,
      describeState: options.describeState,
      onSummaryError: (error) => reportWarning('Could not summarize the conversation with the model; used a shorter automatic summary:', error),
    })
    if (!outcome) return messages
    lastCompactedStep = stepNumber
    return outcome.messages
  }
}
