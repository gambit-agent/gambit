import type { ConversationMessage } from '../../conversation/conversation-types'
import { createUnifiedDiff } from '../../lib/change-diff'
import { type DiffFile, parseUnifiedDiff } from '../../lib/diff-model'
import { describeToolLookup, summarizeToolEvent } from '../../lib/toolSummaries'
import { canonicalToolId, isFileMutationTool } from '../../tools/tool-aliases'

/** Spinner characters shown while a tool call is in the "started" state. */
export const toolMessageRunningFrames = ['-', '\\', '|', '/'] as const

/** Interval (ms) between spinner frame updates. */
export const toolMessageRunningIntervalMs = 120

export interface ToolMessagePresentationLine {
  text: string
}

export interface ToolMessagePresentation {
  indicator: string | null
  heading: string
  detailLines: ToolMessagePresentationLine[]
  /** What a finished edit changed. */
  files?: DiffFile[]
}

function formatToolStatus(value?: 'started' | 'completed' | 'failed' | 'cancelled'): string | null {
  switch (value) {
    case 'started':
      return 'running'
    case 'completed':
      return 'done'
    case 'failed':
      return 'failed'
    case 'cancelled':
      return 'cancelled'
    default:
      return null
  }
}

function getRunningIndicator(frameIndex: number): string {
  const frameCount = toolMessageRunningFrames.length
  const normalizedIndex = ((frameIndex % frameCount) + frameCount) % frameCount
  return toolMessageRunningFrames[normalizedIndex] ?? toolMessageRunningFrames[0]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function formatPath(value: unknown): string | null {
  const raw = asString(value)
  return raw ? raw.replace(/\\/g, '/') : null
}

export function parseEmbeddedDiff(value: unknown): { message: string; diff: string } | null {
  if (typeof value !== 'string') {
    return null
  }

  const match = value.match(/^(.*?)\n\nDiff:\n```diff\n([\s\S]*?)\n```\s*$/)
  if (!match) {
    return null
  }

  return { message: match[1] ?? '', diff: match[2] ?? '' }
}

const fileCache = new WeakMap<ConversationMessage, DiffFile[]>()

/** The changes a finished edit made. Empty for everything else. */
export function getChangedFiles(message: ConversationMessage): DiffFile[] {
  const cached = fileCache.get(message)
  if (cached) return cached
  const files = parseChangedFiles(message)
  fileCache.set(message, files)
  return files
}

function parseChangedFiles({ metadata }: ConversationMessage): DiffFile[] {
  const { toolName, toolResult, toolStatus } = metadata ?? {}
  if (!toolName || !isFileMutationTool(toolName) || (toolStatus && toolStatus !== 'completed')) return []
  const args = asRecord(metadata?.toolArgs)
  const path = formatPath(args?.path)
  if (canonicalToolId(toolName) === 'patchFile') {
    return typeof args?.patch === 'string' ? parseUnifiedDiff(args.patch, path ?? undefined) : []
  }
  // The result does not repeat the content of a new file.
  if (path && typeof args?.content === 'string' && typeof toolResult === 'string' && /^Wrote \d+ bytes to new file /.test(toolResult)) {
    return parseUnifiedDiff(createUnifiedDiff({ oldPath: null, newPath: path, oldText: '', newText: args.content }), path)
  }
  const result = asRecord(toolResult)
  const diff = parseEmbeddedDiff(toolResult)?.diff ?? (typeof result?.diff === 'string' ? result.diff : null)
  return diff ? parseUnifiedDiff(diff, path ?? undefined) : []
}

/** Sum of the changes, for a heading. */
function describeChangedFiles(files: readonly DiffFile[]): string {
  const additions = files.reduce((total, file) => total + file.additions, 0)
  const removals = files.reduce((total, file) => total + file.removals, 0)
  const [first] = files
  const verb = files.length > 1 || !first ? 'Edited' : { added: 'Created', deleted: 'Deleted', renamed: 'Renamed', modified: 'Edited' }[first.status]
  return `${verb} ${files.length === 1 ? first!.path : `${files.length} files`} (+${additions} -${removals})`
}

function getToolActionVerb(toolName: string): string {
  switch (canonicalToolId(toolName)) {
    case 'read':
    case 'readTaskOutput':
    case 'read-mcp-resource':
    case 'get-mcp-prompt':
      return 'Explored'
    case 'glob':
    case 'grep':
    case 'webFetch':
    case 'webSearch':
      return 'Explored'
    case 'write':
    case 'edit':
    case 'patchFile':
    case 'writeMemory':
    case 'deleteMemory':
    case 'add-mcp-server':
    case 'remove-mcp-server':
    case 'toggle-mcp-server':
      return 'Edited'
    case 'findTools':
    case 'listTasks':
    case 'getTaskStatus':
    case 'waitForTasks':
    case 'list-mcp-resources':
    case 'list-mcp-resource-templates':
    case 'list-mcp-tools':
    case 'list-mcp-servers':
    case 'list-mcp-prompts':
      return 'Explored'
    case 'bash':
    case 'slashCommand':
    case 'workflow':
    case 'call-mcp-tool':
      return 'Ran'
    case 'activateSkill':
      return 'Activated'
    case 'spawnAgent':
    case 'runAgents':
    case 'startTeam':
      return 'Delegated'
    case 'sendMessage':
    case 'messageTeam':
      return 'Messaged'
    case 'cancelTask':
      return 'Canceled'
    default:
      return 'Used'
  }
}

function getExploredDetail(toolName: string, args: Record<string, unknown> | null): string | null {
  switch (canonicalToolId(toolName)) {
    case 'read':
      return `Read ${formatPath(args?.path) ?? 'file'}`
    case 'readTaskOutput':
      return `Read ${asString(args?.taskId) ?? 'task output'}`
    case 'read-mcp-resource':
      return `Read ${asString(args?.uri) ?? 'resource'}`
    case 'glob':
      return `Matched ${asString(args?.pattern) ?? 'files'}`
    case 'grep':
      return `Searched ${asString(args?.pattern) ?? 'files'}`
    case 'webFetch':
      return `Read ${asString(args?.url) ?? 'web page'}`
    case 'webSearch':
      return `Searched the web for ${asString(args?.query) ?? 'something'}`
    case 'findTools':
      return `Looked up tools ${describeToolLookup(args) ?? ''}`.trim()
    case 'listTasks':
      return 'Listed tasks'
    case 'getTaskStatus':
      return `Checked ${asString(args?.taskId) ?? 'task'}`
    case 'waitForTasks':
      return Array.isArray(args?.taskIds) ? `Waited for ${args.taskIds.length} tasks` : 'Waited for tasks'
    case 'get-mcp-prompt':
      return `Read MCP prompt ${asString(args?.name) ?? 'prompt'}`
    case 'list-mcp-resources':
      return 'Listed MCP resources'
    case 'list-mcp-resource-templates':
      return 'Listed MCP resource templates'
    case 'list-mcp-tools':
      return 'Listed MCP tools'
    case 'list-mcp-servers':
      return 'Listed MCP servers'
    case 'list-mcp-prompts':
      return 'Listed MCP prompts'
    default:
      return null
  }
}

function extractSkillDirectory(output: unknown): string | null {
  if (typeof output !== 'string') {
    return null
  }

  const match = output.match(/^Skill directory:\s*(.+)$/m)
  return formatPath(match?.[1])
}

/**
 * Render a structured status block for a tool message in the REPL.
 * Normal mode uses this for the compact bullet/tree presentation.
 */
/**
 * Prepend the model's stated reason for the call. The assistant message it was
 * taken from is hidden by the panel, so this is the only place the user sees
 * it — it goes first, above any detail the tool itself reports.
 */
function withPreamble(
  presentation: ToolMessagePresentation,
  preamble: string | undefined,
): ToolMessagePresentation {
  const text = preamble?.trim()
  if (!text) {
    return presentation
  }
  return {
    ...presentation,
    detailLines: [{ text: `  └ ${text}` }, ...presentation.detailLines],
  }
}

export function formatToolMessagePresentation(
  message: ConversationMessage,
  animationFrame = 0,
): ToolMessagePresentation {
  const preamble = message.metadata?.toolPreamble
  const toolName = message.metadata?.toolName ?? 'tool'
  const toolStatus = formatToolStatus(message.metadata?.toolStatus) ?? 'done'
  const args = asRecord(message.metadata?.toolArgs)

  if (toolStatus === 'done') {
    const files = getChangedFiles(message)
    if (files.length > 0) {
      return withPreamble({ indicator: null, heading: describeChangedFiles(files), detailLines: [], files }, preamble)
    }
  }

  const summary = summarizeToolEvent({
    toolName,
    status: message.metadata?.toolStatus,
    args: message.metadata?.toolArgs,
    result: message.metadata?.toolResult,
    artifactPath: message.metadata?.toolArtifactPath,
  })

  const detail = summary.detail ?? summary.headline ?? toolName
  const action = getToolActionVerb(toolName)
  const exploredDetail = action === 'Explored' ? getExploredDetail(toolName, args) : null
  if (toolName === 'activateSkill') {
    const skillDirectory = extractSkillDirectory(message.metadata?.toolResult)
    return withPreamble(
      {
        indicator: toolStatus === 'running' ? getRunningIndicator(animationFrame) : null,
        heading: summary.headline,
        detailLines: skillDirectory ? [{ text: `  └ ${skillDirectory}` }] : [],
      },
      preamble,
    )
  }

  if (toolStatus === 'failed') {
    return withPreamble(
      {
        indicator: null,
        heading: summary.detail ? `${summary.headline} ${summary.detail}` : summary.headline,
        detailLines: summary.note ? [{ text: `  └ ${summary.note}` }] : [],
      },
      preamble,
    )
  }

  if (toolStatus === 'cancelled') {
    // A cancelled tool must not render identically to a completed one: mark
    // the heading so it stays visible (and ungrouped) in the conversation.
    return withPreamble(
      {
        indicator: null,
        heading: `${action === 'Explored' ? 'Explored' : `${action} ${detail}`} (cancelled)`,
        detailLines: exploredDetail ? [{ text: `  └ ${exploredDetail}` }] : [],
      },
      preamble,
    )
  }

  return withPreamble(
    {
      indicator: toolStatus === 'running' ? getRunningIndicator(animationFrame) : null,
      heading: action === 'Explored' ? 'Explored' : `${action} ${detail}`,
      detailLines: exploredDetail ? [{ text: `  └ ${exploredDetail}` }] : [],
    },
    preamble,
  )
}

/**
 * Compatibility helper for tests and any callers that only need the first line.
 */
export function formatToolMessageLine(
  message: ConversationMessage,
  animationFrame = 0,
): { indicator: string | null; text: string } {
  const presentation = formatToolMessagePresentation(message, animationFrame)
  return {
    indicator: presentation.indicator,
    text: `• ${presentation.heading}`,
  }
}
