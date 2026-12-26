import type { AppRuntime } from './bootstrap'
import { formatTokens } from './cost-report'
import { CONTEXT_PARTS, type ContextBreakdown, type ContextItem, type ContextPart } from '../conversation/context-breakdown'

export const CONTEXT_PART_NAMES: Record<ContextPart, string> = {
  instructions: 'Instructions',
  docs: 'Project docs',
  memory: 'Memory',
  tools: 'Tools',
  mcp: 'MCP tools',
  summary: 'Summary of earlier messages',
  messages: 'Messages',
  files: 'Attached files',
  images: 'Images',
  replies: 'Replies',
  reasoning: 'Reasoning kept',
  results: 'Tool results',
}

const MAX_ITEMS = 6
/** Smaller than this, there is nothing worth advising about. */
const NOTEWORTHY_TOKENS = 4_000

export function formatShare(tokens: number, max: number): string {
  const share = (tokens / max) * 100
  return share > 0 && share < 0.1 ? '<0.1%' : `${share.toFixed(1)}%`
}

function formatItems(title: string, items: readonly ContextItem[], limit = MAX_ITEMS): string | null {
  if (items.length === 0) return null
  const rest = items.slice(limit)
  const rows = [
    ...items.slice(0, limit),
    ...(rest.length > 0 ? [{ name: `${rest.length} more`, tokens: rest.reduce((sum, { tokens }) => sum + tokens, 0) }] : []),
  ]
  return [`| ${title} | Tokens |`, '|:--|--:|', ...rows.map(({ name, tokens }) => `| ${name.replace(/[|`]/g, ' ')} | ${formatTokens(tokens)} |`)].join('\n')
}

/** What would free up the most room, if anything would. */
export function adviseOnContext({ parts, used, compactAt, results, items }: ContextBreakdown): string[] {
  const { instructions, docs, memory, tools, mcp } = parts
  const fixed = instructions + docs + memory + tools + mcp
  const conversation = used - fixed
  const [biggest] = items
  return [
    used >= compactAt * 0.8 && conversation > NOTEWORTHY_TOKENS
      && `Nearly full: older messages are summarized at ${formatTokens(compactAt)}. \`/compact <focus>\` does it now and keeps what you name.`,
    mcp > NOTEWORTHY_TOKENS && `MCP tools take ${formatTokens(mcp)} of every request. \`/mcp\` lists the servers; ask Gambit to turn off the ones you do not need.`,
    docs > NOTEWORTHY_TOKENS * 2 && `Project docs take ${formatTokens(docs)} of every request. A shorter AGENTS.md saves that each time.`,
    parts.results > NOTEWORTHY_TOKENS && parts.results > conversation / 2 && results[0]
      && `Most of the conversation is tool output, above all ${results[0].name.toLowerCase()}. \`/compact\` drops what is no longer needed.`,
    biggest && biggest.tokens > NOTEWORTHY_TOKENS * 2 && biggest.tokens > conversation / 3
      && `One item alone takes ${formatTokens(biggest.tokens)}: ${biggest.name.replaceAll('`', ' ')}.`,
  ].filter((line): line is string => Boolean(line))
}

/** Everything below the bar and its legend. */
export function formatContextDetails(breakdown: ContextBreakdown): string {
  const { tools, onDemand, results, items, measured, hasUnknownMcpTools } = breakdown
  const advice = adviseOnContext(breakdown)
  return [
    formatItems('Largest in the conversation', items),
    results.length > 1 && formatItems('Tool results', results),
    formatItems('Largest tool definitions', tools, 5),
    onDemand && onDemand.count > 0
      && `${onDemand.count} more tools are loaded only when needed, which keeps ${formatTokens(onDemand.tokens)} tokens out of every request.`,
    [
      'Sizes are estimates.',
      measured !== null && `The provider counted ${formatTokens(measured)} tokens for the last request and its reply.`,
      hasUnknownMcpTools && 'Tools of MCP servers are included after the first message.',
    ].filter(Boolean).join(' '),
    advice.map((line) => `- ${line}`).join('\n'),
  ].filter(Boolean).join('\n\n')
}

function formatSummary({ parts, used, max }: ContextBreakdown): string {
  return [
    `**Context: ${formatTokens(used)} of ${formatTokens(max)} tokens (${formatShare(used, max)})**`,
    [
      '| Part | Tokens | Share |',
      '|:--|--:|--:|',
      ...CONTEXT_PARTS.filter((part) => parts[part] > 0).map((part) => `| ${CONTEXT_PART_NAMES[part]} | ${formatTokens(parts[part])} | ${formatShare(parts[part], max)} |`),
      `| Free | ${formatTokens(Math.max(0, max - used))} | ${formatShare(Math.max(0, max - used), max)} |`,
    ].join('\n'),
  ].join('\n\n')
}

export async function describeContext(
  runtime: Pick<AppRuntime, 'conversationRunner'>,
  model: { modelId?: string; apiKey?: string },
): Promise<{ output: string; breakdown: ContextBreakdown }> {
  const breakdown = await runtime.conversationRunner.measureContext(model)
  return { output: `${formatSummary(breakdown)}\n\n${formatContextDetails(breakdown)}`, breakdown }
}
