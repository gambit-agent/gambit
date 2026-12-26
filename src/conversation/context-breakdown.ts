import { splitAttachedFiles } from '../lib/attached-files'
import { summarizeToolEvent } from '../lib/toolSummaries'
import { canonicalToolId } from '../tools/tool-aliases'
import { ESTIMATED_IMAGE_TOKENS, estimateMessageTokens, estimateTokens } from './compaction'
import type { ConversationMessage } from './conversation-types'

/** What the context window is filled with. */

export const CONTEXT_PARTS = [
  'instructions', 'docs', 'memory', 'tools', 'mcp', 'summary', 'messages', 'files', 'images', 'replies', 'reasoning', 'results',
] as const
export type ContextPart = (typeof CONTEXT_PARTS)[number]

export interface ContextItem {
  name: string
  tokens: number
}

export interface ContextBreakdown {
  parts: Record<ContextPart, number>
  /** Definitions of the tools, sent with every request. */
  tools: ContextItem[]
  /** Tools that are only named in it, and what sending them would have taken. */
  onDemand?: { count: number; tokens: number }
  /** Output of tools, by tool. */
  results: ContextItem[]
  /** Single messages and tool calls. */
  items: ContextItem[]
  used: number
  max: number
  /** Older messages are summarized from here on. */
  compactAt: number
  /** Size of the last request and its reply, as counted by the provider. */
  measured: number | null
  /** MCP servers that have not been asked for their tools yet. */
  hasUnknownMcpTools: boolean
}

const MAX_NAME_CHARS = 70

const RESULT_NAMES: Readonly<Record<string, string>> = {
  read: 'File reads', grep: 'Searches', glob: 'Searches', bash: 'Commands', edit: 'Edits', write: 'Edits', patchFile: 'Edits',
  webFetch: 'Web', webSearch: 'Web', spawnAgent: 'Agents', runAgents: 'Agents', workflow: 'Agents', readTaskOutput: 'Agents', waitForTasks: 'Agents',
  activateSkill: 'Skills', findTools: 'Loaded tools',
}

function isMcpTool(toolId: string): boolean {
  return toolId.startsWith('mcp__') || /^(?:list|read|get|call|add|remove|toggle)-mcp-/.test(toolId)
}

function toLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > MAX_NAME_CHARS ? `${line.slice(0, MAX_NAME_CHARS - 1)}…` : line
}

function add(totals: Map<string, number>, name: string, tokens: number): void {
  totals.set(name, (totals.get(name) ?? 0) + tokens)
}

export function bySize(items: Iterable<readonly [string, number]>): ContextItem[] {
  return [...items].map(([name, tokens]) => ({ name, tokens })).filter(({ tokens }) => tokens > 0).sort((left, right) => right.tokens - left.tokens)
}

export function analyzeMessages(messages: readonly ConversationMessage[]): Pick<ContextBreakdown, 'results' | 'items'> & {
  parts: Pick<ContextBreakdown['parts'], 'summary' | 'messages' | 'files' | 'images' | 'replies' | 'results' | 'instructions'>
} {
  const parts = { summary: 0, messages: 0, files: 0, images: 0, replies: 0, results: 0, instructions: 0 }
  const results = new Map<string, number>()
  const items: Array<readonly [string, number]> = []
  for (const message of messages) {
    const { metadata = {}, role, content } = message
    const tokens = estimateMessageTokens(message)
    if (tokens === 0 || metadata.memoryContext) continue
    if (role === 'tool') {
      const id = canonicalToolId(metadata.toolName ?? 'tool')
      const name = RESULT_NAMES[id] ?? (isMcpTool(id) ? 'MCP tools' : 'Other tools')
      parts.results += tokens
      add(results, name, tokens)
      const { headline, detail } = summarizeToolEvent({ toolName: metadata.toolName, args: metadata.toolArgs, status: 'started' })
      items.push([toLine([headline, detail].filter(Boolean).join(': ')), tokens])
      continue
    }
    if (metadata.compactionSummary) {
      parts.summary += tokens
      continue
    }
    if (role === 'assistant') {
      parts.replies += tokens
      items.push([`Reply: ${toLine(content)}`, tokens])
      continue
    }
    // Reports and notices count as messages; other system messages are sent as instructions.
    if (role === 'system' && !metadata.runtimeNotice) {
      parts.instructions += tokens
      continue
    }
    const { text, files } = splitAttachedFiles(content)
    const images = (metadata.attachments?.length ?? 0) * ESTIMATED_IMAGE_TOKENS
    const attached = files.length > 0 ? estimateTokens(content) - estimateTokens(text) : 0
    parts.images += images
    parts.files += attached
    parts.messages += tokens - images - attached
    if (attached > 0) items.push([toLine(`Attached: ${files.join(', ')}`), attached])
    items.push([toLine(`${message.hidden ? 'Added context' : role === 'system' ? 'Report' : 'You'}: ${text}`), tokens - images - attached])
  }
  return { parts, results: bySize(results), items: bySize(items) }
}
