import { TextAttributes, type ScrollBoxRenderable } from '@opentui/core'
import { useTerminalDimensions } from '@opentui/react'
import { useEffect, useState, type RefObject } from 'react'

import type { TaskRecord, TaskStatus } from '../../tasks/task-types'
import { ConversationPanel } from '../../ui/panels/ConversationPanel'
import { layout, theme } from '../../ui/theme'
import { useAgentTranscript } from '../hooks/useAgentTranscript'
import { formatTaskTitle, truncateTaskLine } from '../repl-format'
import type { ZoomTarget } from '../session-navigation'
import { getSessionRunStatus } from '../session-runs'
import { formatTaskElapsed, getStatusColor, getStatusGlyph, getTaskRowSummary } from '../task-activity-model'

const SPINNER_INTERVAL_MS = 120

export interface SessionZoomProps {
  target: ZoomTarget | null
  showThinking: boolean
  isLightTheme: boolean
  activeThemeId: string
  scrollboxRef: RefObject<ScrollBoxRenderable | null>
  onClipboardError: (error: Error) => void
}

export function SessionZoom({
  target,
  showThinking,
  isLightTheme,
  activeThemeId,
  scrollboxRef,
  onClipboardError,
}: SessionZoomProps) {
  const { width: terminalWidth, height: terminalHeight } = useTerminalDimensions()
  const taskForHook = target?.kind === 'task' ? target.activity.task : null
  const transcript = useAgentTranscript(taskForHook)
  const [tick, setTick] = useState(0)
  const isActive = taskForHook
    ? taskForHook.status === 'running' || taskForHook.status === 'pending'
    : Boolean(target?.kind === 'run' && target.run.running)

  useEffect(() => {
    if (!isActive || !target) return
    const timer = setInterval(() => {
      setTick((value) => value + 1)
    }, SPINNER_INTERVAL_MS)
    return () => {
      clearInterval(timer)
    }
  }, [isActive, target?.id])

  if (!target) return null

  const task: TaskRecord | null = target.kind === 'task' ? target.activity.task : null
  const run = target.kind === 'run' ? target.run : null
  const messages = run ? run.messages : transcript.messages
  const notice = run ? null : transcript.notice
  const status: TaskStatus = task ? task.status : getSessionRunStatus(run!)
  const label = run ? run.kind.toUpperCase() : 'AGENT'
  const title = formatTaskTitle(run ? run.title : (task?.title ?? ''))
  const statusText = `${getStatusGlyph(status, tick)} ${status.toUpperCase()}`
  const contentWidth = Math.max(20, terminalWidth - layout.screenPadding * 2)
  const heading = `← Main / ${label}  ${title}`
  const now = Date.now()
  const subtitle = task
    ? [
        typeof task.metadata?.agentRole === 'string' ? task.metadata.agentRole : null,
        task.id,
        task.finishedAt
          ? `ran ${formatTaskElapsed(task, now)}`
          : task.startedAt
            ? `started ${formatTaskElapsed(task, now)} ago`
            : 'not started',
        getTaskRowSummary(task),
      ]
        .filter(Boolean)
        .join(' · ')
    : `run · ${run!.messages.length} message${run!.messages.length === 1 ? '' : 's'}`

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={terminalWidth}
      height={terminalHeight}
      flexDirection="column"
      zIndex={50}
      paddingX={layout.screenPadding}
      backgroundColor={theme.background}
    >
      <box
        flexDirection="column"
        flexShrink={0}
        paddingBottom={0}
        border={['bottom']}
        style={{ borderColor: theme.bodyBorder }}
      >
        <box flexDirection="row" justifyContent="space-between" width="100%">
          <text
            fg={theme.headerAccent}
            attributes={TextAttributes.BOLD}
            content={truncateTaskLine(heading, Math.max(12, contentWidth - statusText.length - 2))}
          />
          <text fg={getStatusColor(status)} attributes={TextAttributes.BOLD} content={statusText} />
        </box>
        <text fg={theme.statusFg} content={truncateTaskLine(subtitle, contentWidth)} />
      </box>

      {notice && messages.length === 0 ? (
        <box flexGrow={1} flexShrink={1} minHeight={0} alignItems="center" justifyContent="center">
          <text fg={theme.mutedFg} content={notice} />
        </box>
      ) : (
        <box flexDirection="column" flexGrow={1} flexShrink={1} minHeight={0}>
          {notice ? (
            <text fg={theme.warningFg} content={truncateTaskLine(notice, contentWidth)} />
          ) : null}
          <ConversationPanel
            key={target.id}
            messages={messages}
            scrollboxRef={scrollboxRef}
            isLightTheme={isLightTheme}
            activeThemeId={activeThemeId}
            showThinking={showThinking}
            onClipboardError={onClipboardError}
          />
        </box>
      )}

      <box
        flexDirection="row"
        justifyContent="space-between"
        flexShrink={0}
        width="100%"
        border={['top']}
        style={{ borderColor: theme.bodyBorder }}
      >
        <text>
          <span fg={theme.headingFg} attributes={TextAttributes.BOLD}>Ctrl+B</span>
          <span fg={theme.statusFg}>{contentWidth >= 46 ? ' switch session  ' : ' switch  '}</span>
          <span fg={theme.headingFg} attributes={TextAttributes.BOLD}>Esc</span>
          <span fg={theme.statusFg}>{' back to Main'}</span>
        </text>
        {contentWidth >= 56 ? (
          <text fg={theme.statusFg} attributes={TextAttributes.DIM} content="PgUp PgDn scroll" />
        ) : null}
      </box>
    </box>
  )
}
