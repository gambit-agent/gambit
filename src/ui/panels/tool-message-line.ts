import type { ConversationMessage } from '../../conversation/conversation-types'
import { inferFiletype } from '../../lib/change-diff'
import { summarizeToolEvent } from '../../lib/toolSummaries'
import { canonicalToolId, isFileMutationTool } from '../../tools/tool-aliases'

/** Spinner characters shown while a tool call is in the "started" state. */
export const toolMessageRunningFrames = ['-', '\\', '|', '/'] as const

/** Interval (ms) between spinner frame updates. */
export const toolMessageRunningIntervalMs = 120

type ToolMessageLineKind = 'normal' | 'context' | 'added' | 'removed'

interface DiffPreviewRow {
  lineNumber: number
  kind: Extract<ToolMessageLineKind, 'context' | 'added' | 'removed'>
  content: string
}

interface DiffFilePreview {
  path: string
  additions: number
  removals: number
  rows: DiffPreviewRow[]
}

export type DiffPreviewTokenKind = 'string' | 'comment' | 'number'

export interface DiffPreviewSegment {
  text: string
  /**
   * Syntax token kind for a code span. Absent means the span inherits the
   * line's diff color (prefix/marker tint or plain diff fg). The renderer
   * maps this to a theme foreground at render time so theme switches apply
   * without rebuilding the presentation model.
   */
  tokenKind?: DiffPreviewTokenKind
}

export interface ToolMessagePresentationLine {
  text: string
  kind: ToolMessageLineKind
  /**
   * Optional structured rendering of `text`: prefix (line number + marker)
   * stays in diff fg while code spans carry per-token syntax colors.
   * `text` remains the plain-text fallback for grouping, tests, clipboard.
   */
  segments?: DiffPreviewSegment[]
  /** OpenTUI filetype used to tokenize this row, if any. */
  filetype?: string
}

export interface ToolMessagePresentation {
  indicator: string | null
  heading: string
  detailLines: ToolMessagePresentationLine[]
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

function normalizeDiffPath(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed || trimmed === '/dev/null') {
    return null
  }
  return trimmed.replace(/^[ab]\//, '').replace(/\\/g, '/')
}

function parseHunkHeader(line: string): { oldLine: number; newLine: number } | null {
  const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
  if (!match) {
    return null
  }

  return {
    oldLine: Number.parseInt(match[1] ?? '1', 10),
    newLine: Number.parseInt(match[2] ?? '1', 10),
  }
}

function parseDiffPreviewFiles(diff: string, fallbackPath: string | null): DiffFilePreview[] {
  const files: DiffFilePreview[] = []
  let current: DiffFilePreview | null = null
  let oldLine: number | null = null
  let newLine: number | null = null

  const ensureCurrent = () => {
    if (!current) {
      current = { path: fallbackPath ?? 'file', additions: 0, removals: 0, rows: [] }
      files.push(current)
    }
    return current
  }

  for (const line of diff.split(/\r?\n/)) {
    const gitHeader = line.match(/^diff --git\s+a\/(.+?)\s+b\/(.+)$/)
    if (gitHeader) {
      current = {
        path: normalizeDiffPath(gitHeader[2] ?? '') ?? normalizeDiffPath(gitHeader[1] ?? '') ?? fallbackPath ?? 'file',
        additions: 0,
        removals: 0,
        rows: [],
      }
      files.push(current)
      oldLine = null
      newLine = null
      continue
    }

    if (line.startsWith('+++ ')) {
      const parsedPath = normalizeDiffPath(line.slice(4))
      if (parsedPath) {
        ensureCurrent().path = parsedPath
      }
      continue
    }

    const hunk = parseHunkHeader(line)
    if (hunk) {
      ensureCurrent()
      oldLine = hunk.oldLine
      newLine = hunk.newLine
      continue
    }

    if (!current || oldLine === null || newLine === null || line.startsWith('\\')) {
      continue
    }

    if (line.startsWith('+')) {
      current.additions += 1
      current.rows.push({ lineNumber: newLine, kind: 'added', content: line.slice(1) })
      newLine += 1
      continue
    }

    if (line.startsWith('-')) {
      current.removals += 1
      current.rows.push({ lineNumber: oldLine, kind: 'removed', content: line.slice(1) })
      oldLine += 1
      continue
    }

    if (line.startsWith(' ')) {
      current.rows.push({ lineNumber: newLine, kind: 'context', content: line.slice(1) })
      oldLine += 1
      newLine += 1
    }
  }

  return files.filter((file) => file.additions > 0 || file.removals > 0)
}

function selectPreviewRows(rows: readonly DiffPreviewRow[]): DiffPreviewRow[] {
  const firstChangeIndex = rows.findIndex((row) => row.kind !== 'context')
  if (firstChangeIndex < 0) {
    return []
  }

  let lastChangeIndex = firstChangeIndex
  while (lastChangeIndex + 1 < rows.length && rows[lastChangeIndex + 1]?.kind !== 'context') {
    lastChangeIndex += 1
  }

  const start = Math.max(0, firstChangeIndex - 1)
  const end = Math.min(rows.length, lastChangeIndex + 2)
  return rows.slice(start, end)
}

/**
 * Lightweight token splitting for the compact preview. This is intentionally
 * regex-based rather than tree-sitter: preview rows are single lines rendered
 * as plain <text> spans, so full async highlighting would be overkill. The
 * renderer splits each row's code content into string/comment/number runs and
 * leaves the rest to the diff fg — an approximation of the full <diff>
 * tree-sitter tint, not a replacement for it.
 */
interface PreviewToken {
  text: string
  kind: DiffPreviewTokenKind | 'plain'
}

/**
 * Comment syntax is not universal, so the rule is chosen per filetype rather
 * than unioned. One pattern carrying both `//` and `#` greys out CSS hex
 * colours and JS `#private` fields as comments, and greys the tail of any
 * shell line containing a `https://` URL.
 */
const SLASH_COMMENT_TOKEN_PATTERN =
  /('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\\n]|\\.)*`|\/\/[^\n]*|\/\*[\s\S]*?\*\/|\b\d[\d_]*(?:\.\d+)?\b)/g

const HASH_COMMENT_TOKEN_PATTERN =
  /('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\\n]|\\.)*`|#[^\n]*|\b\d[\d_]*(?:\.\d+)?\b)/g

/** Filetypes whose line comments start with `#` instead of `//`. */
const HASH_COMMENT_FILETYPES = new Set(['bash', 'python', 'yaml', 'toml'])

export function splitPreviewCodeTokens(content: string, filetype?: string): PreviewToken[] {
  const previewTokenPattern =
    filetype && HASH_COMMENT_FILETYPES.has(filetype)
      ? HASH_COMMENT_TOKEN_PATTERN
      : SLASH_COMMENT_TOKEN_PATTERN
  const tokens: PreviewToken[] = []
  let cursor = 0
  previewTokenPattern.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = previewTokenPattern.exec(content)) !== null) {
    const start = match.index
    if (start > cursor) {
      tokens.push({ text: content.slice(cursor, start), kind: 'plain' })
    }
    const text = match[0] ?? ''
    const kind: PreviewToken['kind'] =
      text.startsWith('//') || text.startsWith('#') || text.startsWith('/*')
        ? 'comment'
        : /^['"`]/.test(text)
          ? 'string'
          : /^\d/.test(text)
            ? 'number'
            : 'plain'
    tokens.push({ text, kind })
    cursor = start + text.length
  }
  if (cursor < content.length) {
    tokens.push({ text: content.slice(cursor), kind: 'plain' })
  }
  return tokens.filter((token) => token.text.length > 0)
}

/** Map a preview token kind to a theme foreground, mirroring code-block tints. */
export function previewTokenFg(
  kind: DiffPreviewTokenKind | 'plain',
  resolvedTheme: { codeBlockAccent: string; codeBlockFg: string; statusFg: string },
): string | undefined {
  switch (kind) {
    case 'string':
      return resolvedTheme.codeBlockAccent
    case 'comment':
      return resolvedTheme.statusFg
    case 'number':
      return resolvedTheme.codeBlockFg
    default:
      return undefined
  }
}

function buildLineSegments(prefix: string, content: string, filetype: string | undefined): DiffPreviewSegment[] {
  const segments: DiffPreviewSegment[] = [{ text: prefix }]
  if (!filetype) {
    if (content.length > 0) {
      segments.push({ text: content })
    }
    return segments
  }
  for (const token of splitPreviewCodeTokens(content, filetype)) {
    segments.push(
      token.kind === 'plain' ? { text: token.text } : { text: token.text, tokenKind: token.kind },
    )
  }
  return segments
}

function formatDiffRows(
  rows: readonly DiffPreviewRow[],
  filetype: string | undefined,
): ToolMessagePresentationLine[] {
  if (rows.length === 0) {
    return []
  }

  const lineNumberWidth = Math.max(2, ...rows.map((row) => String(row.lineNumber).length))
  return rows.map((row) => {
    const marker = row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '
    const prefix = `    ${String(row.lineNumber).padStart(lineNumberWidth, ' ')} ${marker}`
    return {
      kind: row.kind,
      text: `${prefix}${row.content}`,
      segments: buildLineSegments(prefix, row.content, filetype),
      ...(filetype ? { filetype } : {}),
    }
  })
}

function extractChangePreview(message: ConversationMessage): {
  heading: string
  lines: ToolMessagePresentationLine[]
} | null {
  const toolName = message.metadata?.toolName
  if (!toolName || !isFileMutationTool(toolName)) {
    return null
  }

  const args = asRecord(message.metadata?.toolArgs)
  const result = asRecord(message.metadata?.toolResult)
  const embeddedDiff = parseEmbeddedDiff(message.metadata?.toolResult)
  const fallbackPath = formatPath(args?.path)
  const diff =
    toolName === 'patchFile' && typeof args?.patch === 'string'
      ? args.patch
      : embeddedDiff?.diff ?? (typeof result?.diff === 'string' ? result.diff : null)

  if (!diff?.trim()) {
    return null
  }

  const files = parseDiffPreviewFiles(diff, fallbackPath)
  const additions = files.reduce((total, file) => total + file.additions, 0)
  const removals = files.reduce((total, file) => total + file.removals, 0)
  const firstFile = files[0]

  if (!firstFile) {
    return null
  }

  const target = files.length === 1 ? firstFile.path : `${files.length} files`
  const previewRows = selectPreviewRows(firstFile.rows)
  const filetype = inferFiletype(firstFile.path)

  return {
    heading: `Edited ${target} (+${additions} -${removals})`,
    lines: formatDiffRows(previewRows, filetype),
  }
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
      return 'Delegated'
    case 'sendMessage':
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
    detailLines: [{ text: `  └ ${text}`, kind: 'normal' }, ...presentation.detailLines],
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
    const changePreview = extractChangePreview(message)
    if (changePreview) {
      return withPreamble(
        {
          indicator: null,
          heading: changePreview.heading,
          detailLines: changePreview.lines,
        },
        preamble,
      )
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
        detailLines: skillDirectory ? [{ text: `  └ ${skillDirectory}`, kind: 'normal' }] : [],
      },
      preamble,
    )
  }

  if (toolStatus === 'failed') {
    return withPreamble(
      {
        indicator: null,
        heading: summary.detail ? `${summary.headline} ${summary.detail}` : summary.headline,
        detailLines: summary.note ? [{ text: `  └ ${summary.note}`, kind: 'normal' }] : [],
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
        detailLines: exploredDetail ? [{ text: `  └ ${exploredDetail}`, kind: 'normal' }] : [],
      },
      preamble,
    )
  }

  return withPreamble(
    {
      indicator: toolStatus === 'running' ? getRunningIndicator(animationFrame) : null,
      heading: action === 'Explored' ? 'Explored' : `${action} ${detail}`,
      detailLines: exploredDetail ? [{ text: `  └ ${exploredDetail}`, kind: 'normal' }] : [],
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
