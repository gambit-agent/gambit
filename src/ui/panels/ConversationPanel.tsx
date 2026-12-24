import { MouseButton, TextAttributes, type ScrollBoxRenderable } from '@opentui/core'
import { memo, useEffect, useMemo, useState, type RefObject } from 'react'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { inferFiletype } from '../../lib/change-diff'
import { Markdown } from '../Markdown'
import { getRolePresentation, layout, theme } from '../theme'
import { HoverClipboardBox } from '../components/HoverClipboardBox'
import {
  formatToolMessagePresentation,
  previewTokenFg,
  toolMessageRunningFrames,
  toolMessageRunningIntervalMs,
  type ToolMessagePresentation,
  type ToolMessagePresentationLine,
  type DiffPreviewSegment,
} from './tool-message-line'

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

const timestampLabels: Record<ConversationMessage['role'], string> = {
  system: 'System',
  user: 'Sent',
  assistant: 'Responded',
  tool: 'Tool event',
}

function formatTimestamp(value: string): string {
  return timestampFormatter.format(new Date(value))
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function parseEmbeddedDiff(value: unknown): { message: string; diff: string } | null {
  if (typeof value !== 'string') {
    return null
  }

  const match = value.match(/^(.*?)\n\nDiff:\n```diff\n([\s\S]*?)\n```\s*$/)
  if (!match) {
    return null
  }

  return { message: match[1] ?? '', diff: match[2] ?? '' }
}

function getToolResultMessage(value: unknown): unknown {
  const embeddedDiff = parseEmbeddedDiff(value)
  if (embeddedDiff) {
    return embeddedDiff.message
  }

  const record = asRecord(value)
  return typeof record?.message === 'string' ? record.message : value
}

function formatToolDetail(label: string, value: unknown, maxLength = 500): string | null {
  if (value === undefined || value === null) {
    return null
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  const truncated = text.length > maxLength ? `${text.slice(0, maxLength)}…` : text
  return `${label}: ${truncated}`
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

function getAssistantReasoning(message: ConversationMessage): ParsedAssistantReasoning | null {
  return message.role === 'assistant' ? parseAssistantReasoning(message.content, message.metadata?.reasoningText) : null
}

export function shouldRenderMessageTimestamp(message: ConversationMessage, reasoning = getAssistantReasoning(message)): boolean {
  return reasoning === null
}

function getToolDiff(message: ConversationMessage): { diff: string; filetype?: string } | null {
  const toolName = message.metadata?.toolName
  const args = asRecord(message.metadata?.toolArgs)
  const result = asRecord(message.metadata?.toolResult)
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
      <span fg={theme.statusFg} attributes={TextAttributes.DIM}>{rest}</span>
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
      <span fg={theme.statusFg} attributes={TextAttributes.DIM}>{match[3]}</span>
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
  toolMessageAnimationFrame: number
  onClipboardError?: (error: Error) => void
}

interface ToolMessageGroupProps {
  messages: ConversationMessage[]
  toolMessageAnimationFrame: number
}

type ConversationRenderItem =
  | { type: 'message'; message: ConversationMessage }
  | { type: 'tool-group'; messages: ConversationMessage[] }

function canGroupToolPresentation(message: ConversationMessage): boolean {
  const toolStatus = message.metadata?.toolStatus
  // Failed and cancelled tools must stay visible on their own line instead of
  // being folded invisibly into an "Explored" group.
  if (message.role !== 'tool' || toolStatus === 'failed' || toolStatus === 'cancelled') {
    return false
  }

  const presentation = getToolMessagePresentation(message)
  return presentation.heading === 'Explored' && presentation.detailLines.every((line) => line.kind === 'normal')
}

function getToolGroupKey(message: ConversationMessage): string | null {
  if (!canGroupToolPresentation(message)) {
    return null
  }

  return getToolMessagePresentation(message).heading
}

// Keyed by the first message only so appending to a group does not remount it.
function getToolGroupRenderKey(messages: readonly ConversationMessage[]): string {
  return `tool-group-${messages[0]?.id ?? 'empty'}`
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
): ConversationRenderItem[] {
  // Transcript mode is the escape hatch for seeing the raw conversation, so it
  // shows preamble messages in place rather than folded into the tool line.
  if (transcriptMode) {
    return messages.map((message) => ({ type: 'message', message }))
  }

  const items: ConversationRenderItem[] = []
  const absorbedPreambleIds = collectAbsorbedPreambleIds(messages)

  for (const message of messages) {
    if (message.role === 'assistant' && absorbedPreambleIds.has(message.id)) {
      continue
    }

    const groupKey = getToolGroupKey(message)
    const previous = items.at(-1)

    if (groupKey && previous?.type === 'tool-group') {
      const previousMessage = previous.messages.at(-1)
      if (previousMessage && getToolGroupKey(previousMessage) === groupKey) {
        previous.messages.push(message)
        continue
      }
    }

    if (groupKey) {
      items.push({ type: 'tool-group', messages: [message] })
    } else {
      items.push({ type: 'message', message })
    }
  }

  return items
}

const ToolMessageGroup = memo(function ToolMessageGroup({ messages, toolMessageAnimationFrame }: ToolMessageGroupProps) {
  const latestMessage = messages[messages.length - 1]
  if (!latestMessage) {
    return null
  }

  const latestPresentation = getToolMessagePresentation(latestMessage, toolMessageAnimationFrame)
  const detailLines = messages.flatMap((message) =>
    getToolMessagePresentation(message, toolMessageAnimationFrame).detailLines,
  )

  return (
    <box
      flexDirection="column"
      gap={0}
      paddingX={layout.messagePaddingX}
      paddingY={0}
    >
      <box flexDirection="row" gap={latestPresentation.indicator ? 1 : 0}>
        {latestPresentation.indicator ? (
          <text selectable fg={getToolStatusColor(latestMessage.metadata?.toolStatus)} attributes={TextAttributes.BOLD}>
            {latestPresentation.indicator}
          </text>
        ) : null}
        <ToolHeading heading={latestPresentation.heading} status={latestMessage.metadata?.toolStatus} />
      </box>
      {detailLines.map((line, index) => (
        <ToolDetailLine key={`${line.kind}-${index}-${line.text}`} line={line} />
      ))}
    </box>
  )
}, areToolMessageGroupPropsEqual)

function areToolMessageGroupPropsEqual(
  previous: ToolMessageGroupProps,
  next: ToolMessageGroupProps,
): boolean {
  if (previous.messages !== next.messages) {
    if (previous.messages.length !== next.messages.length) {
      return false
    }
    for (let index = 0; index < previous.messages.length; index += 1) {
      if (previous.messages[index] !== next.messages[index]) {
        return false
      }
    }
  }

  // Animation frames only matter while a grouped message is still running.
  const hasRunningMessage = next.messages.some(
    (message) => message.metadata?.toolStatus === 'started',
  )
  return !(hasRunningMessage && previous.toolMessageAnimationFrame !== next.toolMessageAnimationFrame)
}

const ConversationMessageItem = memo(function ConversationMessageItem({
  message,
  transcriptMode,
  toolMessageAnimationFrame,
  onClipboardError,
}: ConversationMessageItemProps) {
  const isToolMessage = message.role === 'tool'
  const presentation = getRolePresentation(message.role, theme)
  const isUser = message.role === 'user'
  const assistantReasoning = getAssistantReasoning(message)
  const hasAssistantResponse = Boolean(assistantReasoning?.response.trim())
  const renderTimestamp = shouldRenderMessageTimestamp(message, assistantReasoning)
  const attachments = message.metadata?.attachments ?? []
  const clipboardContent = attachments.length > 0
    ? [message.content, ...attachments.map((attachment) => `[Image: ${attachment.name}]`)].filter(Boolean).join('\n')
    : message.content

  if (isToolMessage) {
    const toolPresentation = getToolMessagePresentation(message, toolMessageAnimationFrame)
    const toolLine = { indicator: toolPresentation.indicator, text: `• ${toolPresentation.heading}` }
    const toolDiff = message.metadata?.toolStatus === 'completed' ? getToolDiff(message) : null

    if (transcriptMode) {
      const argsDetail = formatToolDetail('Args', message.metadata?.toolArgs)
      const resultDetail = formatToolDetail('Result', getToolResultMessage(message.metadata?.toolResult))
      const artifactPath = message.metadata?.toolArtifactPath

      return (
        <box
          flexDirection="column"
          paddingX={layout.messagePaddingX}
          paddingY={1}
          gap={0}
          style={{
            border: ['left'],
            borderColor: theme.toolFg,
            paddingLeft: 2,
          }}
        >
          <box flexDirection="row" gap={1}>
            {toolLine.indicator ? (
              <text selectable fg={getToolStatusColor(message.metadata?.toolStatus)} attributes={TextAttributes.BOLD}>
                {toolLine.indicator}
              </text>
            ) : null}
            <text selectable fg={theme.toolFg} attributes={TextAttributes.BOLD}>
              {toolLine.text}
            </text>
          </box>
          {argsDetail ? (
            <text selectable fg={theme.statusFg} attributes={TextAttributes.DIM}>
              {argsDetail}
            </text>
          ) : null}
          {resultDetail ? (
            <text selectable fg={theme.statusFg}>
              {resultDetail}
            </text>
          ) : null}
          {artifactPath ? (
            <text selectable fg={theme.statusFg} attributes={TextAttributes.DIM}>
              {`Path: ${artifactPath}`}
            </text>
          ) : null}
          {toolDiff ? <ToolDiffView diff={toolDiff.diff} filetype={toolDiff.filetype} /> : null}
        </box>
      )
    }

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
          <ToolHeading heading={toolPresentation.heading} status={message.metadata?.toolStatus} />
        </box>
        {toolPresentation.detailLines.map((line, index) => (
          <ToolDetailLine key={`${line.kind}-${index}-${line.text}`} line={line} />
        ))}
      </box>
    )
  }

  return (
    <HoverClipboardBox
      content={clipboardContent}
      onCopyError={onClipboardError}
      flexDirection="column"
      alignItems={isUser ? 'flex-end' : 'flex-start'}
      paddingX={layout.messagePaddingX}
      paddingY={1}
    >
      <box flexDirection="column" gap={0}>
        {attachments.map((attachment) => (
          <text key={attachment.id} selectable fg={theme.headerAccent} attributes={TextAttributes.DIM}>
            {`▧ ${attachment.name}`}
          </text>
        ))}
        {assistantReasoning ? (
          <>
            <ReasoningSummary
              content={assistantReasoning.reasoning}
              tokens={message.metadata?.reasoningTokens}
              hasResponse={hasAssistantResponse}
            />
            {hasAssistantResponse ? (
              <Markdown
                content={assistantReasoning.response}
                textColor={presentation.textColor}
                strongColor={theme.responseStrongFg}
              />
            ) : null}
          </>
        ) : (
          <Markdown
            content={message.content}
            textColor={presentation.textColor}
            strongColor={message.role === 'assistant' ? theme.responseStrongFg : presentation.textColor}
          />
        )}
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
  onClipboardError,
}: ConversationPanelProps) {
  const [toolMessageAnimationFrame, setToolMessageAnimationFrame] = useState(0)
  const visibleMessages = useMemo(() => messages.filter((message) => !message.hidden), [messages])
  const renderItems = useMemo(
    () => groupConversationRenderItems(visibleMessages, transcriptMode),
    [transcriptMode, visibleMessages],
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
          gap: 0,
          paddingY: 1,
          backgroundColor: theme.background,
        },
      }}
    >
      {renderItems.map((item) =>
        item.type === 'tool-group' ? (
          <ToolMessageGroup
            key={getToolGroupRenderKey(item.messages)}
            messages={item.messages}
            toolMessageAnimationFrame={toolMessageAnimationFrame}
          />
        ) : (
          <ConversationMessageItem
            key={item.message.id}
            message={item.message}
            isLightTheme={isLightTheme}
            activeThemeId={activeThemeId}
            transcriptMode={transcriptMode}
            toolMessageAnimationFrame={toolMessageAnimationFrame}
            onClipboardError={onClipboardError}
          />
        ),
      )}
    </scrollbox>
  )
}
