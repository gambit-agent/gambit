import { generateText, type LanguageModel } from 'ai'

import { buildModelRuntimeSettings, createModelSelector } from '../lib/model'
import type { UsageMeter } from '../lib/usage-types'
import type { ConversationMessage } from './conversation-types'
import { findOfferedMessage } from './next-steps'

/** Hard cap so a stray long completion cannot take over the composer. */
export const MAX_NEXT_PROMPT_CHARS = 160
const CONTEXT_MESSAGE_COUNT = 6
const MAX_USER_CHARS = 600
const MAX_ASSISTANT_CHARS = 1500

const NEXT_PROMPT_SYSTEM_PROMPT = [
  'You predict what the user will type next in a coding-agent chat.',
  'Given the conversation so far, suggest the single most likely, useful next',
  'prompt the user might send after the assistant\'s latest reply.',
  'Write it in the user\'s voice as a direct instruction.',
  'Keep it under 120 characters, one line, no quotes, no numbering, no explanation.',
  'If no sensible follow-up exists, reply with exactly NONE.',
].join(' ')

const FINAL_INSTRUCTION =
  'What is the single most likely next prompt the user will send? Reply with only that prompt.'

export interface NextPromptContextEntry {
  role: 'user' | 'assistant'
  content: string
}

export interface GenerateNextPromptSuggestionOptions {
  messages: ConversationMessage[]
  apiKey: string
  modelId: string
  providerSlug?: string | null
  signal?: AbortSignal
  /** Counts what the suggestion costs. */
  meter?: UsageMeter
  /** Agents, teams or commands of the conversation are still running in the background. */
  hasRunningBackgroundWork?: boolean
  /** Test seam: replaces the network model call. */
  generate?: NextPromptGenerator
}

export interface NextPromptGenerationRequest {
  model: LanguageModel
  system: string
  prompt: string
  maxOutputTokens: number
  temperature: number
  abortSignal?: AbortSignal
  maxRetries: number
}

export type NextPromptGenerator = (request: NextPromptGenerationRequest) => Promise<{ text: string }>

function normalizeForContext(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Keep the tail for assistant replies (conclusions/next steps live there) and the head for user prompts. */
function truncateForContext(text: string, maxChars: number, keep: 'head' | 'tail'): string {
  if (text.length <= maxChars) {
    return text
  }
  if (keep === 'tail') {
    return `...${text.slice(text.length - (maxChars - 3)).trimStart()}`
  }
  return `${text.slice(0, maxChars - 3).trimEnd()}...`
}

/**
 * Collects the recent visible exchange for the suggestion prompt. Returns null
 * when the latest visible turn is not a non-empty assistant reply, so aborted,
 * error, and mid-tool states never produce a suggestion.
 */
export function collectNextPromptContext(
  messages: ConversationMessage[],
): NextPromptContextEntry[] | null {
  const visible = messages.filter(
    (message) => !message.hidden && (message.role === 'user' || message.role === 'assistant'),
  )
  const last = visible[visible.length - 1]
  if (!last || last.role !== 'assistant' || !last.content.trim()) {
    return null
  }

  return visible.slice(-CONTEXT_MESSAGE_COUNT).flatMap((message) => {
    const content = normalizeForContext(message.content)
    if (!content) {
      return []
    }
    const isAssistant = message.role === 'assistant'
    return [{
      role: isAssistant ? 'assistant' as const : 'user' as const,
      content: truncateForContext(
        content,
        isAssistant ? MAX_ASSISTANT_CHARS : MAX_USER_CHARS,
        isAssistant ? 'tail' : 'head',
      ),
    }]
  })
}

export function buildNextPromptPrompt(entries: readonly NextPromptContextEntry[]): string {
  const transcript = entries
    .map((entry) => `${entry.role === 'user' ? 'User' : 'Assistant'}: ${entry.content}`)
    .join('\n\n')
  return `Conversation so far (most recent last):\n\n${transcript}\n\n${FINAL_INSTRUCTION}`
}

export function sanitizeNextPromptSuggestion(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') {
    return null
  }

  const firstLine = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
  if (!firstLine) {
    return null
  }

  let value = firstLine
    .replace(/^(?:suggested\s+)?(?:next\s+)?(?:prompt|suggestion|follow[- ]?up)\s*[:\-]\s*/i, '')
    .replace(/^(?:[-*•]|\d+[.)])\s+/, '')
    .replace(/^user\s*:\s*/i, '')
    .replace(/^[`"'>]+/, '')
    .replace(/[`"']+$/, '')
    .replace(/\s+/g, ' ')
    .trim()

  if (!value || /^(?:none|n\/a|no suggestion)$/i.test(value)) {
    return null
  }

  if (value.length > MAX_NEXT_PROMPT_CHARS) {
    const cut = value.slice(0, MAX_NEXT_PROMPT_CHARS)
    const lastSpace = cut.lastIndexOf(' ')
    value = (lastSpace > MAX_NEXT_PROMPT_CHARS * 0.6 ? cut.slice(0, lastSpace) : cut).trim()
  }

  return value || null
}

export async function generateNextPromptSuggestion({
  messages,
  apiKey,
  modelId,
  providerSlug,
  signal,
  meter,
  hasRunningBackgroundWork,
  generate,
}: GenerateNextPromptSuggestionOptions): Promise<string | null> {
  const entries = collectNextPromptContext(messages)
  const trimmedModelId = modelId.trim()
  if (!entries || !trimmedModelId) {
    return null
  }
  // Background work can make a reply's offered step a later one; suggesting it now is too early.
  if (hasRunningBackgroundWork) {
    return null
  }

  // The reply already says what could come next. That is a better guess than a second model's, and free.
  const reply = messages.findLast(({ hidden, role }) => !hidden && role === 'assistant')
  const offered = findOfferedMessage(reply?.content ?? '')
  if (offered) return offered

  try {
    const selectModel = createModelSelector(apiKey, meter)
    // No reasoning effort: the suggestion is a cheap UI hint and should not
    // make the user wait on a thinking pass.
    const model = selectModel(trimmedModelId, buildModelRuntimeSettings({ providerSlug }))
    const request: NextPromptGenerationRequest = {
      model,
      system: NEXT_PROMPT_SYSTEM_PROMPT,
      prompt: buildNextPromptPrompt(entries),
      maxOutputTokens: 80,
      temperature: 0.2,
      abortSignal: signal,
      maxRetries: 1,
    }
    const result = generate ? await generate(request) : await generateText(request)
    return sanitizeNextPromptSuggestion(result.text)
  } catch {
    return null
  }
}
