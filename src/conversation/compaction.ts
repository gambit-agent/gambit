import type { ConversationMessage } from './conversation-types'

/**
 * Rough token estimation: ~4 characters per token.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

/** Images are billed by size, not by the length of their base64 data. */
export const ESTIMATED_IMAGE_TOKENS = 1_500

/**
 * Per-message estimates keyed on object identity. Messages are replaced, never
 * mutated, when they change, so a cached value stays valid for as long as the
 * object is reachable. The estimate runs on every streaming flush (the footer
 * shows context usage), and stringifying every tool result in a long
 * conversation each time is the expensive part.
 */
const messageTokenEstimates = new WeakMap<ConversationMessage, number>()

function toText(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return String(value)
  }
}

export function estimateMessageTokens(message: ConversationMessage): number {
  const cached = messageTokenEstimates.get(message)
  if (cached !== undefined) {
    return cached
  }

  // Never sent.
  if (message.metadata?.localOutput) return 0

  let total = estimateTokens(message.content)
  if (message.metadata?.toolArgs) {
    total += estimateTokens(toText(message.metadata.toolArgs))
  }
  if (message.metadata?.toolResult) {
    total += estimateTokens(toText(message.metadata.toolResult))
  }
  total += (message.metadata?.attachments?.length ?? 0) * ESTIMATED_IMAGE_TOKENS
  messageTokenEstimates.set(message, total)
  return total
}

export function estimateContextTokens(messages: readonly ConversationMessage[]): number {
  let total = 0
  for (const message of messages) {
    total += estimateMessageTokens(message)
  }
  return total
}

export interface CompactedToolCall {
  name: string
  input: unknown
  /** Present once the call has finished. */
  output?: string
}

/**
 * What compaction needs to know about a message. Implemented for the stored
 * conversation and for the model messages of a turn that is still running.
 */
export interface CompactionAdapter<M> {
  tokens(message: M): number
  /** Tool results must stay behind the assistant message that asked for them. */
  isToolResult(message: M): boolean
  /** Text of a message the user wrote; null for everything else. */
  userText(message: M): string | null
  toolCalls(message: M): CompactedToolCall[]
  render(message: M, maxToolChars: number): string
  /** A copy cut down to about `maxTokens`. */
  shrink(message: M, maxTokens: number): M
  /** Body of a summary left by an earlier compaction; null for everything else. */
  priorSummary(message: M): string | null
  createSummary(content: string): M
}

export interface SummaryRequest {
  transcript: string
  previousSummary: string
  focus?: string
  maxTokens: number
}

export type Summarizer = (request: SummaryRequest) => Promise<string>

export interface CompactOptions {
  /** Tokens the messages may use, after the system prompt and tool definitions. */
  limitTokens: number
  /** Writes the summary. Without one, or when it fails, a mechanical summary is used. */
  summarize?: Summarizer
  /** What the user asked the summary to concentrate on. */
  focus?: string
  /** Facts that live outside the messages, such as the plan and running tasks. */
  describeState?: () => Promise<string>
  onSummaryError?: (error: unknown) => void
  /** Keep less, for a compaction the user asked for before the limit. */
  aggressive?: boolean
}

export interface CompactOutcome<M> {
  messages: M[]
  /** Messages replaced by the summary. Zero when only long output was cut. */
  summarizedCount: number
}

/** Shares of the limit each part may use. Together they stay well below it. */
const KEEP_SHARE = 0.3
const REQUESTS_SHARE = 0.08
const SUMMARY_SHARE = 0.1
const SKILLS_SHARE = 0.1
const STATE_SHARE = 0.07
const MAX_REQUESTS_TOKENS = 6_000
const MAX_SUMMARY_TOKENS = 6_000
const MAX_RECENT_FILES = 10
/** Leaves room for the summary itself when the same model writes it. */
const TRANSCRIPT_SHARE = 0.6
const TOOL_CHARS_STEPS = [2_000, 500, 120] as const

const SUMMARY_PREFIX = '[Context compaction] The following is a summary of the earlier conversation:\n\n'
const SUMMARY_SUFFIX = '\n\n--- End of summary. The recent messages follow verbatim. ---'
const REQUEST_SEPARATOR = '\n---\n'

export function isCompactionSummaryText(text: string): boolean {
  return text.startsWith(SUMMARY_PREFIX)
}

export function extractSummaryBody(content: string): string {
  let body = content
  if (body.startsWith(SUMMARY_PREFIX)) {
    body = body.slice(SUMMARY_PREFIX.length)
  }
  if (body.endsWith(SUMMARY_SUFFIX)) {
    body = body.slice(0, -SUMMARY_SUFFIX.length)
  }
  return body.trim()
}

function readSection(body: string, name: string): string {
  const start = body.indexOf(`<${name}>`)
  const end = body.lastIndexOf(`</${name}>`)
  return start === -1 || end < start ? '' : body.slice(start + name.length + 2, end).trim()
}

function writeSection(name: string, content: string): string {
  return content.trim() ? `<${name}>\n${content.trim()}\n</${name}>` : ''
}

/** Cut the middle out: the start states what something is, the end how it came out. */
export function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const marker = `\n[... ${text.length - maxChars} characters removed ...]\n`
  const room = Math.max(0, maxChars - marker.length)
  const head = Math.ceil(room * 0.6)
  return `${text.slice(0, head)}${marker}${room > head ? text.slice(-(room - head)) : ''}`
}

/**
 * Index where the verbatim window starts: as much of the end as fits, never
 * beginning with a tool result. The last exchange is always kept, even when it
 * is too large; `compact` then shrinks it.
 */
function findKeepStart<M>(messages: readonly M[], adapter: CompactionAdapter<M>, keepTokens: number): number {
  let start = messages.length
  let used = 0
  while (start > 0) {
    const tokens = adapter.tokens(messages[start - 1]!)
    if (used + tokens > keepTokens) break
    used += tokens
    start -= 1
  }
  while (start < messages.length && adapter.isToolResult(messages[start]!)) start += 1
  if (start < messages.length) return start

  start = Math.max(0, messages.length - 1)
  while (start > 0 && adapter.isToolResult(messages[start]!)) start -= 1
  return start
}

/** The user's own words, so an instruction never depends on how well a summary was written. */
function collectRequests(prior: string, added: readonly string[], maxChars: number): string {
  const all = [...(prior ? prior.split(REQUEST_SEPARATOR) : []), ...added]
    .map((text) => text.trim())
    .filter(Boolean)
  const perRequest = Math.max(400, Math.floor(maxChars / 3))
  const entries = all.map((text) => truncateMiddle(text, perRequest))
  const [first, ...rest] = entries
  if (first === undefined) return ''

  // The first request usually defines the task; after it, newest first.
  let used = first.length
  const kept: string[] = []
  for (const entry of rest.reverse()) {
    if (used + entry.length + REQUEST_SEPARATOR.length > maxChars) break
    used += entry.length + REQUEST_SEPARATOR.length
    kept.unshift(entry)
  }
  const omitted = rest.length - kept.length
  return [first, ...(omitted > 0 ? [`[${omitted} older request(s) omitted]`] : []), ...kept].join(REQUEST_SEPARATOR)
}

const FILE_CHANGE_TOOLS = new Set(['edit', 'write', 'patchFile', 'editFile', 'writeFile'])

function changedPaths({ name, input }: CompactedToolCall): string[] {
  if (!FILE_CHANGE_TOOLS.has(name) || typeof input !== 'object' || input === null) return []
  const { path, patch } = input as { path?: unknown; patch?: unknown }
  if (typeof path === 'string') return [path]
  return typeof patch === 'string'
    ? [...patch.matchAll(/^\+\+\+ (?:b\/)?(\S.*)$/gm)].map((match) => match[1]!.trim()).filter((file) => file !== '/dev/null')
    : []
}

function collectRecentFiles(prior: string, calls: readonly CompactedToolCall[]): string {
  const files = [...prior.split('\n').map((line) => line.replace(/^- /, '').trim()).filter(Boolean), ...calls.flatMap(changedPaths)]
  // Re-inserting moves a file to the end, leaving the most recently changed last.
  const ordered = new Set<string>()
  for (const file of files) {
    ordered.delete(file)
    ordered.add(file)
  }
  return [...ordered].slice(-MAX_RECENT_FILES).map((file) => `- ${file}`).join('\n')
}

const SKILL_PATTERN = /<skill_content name="([^"]*)"[\s\S]*?<\/skill_content>/g

function collectSkills(prior: string, calls: readonly CompactedToolCall[], maxChars: number): string {
  const skills = new Map<string, string>()
  const outputs = calls.filter((call) => call.name === 'activateSkill').map((call) => call.output ?? '')
  for (const text of [prior, ...outputs]) {
    for (const match of text.matchAll(SKILL_PATTERN)) {
      skills.delete(match[1]!)
      skills.set(match[1]!, match[0])
    }
  }
  const kept: string[] = []
  let used = 0
  for (const skill of [...skills.values()].reverse()) {
    if (used + skill.length > maxChars) continue
    used += skill.length
    kept.unshift(skill)
  }
  return kept.join('\n')
}

function renderTranscript<M>(messages: readonly M[], adapter: CompactionAdapter<M>, maxChars: number): string {
  let transcript = ''
  for (const toolChars of TOOL_CHARS_STEPS) {
    transcript = messages.map((message) => adapter.render(message, toolChars)).filter(Boolean).join('\n\n')
    if (transcript.length <= maxChars) return transcript
  }
  return truncateMiddle(transcript, maxChars)
}

/** Used when no model can write the summary. The user's requests are kept separately. */
function buildMechanicalSummary<M>(
  messages: readonly M[],
  adapter: CompactionAdapter<M>,
  previousSummary: string,
  maxChars: number,
): string {
  const counts = new Map<string, number>()
  for (const call of messages.flatMap((message) => adapter.toolCalls(message))) {
    counts.set(call.name, (counts.get(call.name) ?? 0) + 1)
  }
  const tools = [...counts].map(([name, count]) => `${name} x${count}`).join(', ')
  const previousChars = previousSummary ? Math.floor(maxChars * 0.4) : 0
  const transcript = messages
    .filter((message) => adapter.toolCalls(message).length === 0 && !adapter.isToolResult(message))
    .map((message) => adapter.render(message, 0))
    .filter(Boolean)
    .join('\n\n')
  return [
    previousSummary && truncateMiddle(previousSummary, previousChars),
    tools && `Tools used: ${tools}`,
    truncateMiddle(transcript, Math.max(200, maxChars - previousChars - tools.length)),
  ].filter(Boolean).join('\n\n')
}

/**
 * Replace older messages with a summary. The result keeps the latest messages
 * verbatim, the user's requests in their own words, and the skills, files and
 * session state the agent still needs. Returns null when nothing can be removed.
 */
export async function compact<M>(
  messages: readonly M[],
  adapter: CompactionAdapter<M>,
  options: CompactOptions,
): Promise<CompactOutcome<M> | null> {
  const limit = Math.max(1, options.limitTokens)
  const total = messages.reduce((sum, message) => sum + adapter.tokens(message), 0)
  const keepTokens = Math.floor(options.aggressive ? Math.min(limit * KEEP_SHARE, total * 0.25) : limit * KEEP_SHARE)
  const start = findKeepStart(messages, adapter, keepTokens)

  const older = messages.slice(0, start)
  let recent = messages.slice(start)
  let shrunk = false
  if (recent.reduce((sum, message) => sum + adapter.tokens(message), 0) > keepTokens) {
    const perMessage = Math.max(1, Math.floor(keepTokens / recent.length))
    recent = recent.map((message) => {
      // Never cut what the user wrote; only the output of tools and the model.
      if (adapter.userText(message) !== null || adapter.tokens(message) <= perMessage) return message
      shrunk = true
      return adapter.shrink(message, perMessage)
    })
  }

  // The request being worked on stays in place, with any images it carries.
  const hasRecentRequest = recent.some((message) => adapter.userText(message) !== null)
  const pinnedIndex = hasRecentRequest ? -1 : older.findLastIndex((message) => adapter.userText(message) !== null)
  const pinnedMessage = older[pinnedIndex]
  const pinned = pinnedMessage === undefined
    ? []
    : [adapter.tokens(pinnedMessage) > keepTokens ? adapter.shrink(pinnedMessage, keepTokens) : pinnedMessage]

  const previousBody = older.flatMap((message) => adapter.priorSummary(message) ?? []).join('\n\n')
  const summarized = older.filter((message, index) => index !== pinnedIndex && adapter.priorSummary(message) === null)
  if (summarized.length === 0) {
    return shrunk ? { messages: [...older, ...recent], summarizedCount: 0 } : null
  }

  const chars = (share: number, maxTokens = Number.POSITIVE_INFINITY) => Math.floor(Math.min(limit * share, maxTokens) * 4)
  const previousSummary = readSection(previousBody, 'summary') || (previousBody.includes('<user_requests>') ? '' : previousBody)
  const summaryChars = chars(SUMMARY_SHARE, MAX_SUMMARY_TOKENS)

  let summary = ''
  if (options.summarize) {
    try {
      summary = (await options.summarize({
        transcript: renderTranscript(summarized, adapter, chars(TRANSCRIPT_SHARE)),
        previousSummary,
        focus: options.focus,
        maxTokens: Math.floor(summaryChars / 4),
      })).trim()
    } catch (error) {
      options.onSummaryError?.(error)
    }
  }
  summary = summary
    ? truncateMiddle(summary, summaryChars * 2)
    : buildMechanicalSummary(summarized, adapter, previousSummary, summaryChars)

  const calls = older.flatMap((message) => adapter.toolCalls(message))
  const requests = summarized.flatMap((message) => adapter.userText(message) ?? [])
  const state = await options.describeState?.().catch(() => '') ?? ''
  const content = [
    writeSection('summary', summary),
    writeSection('user_requests', collectRequests(readSection(previousBody, 'user_requests'), requests, chars(REQUESTS_SHARE, MAX_REQUESTS_TOKENS))),
    writeSection('recently_changed_files', collectRecentFiles(readSection(previousBody, 'recently_changed_files'), calls)),
    writeSection('active_skills', collectSkills(readSection(previousBody, 'active_skills'), calls, chars(SKILLS_SHARE))),
    writeSection('session_state', truncateMiddle(state, chars(STATE_SHARE))),
  ].filter(Boolean).join('\n\n')

  return {
    messages: [adapter.createSummary(`${SUMMARY_PREFIX}${content}${SUMMARY_SUFFIX}`), ...pinned, ...recent],
    summarizedCount: summarized.length,
  }
}

function describeToolCall({ name, input }: CompactedToolCall, maxChars: number): string {
  return `[tool ${name}] ${truncateMiddle(toText(input), maxChars)}`
}

/** One line of transcript for the summarizer. */
export function renderEntry(
  role: string,
  text: string,
  calls: readonly CompactedToolCall[],
  maxToolChars: number,
): string {
  return [
    text.trim() && `${role}: ${text.trim()}`,
    ...calls.flatMap((call) => [
      call.input !== undefined && describeToolCall(call, maxToolChars),
      call.output !== undefined && `[result ${call.name}] ${truncateMiddle(call.output, maxToolChars)}`,
    ]),
  ].filter(Boolean).join('\n')
}

const storedMessageAdapter: CompactionAdapter<ConversationMessage> = {
  tokens: estimateMessageTokens,
  isToolResult: (message) => message.role === 'tool',
  userText: (message) => (message.role === 'user' && !message.hidden ? message.content : null),
  toolCalls: ({ role, metadata }) => role === 'tool' && metadata?.toolName
    ? [{
        name: metadata.toolName,
        input: metadata.toolArgs,
        output: metadata.toolResult === undefined ? undefined : toText(metadata.toolResult),
      }]
    : [],
  render(message, maxToolChars) {
    if (message.role === 'tool') {
      return renderEntry('Tool', '', this.toolCalls(message), maxToolChars)
    }
    // Reasoning is shown in the transcript but never replayed to the model.
    const reasoning = message.metadata?.reasoningText ? `Reasoning:\n${message.metadata.reasoningText.trim()}` : ''
    const text = reasoning && message.content.startsWith(reasoning) ? message.content.slice(reasoning.length) : message.content
    return renderEntry(message.role === 'user' ? 'User' : message.role === 'assistant' ? 'Assistant' : 'Notice', text, [], maxToolChars)
  },
  shrink(message, maxTokens) {
    const { metadata } = message
    if (message.role !== 'tool' || !metadata) return { ...message, content: truncateMiddle(message.content, maxTokens * 4) }
    // Arguments of a write can be as large as its output.
    const half = maxTokens * 2
    const args = toText(metadata.toolArgs)
    return {
      ...message,
      content: truncateMiddle(message.content, 400),
      metadata: {
        ...metadata,
        toolArgs: args.length > half ? { truncated: truncateMiddle(args, half) } : metadata.toolArgs,
        toolResult: metadata.toolResult === undefined ? undefined : truncateMiddle(toText(metadata.toolResult), half),
      },
    }
  },
  priorSummary: (message) => message.metadata?.compactionSummary === true || message.id.startsWith('compaction-')
    ? extractSummaryBody(message.content)
    : null,
  createSummary: (content) => ({
    id: `compaction-${Date.now()}`,
    // A system role would be hoisted into the instructions and defeat the
    // provider's prompt cache.
    role: 'user',
    content,
    timestamp: new Date().toISOString(),
    hidden: true,
    metadata: { compactionSummary: true },
  }),
}

export interface ConversationCompactionResult {
  compacted: boolean
  messages: ConversationMessage[]
  summarizedCount: number
  originalTokens: number
  compactedTokens: number
}

/** Hidden context (goal, skills the user started) may use this share after compaction. */
const HIDDEN_SHARE = 0.15

/** Hidden messages survive while they fit; the newest win. The goal always does. */
function retainHidden(messages: readonly ConversationMessage[], maxTokens: number): ConversationMessage[] {
  const kept = new Set<ConversationMessage>()
  let used = 0
  for (const message of [...messages].reverse()) {
    if (message.metadata?.memoryContext) continue
    const tokens = estimateMessageTokens(message)
    if (message.role !== 'system' && used + tokens > maxTokens) continue
    used += tokens
    kept.add(message)
  }
  return messages.filter((message) => kept.has(message))
}

/** Compact a stored conversation once it reaches `limitTokens`, or at once with `force`. */
export async function compactConversation(
  messages: ConversationMessage[],
  options: Omit<CompactOptions, 'aggressive'> & { force?: boolean },
): Promise<ConversationCompactionResult> {
  const originalTokens = estimateContextTokens(messages)
  const unchanged: ConversationCompactionResult = {
    compacted: false,
    messages,
    summarizedCount: 0,
    originalTokens,
    compactedTokens: originalTokens,
  }
  const overLimit = originalTokens >= options.limitTokens
  if (!overLimit && !options.force) return unchanged

  const isHiddenContext = (message: ConversationMessage) =>
    Boolean(message.hidden) && storedMessageAdapter.priorSummary(message) === null
  const outcome = await compact(
    messages.filter((message) => !isHiddenContext(message)),
    storedMessageAdapter,
    { ...options, aggressive: !overLimit },
  )
  if (!outcome) return unchanged

  const compactedMessages = [
    ...retainHidden(messages.filter(isHiddenContext), options.limitTokens * HIDDEN_SHARE),
    ...outcome.messages,
  ]
  return {
    compacted: true,
    messages: compactedMessages,
    summarizedCount: outcome.summarizedCount,
    originalTokens,
    compactedTokens: estimateContextTokens(compactedMessages),
  }
}
