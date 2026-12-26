import { MouseButton, TextAttributes, type ScrollBoxRenderable } from '@opentui/core'
import { memo, useEffect, useMemo, useState, type RefObject } from 'react'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { inferFiletype } from '../../lib/change-diff'
import { isRecord } from '../../session/jsonl'
import { Markdown } from '../Markdown'
import { getRolePresentation, layout, theme } from '../theme'
import { HoverClipboardBox } from '../components/HoverClipboardBox'
import {
  formatToolMessagePresentation,
  parseEmbeddedDiff,
  previewTokenFg,
  toolMessageRunningFrames,
  toolMessageRunningIntervalMs,
  type ToolMessagePresentation,
  type ToolMessagePresentationLine,
  type DiffPreviewSegment,
} from './tool-message-line'
import { formatActivitySummary, formatToolTranscript, shellExitCode } from './tool-transcript'

/**
 * Presentation cache keyed on message identity. The animation frame only
 * affects the spinner of running messages, so completed/failed messages are
 * cached with frame 0 and never recomputed while their object identity is
 * stable. This avoids re-running formatToolMessagePresentation for every
 * grouped message on every spinner frame and every grouping pass.
 */
const toolPresentationCache = new WeakMap<
  ConversationMessage,
  { frame: number; presentation: ToolMessagePresentation }
>()

function getToolMessagePresentation(
  message: ConversationMessage,
  animationFrame = 0,
): ToolMessagePresentation {
  const frame = message.metadata?.toolStatus === 'started' ? animationFrame : 0
  const cached = toolPresentationCache.get(message)
  if (cached && cached.frame === frame) {
    return cached.presentation
  }
  const presentation = formatToolMessagePresentation(message, frame)
  toolPresentationCache.set(message, { frame, presentation })
  return presentation
}

export interface ConversationPanelProps {
  messages: ConversationMessage[]
  scrollboxRef: RefObject<ScrollBoxRenderable | null>
  isLightTheme?: boolean
  activeThemeId?: string
  transcriptMode?: boolean
  showThinking?: boolean
  onClipboardError?: (error: Error) => void
}

const timestampFormatter = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

function formatTimestamp(value: string): string {
  return timestampFormatter.format(new Date(value))
}

export interface ParsedAssistantReasoning {
  reasoning: string
  response: string
}

export function parseAssistantReasoning(content: string, reasoningText?: string): ParsedAssistantReasoning | null {
  if (!content.startsWith('Reasoning:\n')) {
    return null
  }

  const body = content.slice('Reasoning:\n'.length)
  // A summary can contain multiple paragraphs. Only legacy transcripts
  // without a matching metadata prefix need the first-blank-line heuristic.
  const saved = reasoningText?.trim()
  if (saved && (body === saved || body.startsWith(`${saved}\n\n`))) {
    return { reasoning: saved, response: body.slice(saved.length).replace(/^\n+/, '') }
  }
  const separator = body.search(/\n{2,}/)
  const reasoning = (separator >= 0 ? body.slice(0, separator) : body).trim()
  const response = separator >= 0 ? body.slice(separator).replace(/^\n+/, '') : ''

  if (!reasoning) {
    return null
  }

  return { reasoning, response }
}

const reasoningCache = new WeakMap<ConversationMessage, ParsedAssistantReasoning>()

function getAssistantReasoning(message: ConversationMessage): ParsedAssistantReasoning | null {
  if (message.role !== 'assistant' || !message.content.startsWith('Reasoning:\n')) return null
  const cached = reasoningCache.get(message)
  if (cached) return cached
  const parsed = parseAssistantReasoning(message.content, message.metadata?.reasoningText)
  if (parsed) reasoningCache.set(message, parsed)
  return parsed
}

export function shouldRenderMessageTimestamp(message: ConversationMessage, reasoning = getAssistantReasoning(message)): boolean {
  return message.role !== 'user' && reasoning === null
}

function getToolDiff(message: ConversationMessage): { diff: string; filetype?: string } | null {
  const toolName = message.metadata?.toolName
  const args = isRecord(message.metadata?.toolArgs) ? message.metadata.toolArgs : null
  const result = isRecord(message.metadata?.toolResult) ? message.metadata.toolResult : null
  const embeddedDiff = parseEmbeddedDiff(message.metadata?.toolResult)
  const diff =
    toolName === 'patchFile' && typeof args?.patch === 'string'
      ? args.patch
      : embeddedDiff?.diff ?? (typeof result?.diff === 'string' ? result.diff : null)

  if (!diff?.trim()) {
    return null
  }

  const path = typeof args?.path === 'string' ? args.path : undefined
  return { diff, filetype: inferFiletype(path) }
}

function ToolDiffView({ diff, filetype }: { diff: string; filetype?: string }) {
  const height = Math.min(18, Math.max(6, diff.split(/\r?\n/).length + 1))

  return (
    <box marginTop={1} width="100%" height={height}>
      <diff
        diff={diff}
        view="unified"
        filetype={filetype}
        showLineNumbers
        wrapMode="none"
        addedBg={theme.successBg}
        removedBg={theme.errorBg}
        addedSignColor={theme.diffAddedFg}
        removedSignColor={theme.diffRemovedFg}
        lineNumberFg={theme.diffLineNumberFg}
        width="100%"
        height="100%"
      />
    </box>
  )
}

function ReasoningSummary({ content, tokens, hasResponse }: { content: string; tokens?: number; hasResponse: boolean }) {
  const [expanded, setExpanded] = useState(false)
  // Codex often sends just a bold heading. Show short summaries in full
  // without requiring a click or reserving a second row for a heading.
  const firstLine = content.split('\n', 1)[0]!.trim()
  const title = firstLine.replace(/^#{1,6}\s+/, '').replace(/^\*\*(.+)\*\*$/, '$1')
  const expandable = content.includes('\n') || title.length > 80
  const label = tokens === undefined ? 'Reasoning summary' : 'Summary'
  const usage = tokens === undefined ? '' : ` · ${tokens.toLocaleString()} reasoning token${tokens === 1 ? '' : 's'}`

  if (!expandable) {
    return (
      <text selectable fg={theme.mutedFg}>
        <span fg={theme.reasoningFg}>{label}</span>
        <span fg={theme.assistantFg}>{` · ${title}`}</span>
        {usage}
      </text>
    )
  }

  return (
    <box flexDirection="column">
      <box
        onMouseDown={(event) => {
          if (event.button !== MouseButton.LEFT) return
          event.preventDefault()
          setExpanded((current) => !current)
        }}
      >
        <text selectable={false} fg={theme.mutedFg} wrapMode="none" truncate>
          <span fg={theme.reasoningFg}>{`${expanded ? '▾' : '▸'} ${label}`}</span>
          {expanded ? null : <span fg={theme.assistantFg}>{` · ${title}`}</span>}
          {usage}
        </text>
      </box>
      {expanded ? (
        <box paddingLeft={2} marginBottom={hasResponse ? 1 : 0}>
          <Markdown content={content} textColor={theme.assistantFg} strongColor={theme.headingFg} />
        </box>
      ) : null}
    </box>
  )
}

function splitLeadingWord(value: string): { leading: string; rest: string } {
  const match = value.match(/^(\S+)(.*)$/)
  return {
    leading: match?.[1] ?? value,
    rest: match?.[2] ?? '',
  }
}

type ToolStatus = NonNullable<ConversationMessage['metadata']>['toolStatus']

function getToolStatusColor(status: ToolStatus): string {
  switch (status) {
    case 'completed':
      return theme.successFg
    case 'failed':
      return theme.errorFg
    case 'cancelled':
      return theme.warningFg
    case 'started':
      return theme.headerAccent
    default:
      return theme.statusFg
  }
}

function stripLeadingBullet(value: string): string {
  return value.replace(/^•\s*/, '')
}

function ToolHeading({
  heading,
  status,
}: {
  heading: string
  status: ToolStatus
}) {
  const bulletColor = getToolStatusColor(status)
  const normalizedHeading = stripLeadingBullet(heading)

  if (heading === 'Explored') {
    return (
      <text selectable>
        <span fg={bulletColor}>• </span>
        <span fg={theme.userFg}>{normalizedHeading}</span>
      </text>
    )
  }

  const { leading, rest } = splitLeadingWord(normalizedHeading)
  return (
    <text selectable>
      <span fg={bulletColor}>• </span>
      <span fg={theme.toolFg}>{leading}</span>
      <span fg={theme.mutedFg}>{rest}</span>
    </text>
  )
}

function ToolNormalDetailLine({ text }: { text: string }) {
  const match = text.match(/^(\s*└\s+)(\S+)(.*)$/)
  if (!match) {
    return (
      <text selectable>
        <span fg={theme.statusFg} attributes={TextAttributes.DIM}>{text}</span>
      </text>
    )
  }

  return (
    <text selectable>
      <span fg={theme.userFg}>{match[1]}</span>
      <span fg={theme.toolFg}>{match[2]}</span>
      <span fg={theme.mutedFg}>{match[3]}</span>
    </text>
  )
}

/**
 * Resolve a segment's foreground: syntax tokens map through the theme at
 * render time, everything else inherits the line's diff color. Kept outside
 * the component so snapshot tests can assert the split without rendering.
 */
export function resolvePreviewSegmentFg(
  segment: DiffPreviewSegment,
  lineFg: string,
): string | undefined {
  if (!segment.tokenKind) {
    return undefined
  }
  return previewTokenFg(segment.tokenKind, theme) ?? lineFg
}

function ToolDetailLine({ line }: { line: ToolMessagePresentationLine }) {
  if (line.kind === 'normal') {
    return (
      <box width="100%">
        <ToolNormalDetailLine text={line.text} />
      </box>
    )
  }

  const isAdded = line.kind === 'added'
  const isRemoved = line.kind === 'removed'
  const backgroundColor = isAdded ? theme.successBg : isRemoved ? theme.errorBg : undefined
  const color = isAdded ? theme.diffAddedFg : isRemoved ? theme.diffRemovedFg : theme.statusFg

  // Segmented rows render the line-number/marker prefix in diff fg and tint
  // only code tokens; marker-only tint (no segments) keeps today's look.
  const segments = line.segments
  if (!segments || segments.length === 0) {
    return (
      <box width="100%" backgroundColor={backgroundColor}>
        <text
          selectable
          fg={color}
          attributes={line.kind === 'context' ? TextAttributes.DIM : undefined}
        >
          {line.text}
        </text>
      </box>
    )
  }

  return (
    <box width="100%" backgroundColor={backgroundColor}>
      <text
        selectable
        fg={color}
        attributes={line.kind === 'context' ? TextAttributes.DIM : undefined}
      >
        {segments.map((segment, index) => {
          const fg = resolvePreviewSegmentFg(segment, color)
          return fg ? (
            <span key={index} fg={fg}>{segment.text}</span>
          ) : (
            <span key={index}>{segment.text}</span>
          )
        })}
      </text>
    </box>
  )
}

interface ConversationMessageItemProps {
  message: ConversationMessage
  isLightTheme: boolean
  activeThemeId: string
  transcriptMode: boolean
  showThinking: boolean
  toolMessageAnimationFrame: number
  onClipboardError?: (error: Error) => void
}

type ConversationRenderItem =
  | { type: 'message'; message: ConversationMessage }
  | { type: 'tool-group'; messages: ConversationMessage[]; thoughts: number }

function canGroupTool(message: ConversationMessage): boolean {
  if (message.role !== 'tool' || message.metadata?.toolStatus !== 'completed' || shellExitCode(message)) {
    return false
  }
  // Keep inline change previews visible.
  return getToolMessagePresentation(message).detailLines.every((line) => line.kind === 'normal')
}

/**
 * Ids of assistant messages that a tool call has already absorbed as its
 * preamble. They stay in the transcript so replay still sees exactly what the
 * model wrote, but rendering them here as well would print the same sentence
 * twice — once as prose, once under the tool line.
 */
function collectAbsorbedPreambleIds(messages: readonly ConversationMessage[]): Set<string> {
  const absorbed = new Set<string>()
  for (const message of messages) {
    const sourceId = message.metadata?.toolPreambleSourceId
    if (message.role === 'tool' && sourceId) {
      absorbed.add(sourceId)
    }
  }
  return absorbed
}

export function groupConversationRenderItems(
  messages: readonly ConversationMessage[],
  transcriptMode: boolean,
  showThinking = false,
): ConversationRenderItem[] {
  const items: ConversationRenderItem[] = []
  const absorbed = transcriptMode ? null : collectAbsorbedPreambleIds(messages)
  let pendingThoughts = 0

  for (const message of messages) {
    if (message.role === 'assistant') {
      if (absorbed?.has(message.id)) continue
      const reasoning = !showThinking && getAssistantReasoning(message)
      if (reasoning && !reasoning.response.trim()) {
        pendingThoughts++
        continue
      }
    }

    if (!transcriptMode && canGroupTool(message)) {
      const previous = items.at(-1)
      if (previous?.type === 'tool-group') {
        previous.messages.push(message)
        previous.thoughts += pendingThoughts
      } else {
        items.push({ type: 'tool-group', messages: [message], thoughts: pendingThoughts })
      }
    } else {
      items.push({ type: 'message', message })
    }
    pendingThoughts = 0
  }

  return items
}

function ExpandedTool({ message, indicator }: { message: ConversationMessage; indicator?: string | null }) {
  const { heading, output } = formatToolTranscript(message)
  const status = message.metadata?.toolStatus
  const artifactPath = message.metadata?.toolArtifactPath
  const diff = status === 'completed' ? getToolDiff(message) : null
  const exitCode = shellExitCode(message)
  const problem = exitCode ? `Exit ${exitCode}` : status === 'failed' ? 'Failed' : status === 'cancelled' ? 'Cancelled' : null

  return (
    <box
      flexDirection="column"
      paddingX={layout.panelPaddingX}
      paddingY={layout.messagePaddingY}
      backgroundColor={theme.codeBlockBg}
      border={['left']}
      borderColor={problem ? theme.errorFg : theme.bodyBorder}
    >
      <text selectable fg={theme.headingFg}>
        {indicator ? <span fg={theme.headerAccent}>{`${indicator} `}</span> : null}
        {heading}
      </text>
      {output || problem || artifactPath ? (
        <box flexDirection="column" marginTop={1}>
          {output && output !== problem ? <text selectable fg={theme.mutedFg}>{output}</text> : null}
          {problem ? <text selectable fg={status === 'cancelled' ? theme.warningFg : theme.errorFg}>{problem}</text> : null}
          {artifactPath ? <text selectable fg={theme.mutedFg}>{`Full output · ${artifactPath}`}</text> : null}
        </box>
      ) : null}
      {diff ? <ToolDiffView diff={diff.diff} filetype={diff.filetype} /> : null}
    </box>
  )
}

interface ToolMessageGroupProps {
  messages: ConversationMessage[]
  thoughts: number
  activeThemeId: string
}

const ToolMessageGroup = memo(function ToolMessageGroup({ messages, thoughts }: ToolMessageGroupProps) {
  const [expanded, setExpanded] = useState(false)
  return (
    <box flexDirection="column" gap={layout.sectionGap}>
      <box
        paddingX={layout.messagePaddingX}
        onMouseDown={(event) => {
          if (event.button !== MouseButton.LEFT) return
          event.preventDefault()
          setExpanded((current) => !current)
        }}
      >
        <text selectable={false} fg={theme.mutedFg}>
          {`${expanded ? '−' : '+'} ${formatActivitySummary(messages, thoughts)}`}
        </text>
      </box>
      {expanded ? messages.map((message) => <ExpandedTool key={message.id} message={message} />) : null}
    </box>
  )
}, (previous, next) =>
  previous.activeThemeId === next.activeThemeId &&
  previous.thoughts === next.thoughts &&
  (previous.messages === next.messages || (
    previous.messages.length === next.messages.length &&
    previous.messages.every((message, index) => message === next.messages[index])
  )),
)

const ConversationMessageItem = memo(function ConversationMessageItem({
  message,
  transcriptMode,
  showThinking,
  toolMessageAnimationFrame,
  onClipboardError,
}: ConversationMessageItemProps) {
  const isToolMessage = message.role === 'tool'
  const presentation = getRolePresentation(message.role, theme)
  const isUser = message.role === 'user'
  if (isToolMessage) {
    const toolPresentation = getToolMessagePresentation(message, toolMessageAnimationFrame)
    if (transcriptMode) {
      return <ExpandedTool message={message} indicator={toolPresentation.indicator} />
    }

    const exitCode = shellExitCode(message)
    return (
      <box
        flexDirection="column"
        gap={0}
        paddingX={layout.messagePaddingX}
        paddingY={0}
      >
        <box flexDirection="row" gap={toolPresentation.indicator ? 1 : 0}>
          {toolPresentation.indicator ? (
            <text selectable fg={getToolStatusColor(message.metadata?.toolStatus)} attributes={TextAttributes.BOLD}>
              {toolPresentation.indicator}
            </text>
          ) : null}
          <ToolHeading
            heading={exitCode ? `Exit ${exitCode} · ${toolPresentation.heading}` : toolPresentation.heading}
            status={exitCode ? 'failed' : message.metadata?.toolStatus}
          />
        </box>
        {toolPresentation.detailLines.map((line, index) => (
          <ToolDetailLine key={`${line.kind}-${index}-${line.text}`} line={line} />
        ))}
      </box>
    )
  }

  const { agentReport, reportTitle } = message.metadata ?? {}
  if (agentReport && reportTitle && !transcriptMode) {
    // Gambit sums the result up in its reply; Ctrl+O shows it in full.
    const failed = agentReport === 'failed'
    return (
      <box flexDirection="row" gap={1} paddingX={layout.messagePaddingX}>
        <text fg={failed ? theme.errorFg : theme.successFg}>{failed ? '✗' : '✓'}</text>
        <text selectable fg={theme.statusFg}>{`${reportTitle} ${failed ? 'failed' : 'finished'}`}</text>
      </box>
    )
  }

  const reasoning = getAssistantReasoning(message)
  const response = reasoning?.response ?? message.content
  const renderTimestamp = shouldRenderMessageTimestamp(message, reasoning)
  const attachments = message.metadata?.attachments ?? []
  const content = showThinking ? message.content : response
  const clipboardContent = attachments.length > 0
    ? [content, ...attachments.map((attachment) => `[Image: ${attachment.name}]`)].filter(Boolean).join('\n')
    : content

  return (
    <HoverClipboardBox
      content={clipboardContent}
      onCopyError={onClipboardError}
      flexDirection="column"
      alignItems="flex-start"
      border={isUser ? ['left'] : undefined}
      borderColor={isUser ? theme.headerAccent : undefined}
      backgroundColor={isUser ? theme.userBg : undefined}
      paddingX={isUser ? layout.panelPaddingX : layout.messagePaddingX}
      paddingY={isUser ? layout.messagePaddingY : 0}
    >
      <box flexDirection="column" gap={0}>
        {attachments.map((attachment) => (
          <text key={attachment.id} selectable fg={theme.headerAccent} attributes={TextAttributes.DIM}>
            {`▧ ${attachment.name}`}
          </text>
        ))}
        {showThinking && reasoning ? (
          <ReasoningSummary
            content={reasoning.reasoning}
            tokens={message.metadata?.reasoningTokens}
            hasResponse={Boolean(response.trim())}
          />
        ) : null}
        {response ? (
          <Markdown
            content={response}
            textColor={presentation.textColor}
            strongColor={message.role === 'assistant' ? theme.responseStrongFg : presentation.textColor}
          />
        ) : null}
      </box>
      {renderTimestamp ? (
        <box marginTop={1}>
          <text selectable fg={theme.statusFg} attributes={TextAttributes.DIM}>
            {formatTimestamp(message.timestamp)}
          </text>
        </box>
      ) : null}
    </HoverClipboardBox>
  )
}, areConversationMessageItemPropsEqual)

function areConversationMessageItemPropsEqual(
  previous: ConversationMessageItemProps,
  next: ConversationMessageItemProps,
): boolean {
  if (
    previous.message !== next.message ||
    previous.isLightTheme !== next.isLightTheme ||
    previous.activeThemeId !== next.activeThemeId ||
    previous.transcriptMode !== next.transcriptMode ||
    previous.showThinking !== next.showThinking ||
    previous.onClipboardError !== next.onClipboardError
  ) {
    return false
  }

  return !(
    next.message.role === 'tool' &&
    next.message.metadata?.toolStatus === 'started' &&
    previous.toolMessageAnimationFrame !== next.toolMessageAnimationFrame
  )
}

export function ConversationPanel({
  messages,
  scrollboxRef,
  isLightTheme = false,
  activeThemeId = "",
  transcriptMode = false,
  showThinking = false,
  onClipboardError,
}: ConversationPanelProps) {
  const [toolMessageAnimationFrame, setToolMessageAnimationFrame] = useState(0)
  const visibleMessages = useMemo(() => messages.filter((message) => !message.hidden), [messages])
  const renderItems = useMemo(
    () => groupConversationRenderItems(visibleMessages, transcriptMode, showThinking),
    [transcriptMode, visibleMessages, showThinking],
  )
  const hasRunningToolMessage = messages.some(
    (message) => message.role === 'tool' && message.metadata?.toolStatus === 'started',
  )

  useEffect(() => {
    if (!hasRunningToolMessage) {
      setToolMessageAnimationFrame(0)
      return
    }

    setToolMessageAnimationFrame(0)
    const intervalId = setInterval(() => {
      setToolMessageAnimationFrame((current) => (current + 1) % toolMessageRunningFrames.length)
    }, toolMessageRunningIntervalMs)

    return () => {
      clearInterval(intervalId)
    }
  }, [hasRunningToolMessage])

  return (
    <scrollbox
      ref={scrollboxRef}
      scrollY
      stickyScroll
      stickyStart="bottom"
      style={{
        rootOptions: {
          flexGrow: 1,
          flexShrink: 1,
          minHeight: 0,
          backgroundColor: theme.background,
        },
        contentOptions: {
          flexDirection: 'column',
          gap: layout.sectionGap,
          paddingY: layout.messagePaddingY,
          backgroundColor: theme.background,
        },
      }}
    >
      {renderItems.map((item) => {
        if (item.type === 'tool-group' && item.messages.length > 1) {
          return (
            <ToolMessageGroup
              key={`tool-group-${item.messages[0]!.id}`}
              messages={item.messages}
              thoughts={item.thoughts}
              activeThemeId={activeThemeId}
            />
          )
        }
        const message = item.type === 'message' ? item.message : item.messages[0]!
        return (
          <ConversationMessageItem
            key={message.id}
            message={message}
            isLightTheme={isLightTheme}
            activeThemeId={activeThemeId}
            transcriptMode={transcriptMode}
            showThinking={showThinking}
            toolMessageAnimationFrame={toolMessageAnimationFrame}
            onClipboardError={onClipboardError}
          />
        )
      })}
    </scrollbox>
  )
}
