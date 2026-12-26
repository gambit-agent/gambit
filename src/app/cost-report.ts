import type { AppRuntime } from './bootstrap'
import { formatUsd, parseAmount, type UsageSource } from '../lib/usage-types'
import { sumUsage, type UsageEntry, type UsageTotals } from '../session/usage-tracker'
import { getJobTitle } from '../conversation/agent-reports'

export const COST_USAGE = 'Usage: /cost, /cost limit <amount> [everywhere], or /cost limit off [everywhere].'

const SOURCE_NAMES: Record<Exclude<UsageSource, 'agent'>, string> = {
  conversation: 'Conversation', search: 'Web searches', summary: 'Compaction', suggestion: 'Prompt suggestions',
}
const MAX_AGENTS = 8

export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  return tokens >= 1_000 ? `${(tokens / 1_000).toFixed(1)}k` : String(tokens)
}

function formatRow(name: string, totals: UsageTotals): string {
  const cached = totals.input > 0 ? `${Math.round((totals.cacheRead / totals.input) * 100)}%` : '-'
  // Names come from tasks and may contain anything.
  const label = name.replace(/[|\n]/g, ' ')
  return `| ${label} | ${totals.requests} | ${formatTokens(totals.input)} | ${cached} | ${formatTokens(totals.output)} | ${formatUsd(totals.costUsd, totals.isEstimated)} |`
}

function formatTable(title: string, groups: Map<string, UsageEntry[]>): string {
  const rows = [...groups].map(([name, entries]) => ({ name, totals: sumUsage(entries) }))
    .sort((left, right) => right.totals.costUsd - left.totals.costUsd || right.totals.input - left.totals.input)
  return [
    `| ${title} | Requests | Input | Cached | Output | Cost |`,
    '|:--|--:|--:|--:|--:|--:|',
    ...rows.map(({ name, totals }) => formatRow(name, totals)),
  ].join('\n')
}

type CostRuntime = Pick<AppRuntime, 'usage' | 'conversationStore' | 'taskRuntime'>

export async function formatCostReport({ usage, conversationStore, taskRuntime }: CostRuntime): Promise<string> {
  const { conversationId } = conversationStore
  await usage.load(conversationId)
  const entries = usage.getEntries(conversationId)
  const limit = usage.getLimit(conversationId)
  const total = sumUsage(entries)
  const [today, month] = await Promise.all([usage.sumDays(1), usage.sumDays(30)])

  const tasks = new Map(taskRuntime.getSnapshot().tasks.map((task) => [task.id, task]))
  const agentTotals = new Map<string, number>()
  for (const { taskId = '', costUsd } of entries) agentTotals.set(taskId, (agentTotals.get(taskId) ?? 0) + costUsd)
  const shownAgents = new Set([...agentTotals].filter(([id]) => id).sort((left, right) => right[1] - left[1]).slice(0, MAX_AGENTS).map(([id]) => id))
  const nameOf = ({ source, taskId }: UsageEntry): string => {
    if (!taskId) return source === 'agent' ? 'Agents' : SOURCE_NAMES[source]
    const task = tasks.get(taskId)
    return shownAgents.has(taskId) ? `Agent: ${task ? getJobTitle(task) : taskId.slice(0, 8)}` : 'Other agents'
  }
  const byPurpose = Map.groupBy(entries, nameOf)
  const byModel = Map.groupBy(entries, ({ modelId }) => modelId)

  const notes = [
    entries.some(({ basis }) => basis === 'included') && 'Subscriptions and local models count as $0.00.',
    total.isEstimated && 'Amounts with ~ are worked out from list prices, also for requests that were interrupted.',
    total.unknown > 0 && `${total.unknown} request${total.unknown === 1 ? ' has' : 's have'} no known price and ${total.unknown === 1 ? 'is' : 'are'} not included.`,
  ].filter(Boolean)
  return [
    `**This conversation: ${formatUsd(total.costUsd, total.isEstimated)}**${limit === null ? '' : ` of ${formatUsd(limit)}`}`,
    entries.length > 0 && formatTable('For', byPurpose),
    byModel.size > 1 && formatTable('Model', byModel),
    `All conversations: ${formatUsd(today.costUsd, today.isEstimated)} today, ${formatUsd(month.costUsd, month.isEstimated)} in the last 30 days.`,
    notes.join(' '),
    limit === null ? 'No spending limit. /cost limit <amount> sets one for this conversation, with "everywhere" for all.' : COST_USAGE,
  ].filter(Boolean).join('\n\n')
}

export async function runCostCommand(runtime: CostRuntime, argument: string): Promise<{ output: string; isError?: boolean }> {
  if (!argument.trim()) return { output: await formatCostReport(runtime) }
  const [, value = '', everywhere] = /^limit\s+(.+?)(\s+everywhere)?$/i.exec(argument.trim()) ?? []
  const limit = /^(?:off|none)$/i.test(value) ? null : parseAmount(value)
  if (!value || (limit === null && !/^(?:off|none)$/i.test(value))) return { output: COST_USAGE, isError: true }
  const { usage, conversationStore: { conversationId } } = runtime
  const amount = limit === null ? 'No spending limit' : `Gambit asks before going on once a conversation has cost ${formatUsd(limit)}`
  if (everywhere) {
    await usage.setDefaultLimit(limit)
    return { output: `${amount}, in every conversation without a limit of its own.` }
  }
  await usage.setLimit(conversationId, limit)
  return { output: limit === null ? 'No spending limit in this conversation.' : `Gambit asks before going on once this conversation has cost ${formatUsd(limit)}.` }
}
