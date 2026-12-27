import { MouseButton, TextAttributes, type ScrollBoxRenderable } from '@opentui/core'
import { createContext, memo, useContext, useEffect, useMemo, useRef, useState, type RefObject } from 'react'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { Markdown } from '../Markdown'
import { getRolePresentation, layout, theme } from '../theme'
import { isTodoUpdate, parseTodos } from '../../lib/todos'
import type { ImageAttachment } from '../../lib/image-attachments'
import { DiffPreview } from '../components/DiffView'
import { HoverClipboardBox } from '../components/HoverClipboardBox'
import { describeImage, ImagePreview } from '../components/ImagePreview'
import { useVisibleItems } from '../components/useVisibleItems'
import { splitAttachedFiles } from '../../lib/attached-files'
import { ContextPanel } from './ContextPanel'
import { TodoList } from './TodoList'
import {
  formatToolMessagePresentation,
  getChangedFiles,
  toolMessageRunningFrames,
  toolMessageRunningIntervalMs,
  type ToolMessagePresentation,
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
  /** Show images of a message in full size. */
  onOpenImages?: (images: readonly ImageAttachment[], index: number) => void
}

const timeFormatter = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const dayFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

export function formatTimestamp(value: string, now = new Date()): string {
  const date = new Date(value)
  const time = timeFormatter.format(date)
  return date.toDateString() === now.toDateString() ? time : `${dayFormatter.format(date)}, ${time}`
}

/** Longer messages of the user are folded, so that a pasted log does not fill the screen. */
const FOLD_ABOVE_LINES = 14
const FOLD_ABOVE_CHARS = 1_600
const FOLDED_LINES = 8

/** The start of a long message, and how much of it is left out. */
export function foldMessage(content: string): { shown: string; hiddenLines: number } | null {
  const lines = content.split('\n')
  if (lines.length <= FOLD_ABOVE_LINES && content.length <= FOLD_ABOVE_CHARS) return null
  const shown = lines.slice(0, FOLDED_LINES).join('\n').slice(0, FOLD_ABOVE_CHARS / 2)
  return { shown, hiddenLines: Math.max(1, lines.length - shown.split('\n').length) }
}

/** What the user has opened, by key. An item can go out of view and come back. */
const ExpandedContext = createContext<Set<string>>(new Set())

function useExpanded(key: string): [boolean, () => void] {
  const opened = useContext(ExpandedContext)
  const [expanded, setExpanded] = useState(() => opened.has(key))
  const toggle = () => {
    if (expanded) opened.delete(key)
    else opened.add(key)
    setExpanded(!expanded)
  }
  return [expanded, toggle]
}

function UserText({ id, content: message, transcriptMode }: { id: string; content: string; transcriptMode: boolean }) {
  const [expanded, toggle] = useExpanded(`text-${id}`)
  const { text: content, files } = useMemo(() => (transcriptMode ? { text: message, files: [] } : splitAttachedFiles(message)), [message, transcriptMode])
  const folded = useMemo(() => (transcriptMode ? null : foldMessage(content)), [content, transcriptMode])
  // Shown as typed: a log or code would be mangled when read as Markdown.
  return (
    <box flexDirection="column">
      <text selectable fg={theme.userFg} content={folded && !expanded ? folded.shown : content} />
      {folded ? (
        <box
          onMouseDown={(event) => {
            if (event.button !== MouseButton.LEFT) return
            event.preventDefault()
            toggle()
          }}
        >
          <text selectable={false} fg={theme.mutedFg} content={expanded ? '▴ show less' : `▾ ${folded.hiddenLines} more line${folded.hiddenLines === 1 ? '' : 's'}`} />
        </box>
      ) : null}
      {files.length > 0 ? <text fg={theme.mutedFg} content={`+ ${files.join(', ')}`} /> : null}
    </box>
  )
}

const IMAGE_WIDTH = 44
const IMAGE_HEIGHT = 11

function MessageImages({ images, onOpen }: { images: readonly ImageAttachment[]; onOpen?: ConversationPanelProps['onOpenImages'] }) {
  return (
    <box flexDirection="row" flexWrap="wrap" gap={2} marginTop={1}>
      {images.map((image, index) => (
        <box key={image.id} flexDirection="column">
          <ImagePreview image={image} maxWidth={IMAGE_WIDTH} maxHeight={IMAGE_HEIGHT} onPress={onOpen && (() => onOpen(images, index))} />
          <text wrapMode="none">
            <span fg={theme.headerAccent}>{image.marker ?? image.name}</span>
            <span fg={theme.mutedFg}>{` ${describeImage(image)}${onOpen ? ' · click to enlarge' : ''}`}</span>
          </text>
        </box>
      ))}
    </box>
  )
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

/** Changed lines shown for an edit; Ctrl+O and the diff viewer have the rest. */
const PREVIEW_ROWS = 14
const TRANSCRIPT_ROWS = 80
const MORE_CHANGES_HINT = 'Ctrl+G shows all changes'

function ReasoningSummary({ id, content, tokens, hasResponse }: { id: string; content: string; tokens?: number; hasResponse: boolean }) {
  const [expanded, toggle] = useExpanded(`reasoning-${id}`)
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
          toggle()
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

interface ConversationMessageItemProps {
  message: ConversationMessage
  isLightTheme: boolean
  activeThemeId: string
  transcriptMode: boolean
  showThinking: boolean
  toolMessageAnimationFrame: number
  /** Whether the answer ends here, and with it the time is shown. */
  isLastOfTurn: boolean
  onClipboardError?: (error: Error) => void
  onOpenImages?: ConversationPanelProps['onOpenImages']
}

type ConversationRenderItem =
  | { type: 'message'; message: ConversationMessage }
  | { type: 'tool-group'; messages: ConversationMessage[]; thoughts: number }

function canGroupTool(message: ConversationMessage): boolean {
  if (message.role !== 'tool' || message.metadata?.toolStatus !== 'completed' || shellExitCode(message)) {
    return false
  }
  // Keep inline change previews visible.
  return !getToolMessagePresentation(message).files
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
    // The list itself is always in view, next to or below the conversation.
    if (!transcriptMode && isTodoUpdate(message) && message.metadata?.toolStatus !== 'failed') continue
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

/** Whether an answer is over because nothing more of it follows. */
function endsTurn(next: ConversationRenderItem | undefined): boolean {
  return !next || (next.type === 'message' && next.message.role === 'user')
}

function ExpandedTool({ message, indicator }: { message: ConversationMessage; indicator?: string | null }) {
  const { heading, output } = formatToolTranscript(message)
  const status = message.metadata?.toolStatus
  const artifactPath = message.metadata?.toolArtifactPath
  const files = getChangedFiles(message)
  const exitCode = shellExitCode(message)
  const todos = isTodoUpdate(message) ? parseTodos((message.metadata?.toolArgs as { todos?: unknown } | undefined)?.todos) : []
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
      {todos.length > 0 ? <TodoList todos={todos} maxRows={Infinity} /> : null}
      {files.length > 0 ? (
        <box marginTop={1} width="100%">
          <DiffPreview files={files} maxRows={TRANSCRIPT_ROWS} context={3} hint={MORE_CHANGES_HINT} />
        </box>
      ) : null}
    </box>
  )
}

interface ToolMessageGroupProps {
  messages: ConversationMessage[]
  thoughts: number
  activeThemeId: string
}

const ToolMessageGroup = memo(function ToolMessageGroup({ messages, thoughts }: ToolMessageGroupProps) {
  const [expanded, toggle] = useExpanded(`group-${messages[0]!.id}`)
  return (
    <box flexDirection="column" gap={layout.sectionGap}>
      <box
        paddingX={layout.messagePaddingX}
        onMouseDown={(event) => {
          if (event.button !== MouseButton.LEFT) return
          event.preventDefault()
          toggle()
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
  isLastOfTurn,
  onClipboardError,
  onOpenImages,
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
          <ToolNormalDetailLine key={`${index}-${line.text}`} text={line.text} />
        ))}
        {toolPresentation.files ? (
          <DiffPreview files={toolPresentation.files} maxRows={PREVIEW_ROWS} hint={MORE_CHANGES_HINT} />
        ) : null}
      </box>
    )
  }

  const { agentReport, reportTitle } = message.metadata ?? {}
  if (agentReport === 'message' && reportTitle && !transcriptMode) {
    // The first paragraph only tells the model who it is from.
    const [, ...said] = message.content.split('\n\n')
    return (
      <box flexDirection="row" gap={1} paddingX={layout.messagePaddingX}>
        <text flexShrink={0} fg={theme.infoFg} attributes={TextAttributes.BOLD}>{`${reportTitle}:`}</text>
        <text flexShrink={1} selectable fg={theme.assistantFg}>{said.join('\n\n')}</text>
      </box>
    )
  }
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

  if (message.metadata?.contextBreakdown) {
    return (
      <box paddingX={layout.messagePaddingX}>
        <ContextPanel breakdown={message.metadata.contextBreakdown} />
      </box>
    )
  }

  const reasoning = getAssistantReasoning(message)
  const response = reasoning?.response ?? message.content
  const renderTimestamp = isLastOfTurn && shouldRenderMessageTimestamp(message, reasoning)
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
        {showThinking && reasoning ? (
          <ReasoningSummary
            id={message.id}
            content={reasoning.reasoning}
            tokens={message.metadata?.reasoningTokens}
            hasResponse={Boolean(response.trim())}
          />
        ) : null}
        {isUser && message.metadata?.sentBy ? <text selectable={false} fg={theme.infoFg}>{message.metadata.sentBy}</text> : null}
        {isUser && response ? <UserText id={message.id} content={response} transcriptMode={transcriptMode} /> : null}
        {!isUser && response ? (
          <Markdown
            content={response}
            textColor={presentation.textColor}
            strongColor={message.role === 'assistant' ? theme.responseStrongFg : presentation.textColor}
          />
        ) : null}
        {attachments.length > 0 ? <MessageImages images={attachments} onOpen={onOpenImages} /> : null}
      </box>
      {renderTimestamp ? <text selectable={false} fg={theme.statusFg} content={formatTimestamp(message.timestamp)} /> : null}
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
    previous.isLastOfTurn !== next.isLastOfTurn ||
    previous.onClipboardError !== next.onClipboardError ||
    previous.onOpenImages !== next.onOpenImages
  ) {
    return false
  }

  return !(
    next.message.role === 'tool' &&
    next.message.metadata?.toolStatus === 'started' &&
    previous.toolMessageAnimationFrame !== next.toolMessageAnimationFrame
  )
}

function getItemKey(item: ConversationRenderItem): string {
  if (item.type === 'message') return item.message.id
  return item.messages.length > 1 ? `tool-group-${item.messages[0]!.id}` : item.messages[0]!.id
}

const estimatedLines = new WeakMap<ConversationMessage, { columns: number; rows: number }>()

/** Only a guess, until the message has been on screen. */
function estimateItemRows(item: ConversationRenderItem, columns: number): number {
  if (item.type === 'tool-group') return 1
  const { message } = item
  const cached = estimatedLines.get(message)
  if (cached?.columns === columns) return cached.rows
  const width = Math.max(20, columns - 2 * layout.messagePaddingX)
  let rows = 0
  for (const line of message.content.split('\n')) rows += Math.max(1, Math.ceil(line.length / width))
  if (message.role === 'user') rows = Math.min(rows, FOLD_ABOVE_LINES) + 2 * layout.messagePaddingY
  // An edit, which shows its changes.
  if (message.role === 'tool' && !canGroupTool(message) && message.metadata?.toolStatus === 'completed') rows += PREVIEW_ROWS
  estimatedLines.set(message, { columns, rows })
  return rows
}

export const ConversationPanel = memo(function ConversationPanel({
  messages,
  scrollboxRef,
  isLightTheme = false,
  activeThemeId = "",
  transcriptMode = false,
  showThinking = false,
  onClipboardError,
  onOpenImages,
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

  const visible = useVisibleItems({
    scrollboxRef,
    items: renderItems,
    getKey: getItemKey,
    estimateRows: estimateItemRows,
    gap: layout.sectionGap,
    layoutKey: `${transcriptMode} ${showThinking}`,
  })
  const opened = useRef(new Set<string>())

  return (
    <ExpandedContext.Provider value={opened.current}>
      <scrollbox
        ref={scrollboxRef}
        scrollY
        stickyScroll
        stickyStart="bottom"
        scrollbarOptions={{ trackOptions: { foregroundColor: theme.statusFg, backgroundColor: theme.panel } }}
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
        {visible.rowsAbove > 0 ? <box key="above" height={visible.rowsAbove} flexShrink={0} /> : null}
        {renderItems.slice(visible.start, visible.end).map((item, offset) => {
          const key = getItemKey(item)
          const message = item.type === 'message' ? item.message : item.messages[0]!
          return (
            <box key={key} ref={(node) => visible.setNode(key, node)} flexDirection="column" flexShrink={0}>
              {item.type === 'tool-group' && item.messages.length > 1 ? (
                <ToolMessageGroup messages={item.messages} thoughts={item.thoughts} activeThemeId={activeThemeId} />
              ) : (
                <ConversationMessageItem
                  message={message}
                  isLightTheme={isLightTheme}
                  activeThemeId={activeThemeId}
                  transcriptMode={transcriptMode}
                  showThinking={showThinking}
                  toolMessageAnimationFrame={toolMessageAnimationFrame}
                  isLastOfTurn={endsTurn(renderItems[visible.start + offset + 1])}
                  onClipboardError={onClipboardError}
                  onOpenImages={onOpenImages}
                />
              )}
            </box>
          )
        })}
        {visible.rowsBelow > 0 ? <box key="below" height={visible.rowsBelow} flexShrink={0} /> : null}
      </scrollbox>
    </ExpandedContext.Provider>
  )
})
