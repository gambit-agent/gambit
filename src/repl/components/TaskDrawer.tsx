import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { TextAttributes, type ScrollBoxRenderable } from '@opentui/core'

import type { TaskRecord, TaskStatus } from '../../tasks/task-types'
import { readTaskOutputTail } from '../../tasks/task-output'
import type { WorkflowAgentStatus, WorkflowSnapshot } from '../../workflows/workflow-display'
import { getPopupWidth, PopupOverlay } from '../../ui/components/PopupOverlay'
import { formatUsd } from '../../lib/usage-types'
import type { UsageTotals } from '../../session/usage-tracker'
import { theme } from '../../ui/theme'
import { readRawJsonlTailEntries } from '../../session/jsonl'
import { canOpenSession, type DrawerRow } from '../session-navigation'
import { getSessionRunStatus } from '../session-runs'
import { formatTaskTitle, truncateMiddle, truncateTaskLine } from '../repl-format'
import {
  activityFilters,
  countActivity,
  formatTaskElapsed,
  getStatusColor,
  getStatusGlyph,
  getTaskRowSummary,
  getTaskRowTitle,
  getWorkflowSnapshot,
  isCancellableTask,
  parseTranscriptEntry,
  renderProgressBar,
  summarizeWorkflowPhases,
  transcriptGlyphs,
  type ActivityFilter,
  type ActivityRow,
  type TranscriptLine,
} from '../task-activity-model'

const SPINNER_INTERVAL_MS = 120
const PREVIEW_REFRESH_MS = 1000
const OUTPUT_TAIL_BYTES = 32 * 1024
const KIND_COLUMN = 9
const DRAWER_SIZE = 'xxlarge' as const
const MAX_TRANSCRIPT_LINES = 8
const MAX_OUTPUT_LINES = 8
const MAX_EXPANDED_OUTPUT_LINES = 60
const MAX_SUBAGENTS = 6
const MAX_PHASES = 6

interface TaskPreview {
  taskId: string | null
  outputLines: string[]
  transcript: TranscriptLine[]
  error: string | null
}

const emptyPreview: TaskPreview = {
  taskId: null,
  outputLines: [],
  transcript: [],
  error: null,
}

function getTaskBodyHeight(terminalHeight: number, rowCount: number, hasGoal: boolean): number {
  // Panel chrome: border (2) + header (2) + footer (2) + scrim breathing room.
  const chrome = 10
  // The floor is set by the detail pane, not the list: a single workflow row
  // still has progress, phases, and subagents to show beside it.
  const desiredHeight = Math.min(34, Math.max(hasGoal ? 18 : 16, rowCount * 2 + 8))
  const maxHeight = Math.max(8, terminalHeight - chrome)
  return Math.min(desiredHeight, maxHeight)
}

function getWorkflowAgentStatusColor(status: WorkflowAgentStatus): string {
  switch (status) {
    case 'done':
      return theme.successFg
    case 'error':
      return theme.errorFg
    case 'running':
      return theme.headerAccent
    case 'queued':
      return theme.infoFg
    case 'skipped':
      return theme.warningFg
  }
}

function getWorkflowAgentGlyph(status: WorkflowAgentStatus, tick: number): string {
  switch (status) {
    case 'done':
      return '✓'
    case 'error':
      return '✗'
    case 'running':
      return getStatusGlyph('running', tick)
    case 'queued':
      return '○'
    case 'skipped':
      return '⊘'
  }
}

function getTranscriptColor(kind: TranscriptLine['kind']): string {
  switch (kind) {
    case 'call':
      return theme.infoFg
    case 'result':
      return theme.successFg
    case 'error':
      return theme.errorFg
    case 'reasoning':
      return theme.statusFg
    case 'assistant':
      return theme.headerAccent
    case 'prompt':
      return theme.userFg
    case 'event':
      return theme.statusFg
  }
}

function formatPreviewLines(text: string, maxLines: number, maxWidth: number): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => truncateTaskLine(line, maxWidth))
    .filter(Boolean)
    .slice(-maxLines)
}

async function readTranscriptLines(task: TaskRecord, maxLines: number, showThinking: boolean): Promise<TranscriptLine[]> {
  if (!task.transcriptPath) {
    return []
  }

  try {
    const entries = await readRawJsonlTailEntries<Record<string, unknown>>(task.transcriptPath, maxLines * 3)
    return entries
      .map((entry) => parseTranscriptEntry(entry))
      .filter((line): line is TranscriptLine => Boolean(line))
      .filter((line) => showThinking || line.kind !== 'reasoning')
      .slice(-maxLines)
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') {
      return []
    }
    throw error
  }
}

function previewSignature(preview: TaskPreview): string {
  return [
    preview.taskId ?? '',
    preview.error ?? '',
    preview.outputLines.join(' '),
    preview.transcript.map((line) => `${line.kind}${line.label}${line.detail}`).join(' '),
  ].join(' ')
}

// ---------------------------------------------------------------------------
// Shared bits
// ---------------------------------------------------------------------------

function Hint({ keyLabel, label, danger = false }: { keyLabel: string; label: string; danger?: boolean }) {
  return (
    <text>
      <span fg={danger ? theme.errorFg : theme.headingFg} attributes={TextAttributes.BOLD}>{keyLabel}</span>
      <span fg={theme.statusFg}>{` ${label}`}</span>
    </text>
  )
}

function SectionHeader({ label, width, hint }: { label: string; width: number; hint?: string }) {
  const hintText = hint ?? ''
  const ruleWidth = Math.max(0, width - label.length - hintText.length - 3)
  return (
    <text>
      <span fg={theme.statusFg} attributes={TextAttributes.BOLD}>{label}</span>
      <span fg={theme.bodyBorder}>{` ${'─'.repeat(ruleWidth)} `}</span>
      {hint ? <span fg={theme.statusFg}>{hint}</span> : null}
    </text>
  )
}

function GroupHeader({ label, count, width }: { label: string; count: number; width: number }) {
  const countText = String(count)
  const ruleWidth = Math.max(0, width - label.length - countText.length - 4)
  return (
    <box paddingLeft={1} paddingTop={1}>
      <text>
        <span fg={theme.statusFg} attributes={TextAttributes.BOLD}>{label}</span>
        <span fg={theme.bodyBorder}>{` ${'─'.repeat(ruleWidth)} `}</span>
        <span fg={theme.statusFg}>{countText}</span>
      </text>
    </box>
  )
}

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

function HeaderChips({ tasks, tick }: { tasks: readonly TaskRecord[]; tick: number }) {
  const counts = countActivity(tasks)

  return (
    <text>
      <span fg={theme.headerAccent}>{`${getStatusGlyph('running', tick)} ${counts.running} running`}</span>
      <span fg={theme.infoFg}>{`   ○ ${counts.pending} queued`}</span>
      <span fg={theme.successFg}>{`   ✓ ${counts.done} done`}</span>
      <span fg={theme.errorFg}>{`   ✗ ${counts.failed} failed`}</span>
    </text>
  )
}

function FilterTabs({ filter }: { filter: ActivityFilter }) {
  return (
    <text>
      {activityFilters.map((entry) =>
        entry === filter ? (
          <span key={entry} fg={theme.panel} bg={theme.headerAccent} attributes={TextAttributes.BOLD}>
            {` ${entry} `}
          </span>
        ) : (
          <span key={entry} fg={theme.statusFg}>{` ${entry} `}</span>
        ),
      )}
    </text>
  )
}

// ---------------------------------------------------------------------------
// List rows
// ---------------------------------------------------------------------------

function SessionRow({ row, selected, width, tick }: {
  row: Exclude<DrawerRow, { kind: 'task' }>
  selected: boolean
  width: number
  tick: number
}) {
  const run = row.kind === 'run' ? row.run : null
  const status: TaskStatus = run ? getSessionRunStatus(run) : 'completed'
  return (
    <box backgroundColor={selected ? theme.selectedBg : theme.background}>
      <text>
        <span fg={theme.headerAccent}>{selected ? '▌' : ' '}</span>
        <span fg={run ? getStatusColor(status) : theme.headerAccent}>{run ? ' ' + getStatusGlyph(status, tick) + ' ' : ' ← '}</span>
        <span fg={theme.statusFg}>{(run?.kind ?? 'main').toUpperCase().padEnd(KIND_COLUMN)}</span>
        <span fg={selected ? theme.selectedFg : theme.assistantFg} attributes={selected ? TextAttributes.BOLD : undefined}>
          {truncateTaskLine(run?.title ?? 'Main session', Math.max(6, width - KIND_COLUMN - 5))}
        </span>
      </text>
    </box>
  )
}

function TaskRow({
  row,
  selected,
  width,
  now,
  tick,
}: {
  row: ActivityRow
  selected: boolean
  width: number
  now: number
  tick: number
}) {
  const { task } = row
  const statusColor = getStatusColor(task.status)
  const elapsed = formatTaskElapsed(task, now)
  const glyph = getStatusGlyph(task.status, tick)
  const recent = row.group === 'recent'

  const indent = row.nested ? '  └' : ''
  const titleWidth = Math.max(6, width - KIND_COLUMN - elapsed.length - 6 - indent.length)
  const title = truncateTaskLine(formatTaskTitle(getTaskRowTitle(task)), titleWidth)

  const snapshot = getWorkflowSnapshot(task)
  const summary = getTaskRowSummary(task)
  const barWidth = Math.max(6, Math.min(18, width - 26))
  const bar = snapshot ? renderProgressBar(snapshot.doneCount, snapshot.agentCount, barWidth) : null

  return (
    <box
      flexDirection="column"
      paddingRight={1}
      backgroundColor={selected ? theme.selectedBg : theme.background}
    >
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text>
          <span fg={selected ? theme.headerAccent : statusColor}>{selected ? '▌' : ' '}</span>
          <span fg={theme.statusFg}>{indent}</span>
          <span fg={statusColor}>{` ${glyph} `}</span>
          <span fg={theme.statusFg}>{task.kind.toUpperCase().padEnd(KIND_COLUMN)}</span>
          <span
            fg={selected ? theme.selectedFg : recent ? theme.mutedFg : theme.assistantFg}
            attributes={selected ? TextAttributes.BOLD : undefined}
          >
            {title}
          </span>
        </text>
        <text fg={selected ? theme.headerAccent : theme.statusFg}>{elapsed}</text>
      </box>

      {bar && snapshot && snapshot.agentCount > 0 ? (
        <text>
          <span fg={selected ? theme.headerAccent : statusColor}>{selected ? '▌' : ' '}</span>
          <span>{'    '}</span>
          <span fg={statusColor}>{bar.filled}</span>
          <span fg={theme.bodyBorder}>{bar.track}</span>
          <span fg={theme.mutedFg}>
            {/* truncateTaskLine collapses whitespace, so the gap is added after it. */}
            {`  ${truncateTaskLine(
              `${snapshot.doneCount}/${snapshot.agentCount}${snapshot.runningCount ? ` · ${snapshot.runningCount} running` : ''}${snapshot.errorCount ? ` · ${snapshot.errorCount} failed` : ''}`,
              Math.max(4, width - barWidth - 8),
            )}`}
          </span>
        </text>
      ) : summary ? (
        <text>
          <span fg={selected ? theme.headerAccent : statusColor}>{selected ? '▌' : ' '}</span>
          <span>{'    '.padEnd(4 + indent.length)}</span>
          <span fg={task.error ? theme.errorFg : theme.mutedFg}>
            {truncateTaskLine(summary, Math.max(6, width - 7 - indent.length))}
          </span>
        </text>
      ) : null}
    </box>
  )
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

function WorkflowDetail({
  snapshot,
  width,
  tick,
}: {
  snapshot: WorkflowSnapshot
  width: number
  tick: number
}) {
  const phases = summarizeWorkflowPhases(snapshot).slice(-MAX_PHASES)
  const barWidth = Math.max(10, Math.min(26, width - 30))
  const bar = renderProgressBar(snapshot.doneCount, snapshot.agentCount, barWidth)
  const phaseLabelWidth = Math.min(18, Math.max(6, width - 24))

  return (
    <box flexDirection="column" gap={0}>
      <box marginTop={1}>
        <SectionHeader label="PROGRESS" width={width} />
      </box>
      <text>
        <span fg={theme.headerAccent}>{bar.filled}</span>
        <span fg={theme.bodyBorder}>{bar.track}</span>
        <span fg={theme.headingFg} attributes={TextAttributes.BOLD}>{`  ${snapshot.doneCount}`}</span>
        <span fg={theme.mutedFg}>{`/${snapshot.agentCount} agents`}</span>
        <span fg={theme.headerAccent}>{`   ${snapshot.runningCount} running`}</span>
        <span fg={snapshot.errorCount > 0 ? theme.errorFg : theme.mutedFg}>{`   ${snapshot.errorCount} failed`}</span>
      </text>

      {phases.length > 0 ? (
        <>
          <box marginTop={1}>
            <SectionHeader label="PHASES" width={width} />
          </box>
          {phases.map((phase) => {
            const color = phase.errors > 0
              ? theme.errorFg
              : phase.running > 0
                ? theme.headerAccent
                : phase.skipped > 0
                  ? theme.warningFg
                  : phase.complete
                    ? theme.successFg
                    : theme.infoFg
            const glyph = phase.errors > 0
              ? '✗'
              : phase.running > 0
                ? getStatusGlyph('running', tick)
                : phase.complete
                  ? '✓'
                  : '○'
            return (
              <text key={phase.phase}>
                <span fg={color}>{`${glyph} `}</span>
                <span fg={phase.complete ? theme.mutedFg : theme.assistantFg}>
                  {truncateTaskLine(phase.phase, phaseLabelWidth).padEnd(phaseLabelWidth)}
                </span>
                <span fg={color}>{` ${phase.done}/${phase.total}`}</span>
                <span fg={theme.mutedFg}>{phase.errors > 0 ? ` · ${phase.errors} failed` : ''}</span>
              </text>
            )
          })}
        </>
      ) : null}

      {snapshot.agents.length > 0 ? (
        <>
          <box marginTop={1}>
            <SectionHeader
              label="SUBAGENTS"
              width={width}
              hint={snapshot.agents.length > MAX_SUBAGENTS ? `${snapshot.agents.length} total` : undefined}
            />
          </box>
          {snapshot.agents.slice(-MAX_SUBAGENTS).map((agent) => (
            <text key={`${agent.id}-${agent.label}`}>
              <span fg={getWorkflowAgentStatusColor(agent.status)}>
                {`${getWorkflowAgentGlyph(agent.status, tick)} `}
              </span>
              <span fg={theme.statusFg}>{`#${String(agent.id).padStart(2, '0')} `}</span>
              <span fg={theme.mutedFg}>{(agent.phase ?? '').slice(0, 9).padEnd(10)}</span>
              <span
                fg={agent.status === 'queued' ? theme.statusFg : theme.assistantFg}
                attributes={agent.status === 'running' ? TextAttributes.BOLD : undefined}
              >
                {truncateTaskLine(
                  `${agent.label}${agent.resultPreview ? ` — ${agent.resultPreview}` : ''}`,
                  Math.max(8, width - 18),
                )}
              </span>
            </text>
          ))}
        </>
      ) : null}
    </box>
  )
}

function LiveSection({
  lines,
  width,
  title,
}: {
  lines: TranscriptLine[]
  width: number
  title: string
}) {
  if (lines.length === 0) {
    return null
  }

  return (
    <box flexDirection="column" gap={0}>
      <box marginTop={1}>
        <SectionHeader label={title} width={width} />
      </box>
      {lines.map((line, index) => (
        <text key={`${title}-${index}-${line.label}`}>
          <span fg={getTranscriptColor(line.kind)} attributes={TextAttributes.BOLD}>
            {`${transcriptGlyphs[line.kind]}  `}
          </span>
          <span fg={theme.statusFg}>{truncateTaskLine(line.label, 8).padEnd(9)}</span>
          <span fg={line.kind === 'reasoning' ? theme.mutedFg : theme.assistantFg}>
            {truncateTaskLine(line.detail, Math.max(8, width - 12))}
          </span>
        </text>
      ))}
    </box>
  )
}

function TaskDetail({
  task,
  preview,
  width,
  now,
  tick,
  outputExpanded,
  cost,
}: {
  task: TaskRecord
  preview: TaskPreview
  width: number
  now: number
  tick: number
  outputExpanded: boolean
  cost?: UsageTotals
}) {
  const snapshot = getWorkflowSnapshot(task)
  const statusColor = getStatusColor(task.status)
  const elapsed = formatTaskElapsed(task, now)
  // The status pill sits on the same header row, so a summary that only repeats
  // the status is as redundant here as it is in the list.
  const detailSummary = getTaskRowSummary(task)
  const subtitle = [
    task.kind,
    truncateMiddle(task.id, 18),
    task.kind === 'loop' && task.status === 'pending' ? `next run ${elapsed}` : task.finishedAt ? `ran ${elapsed}` : task.startedAt ? `started ${elapsed} ago` : 'not started',
    ...(snapshot ? [`${summarizeWorkflowPhases(snapshot).length} phases`, `${snapshot.agentCount} agents`] : []),
    ...(typeof task.metadata?.agentRole === 'string' ? [task.metadata.agentRole] : []),
    ...(cost?.costUsd ? [formatUsd(cost.costUsd, cost.isEstimated)] : []),
  ].join(' · ')

  return (
    <box flexDirection="column" gap={0}>
      <box flexDirection="row" justifyContent="space-between" width="100%">
        <text
          fg={theme.headingFg}
          attributes={TextAttributes.BOLD}
          content={truncateTaskLine(formatTaskTitle(getTaskRowTitle(task)), Math.max(10, width - 14))}
        />
        <text>
          <span fg={statusColor} attributes={TextAttributes.BOLD}>
            {`${getStatusGlyph(task.status, tick)} ${task.status.toUpperCase()}`}
          </span>
        </text>
      </box>
      <text fg={theme.statusFg} content={truncateTaskLine(subtitle, width)} />

      {task.error ? (
        <box marginTop={1}>
          <text fg={theme.errorFg} content={truncateTaskLine(task.error, width)} />
        </box>
      ) : detailSummary && !snapshot ? (
        <box marginTop={1}>
          <text fg={theme.mutedFg} content={truncateTaskLine(detailSummary, width)} />
        </box>
      ) : null}

      {snapshot && !outputExpanded ? <WorkflowDetail snapshot={snapshot} width={width} tick={tick} /> : null}

      {outputExpanded ? null : <LiveSection lines={preview.transcript} width={width} title="LIVE" />}

      {preview.outputLines.length > 0 ? (
        <>
          <box marginTop={1}>
            <SectionHeader
              label="OUTPUT"
              width={width}
              hint={outputExpanded ? 'o collapses' : undefined}
            />
          </box>
          {preview.outputLines.map((line, index) => (
            <text key={`output-${index}`} fg={theme.mutedFg} content={line} />
          ))}
        </>
      ) : outputExpanded ? (
        <>
          <box marginTop={1}>
            <SectionHeader label="OUTPUT" width={width} hint="o collapses" />
          </box>
          <text fg={theme.statusFg} content="No output captured for this task." />
        </>
      ) : null}

      {preview.error ? (
        <box marginTop={1}>
          <text fg={theme.errorFg} content={truncateTaskLine(preview.error, width)} />
        </box>
      ) : null}

      {task.outputPath || task.transcriptPath ? (
        <box marginTop={1} flexDirection="row" justifyContent="space-between" width="100%">
          <text
            fg={theme.statusFg}
            content={truncateMiddle(task.outputPath ?? task.transcriptPath ?? '', Math.max(10, width - 20))}
          />
          <text>
            <span fg={theme.headingFg} attributes={TextAttributes.BOLD}>o</span>
            <span fg={theme.statusFg}>{' output  '}</span>
            <span fg={theme.headingFg} attributes={TextAttributes.BOLD}>c</span>
            <span fg={theme.statusFg}>{' copy'}</span>
          </text>
        </box>
      ) : null}
    </box>
  )
}

function EmptyDetail({ goal, width, filtered }: { goal: string | null; width: number; filtered: boolean }) {
  return (
    <box flexDirection="column" gap={0}>
      <SectionHeader label={goal ? 'GOAL' : 'NOTHING SELECTED'} width={width} />
      <box marginTop={1}>
        <text
          fg={goal ? theme.assistantFg : theme.mutedFg}
          content={truncateTaskLine(
            goal ?? (filtered
              ? 'No task matches this filter. Press f to widen it, or / to change the search.'
              : 'Background work shows up here. Ask for a task to run in the background, or start a workflow.'),
            width,
          )}
        />
      </box>
    </box>
  )
}

// ---------------------------------------------------------------------------
// Drawer
// ---------------------------------------------------------------------------

export function TaskDrawer({
  showThinking = false,
  tasks,
  rows,
  selectedIndex,
  goal,
  filter,
  searchQuery,
  searchActive,
  detailFocused,
  outputExpanded,
  costs,
  terminalWidth,
  terminalHeight,
  onSearchChange,
  onClose,
}: {
  showThinking?: boolean
  tasks: TaskRecord[]
  rows: DrawerRow[]
  selectedIndex: number
  goal: string | null
  filter: ActivityFilter
  searchQuery: string
  searchActive: boolean
  detailFocused: boolean
  outputExpanded: boolean
  /** What agents have cost, by task. */
  costs?: ReadonlyMap<string, UsageTotals>
  terminalWidth: number
  terminalHeight: number
  onSearchChange: (value: string) => void
  onClose: () => void
}) {
  const listRef = useRef<ScrollBoxRenderable | null>(null)
  const selected = rows[selectedIndex]
  const selectedTask = selected?.kind === 'task' ? selected.activity.task : null
  useEffect(() => {
    const list = listRef.current
    if (!list || !selected) return
    if (!selectedIndex) list.scrollTo(0)
    else list.scrollChildIntoView('activity-' + selected.id)
  }, [selected?.id, selectedIndex, terminalWidth, terminalHeight])

  // Must match the overlay the drawer renders into: every column below is
  // measured against this, so guessing wider than the container silently wraps
  // the detail pane.
  const panelWidth = getPopupWidth(DRAWER_SIZE, terminalWidth)
  const innerWidth = Math.max(1, panelWidth - 2)
  const wide = innerWidth >= 90
  const bodyHeight = getTaskBodyHeight(terminalHeight, rows.length, Boolean(goal))
  const leftWidth = wide ? Math.min(64, Math.max(34, Math.floor(innerWidth * 0.42))) : innerWidth
  const leftPaneHeight = wide ? bodyHeight : Math.max(4, Math.floor(bodyHeight * 0.45))
  const detailPaneHeight = wide ? bodyHeight : Math.max(1, bodyHeight - leftPaneHeight - 1)
  const listWidth = Math.max(20, leftWidth - 3)
  // The goal block is a sibling of the list scrollbox, not a row inside it: it
  // gives back the column the scrollbar reserves but pays for its own left and
  // right padding. Truncating it to listWidth overflows by a character, which
  // wraps the goal onto a second line and clips the GOAL label out of the two
  // rows the pane budgets for it.
  const goalWidth = Math.max(10, (wide ? leftWidth - 2 : leftWidth) - 2)
  // The detail scrollbox reserves a column for its scrollbar; keep rules and the
  // right-aligned status pill clear of it.
  const detailWidth = wide ? Math.max(28, innerWidth - leftWidth - 6) : Math.max(24, innerWidth - 6)

  const [preview, setPreview] = useState<TaskPreview>(emptyPreview)
  const [tick, setTick] = useState(0)

  const hasRunning = tasks.some((task) => task.status === 'running') || rows.some((row) => row.kind === 'run' && row.run.running)
  useEffect(() => {
    if (!hasRunning) {
      return
    }
    const timer = setInterval(() => {
      setTick((value) => value + 1)
    }, SPINNER_INTERVAL_MS)
    return () => {
      clearInterval(timer)
    }
  }, [hasRunning])

  const outputLineLimit = outputExpanded ? MAX_EXPANDED_OUTPUT_LINES : MAX_OUTPUT_LINES
  const previewSignatureRef = useRef('')
  useEffect(() => {
    let cancelled = false

    // createTask always assigns an outputPath, so a record without either path
    // has nothing to tail — skip the store lookup and the stat entirely.
    if (!selectedTask || (!selectedTask.outputPath && !selectedTask.transcriptPath)) {
      previewSignatureRef.current = ''
      setPreview(emptyPreview)
      return
    }

    const load = async () => {
      try {
        const [output, transcript] = await Promise.all([
          readTaskOutputTail(selectedTask.id, OUTPUT_TAIL_BYTES),
          readTranscriptLines(selectedTask, MAX_TRANSCRIPT_LINES, showThinking),
        ])
        if (cancelled) {
          return
        }
        const next: TaskPreview = {
          taskId: selectedTask.id,
          outputLines: formatPreviewLines(output, outputLineLimit, detailWidth),
          transcript,
          error: null,
        }
        // The tail files are re-read on a timer; only re-render when they moved.
        const signature = previewSignature(next)
        if (signature === previewSignatureRef.current) {
          return
        }
        previewSignatureRef.current = signature
        setPreview(next)
      } catch (error) {
        if (cancelled) {
          return
        }
        const next: TaskPreview = {
          taskId: selectedTask.id,
          outputLines: [],
          transcript: [],
          error: error instanceof Error ? error.message : String(error),
        }
        previewSignatureRef.current = previewSignature(next)
        setPreview(next)
      }
    }

    void load()
    const refresh = selectedTask.status === 'running' || selectedTask.status === 'pending'
      ? setInterval(() => {
          void load()
        }, PREVIEW_REFRESH_MS)
      : null

    return () => {
      cancelled = true
      if (refresh) {
        clearInterval(refresh)
      }
    }
  }, [detailWidth, outputLineLimit, selectedTask?.id, selectedTask?.progressSummary, selectedTask?.status, showThinking])

  const now = Date.now()
  const groups = useMemo(() => {
    const grouped: Record<string, DrawerRow[]> = { sessions: [], active: [], recent: [] }
    for (const row of rows) grouped[row.kind === 'task' ? row.activity.group : 'sessions']!.push(row)
    return Object.entries(grouped).filter(([, items]) => items.length > 0)
  }, [rows])
  const canKill = isCancellableTask(selectedTask)

  return (
    <PopupOverlay size={DRAWER_SIZE} zIndex={90} bordered onClose={onClose}>
      <box
        flexDirection="row"
        justifyContent="space-between"
        width="100%"
        paddingLeft={2}
        paddingRight={2}
        border={['bottom']}
        style={{ borderColor: theme.bodyBorder }}
      >
        <box flexDirection="row" gap={2} flexShrink={1}>
          <text fg={theme.headerAccent} attributes={TextAttributes.BOLD} content="ACTIVITY" />
          {innerWidth >= 70 ? <HeaderChips tasks={tasks} tick={tick} /> : null}
        </box>
        <box flexDirection="row" gap={2}>
          {innerWidth >= 60 ? <FilterTabs filter={filter} /> : null}
          <text fg={theme.statusFg} content="esc" />
        </box>
      </box>

      {searchActive || searchQuery ? (
        <box
          flexDirection="row"
          gap={1}
          width="100%"
          paddingLeft={2}
          paddingRight={2}
          border={['bottom']}
          style={{ borderColor: theme.bodyBorder }}
        >
          <text fg={theme.headerAccent} attributes={TextAttributes.BOLD} content="/" />
          {searchActive ? (
            <input
              value={searchQuery}
              onInput={onSearchChange}
              focused
              textColor={theme.userFg}
              backgroundColor={theme.panel}
            />
          ) : (
            <text
              fg={theme.mutedFg}
              content={`${searchQuery}   (${rows.length} match${rows.length === 1 ? '' : 'es'})`}
            />
          )}
        </box>
      ) : null}

      <box flexDirection={wide ? 'row' : 'column'} width="100%" paddingLeft={1} paddingRight={1}>
        <box
          flexDirection="column"
          width={wide ? leftWidth : '100%'}
          height={leftPaneHeight}
          border={wide ? ['right'] : undefined}
          paddingRight={wide ? 1 : 0}
          backgroundColor={theme.background}
          style={{ borderColor: theme.bodyBorder }}
        >
          {goal ? (
            <box flexDirection="column" flexShrink={0} paddingLeft={1} paddingRight={1}>
              <text fg={theme.statusFg} attributes={TextAttributes.BOLD} content="GOAL" />
              <text fg={theme.mutedFg} content={truncateTaskLine(goal, goalWidth)} />
            </box>
          ) : null}

          <scrollbox
            ref={listRef}
            height={goal ? Math.max(1, leftPaneHeight - 2) : leftPaneHeight}
            scrollY
            focused={!detailFocused && !searchActive}
            style={{
              rootOptions: { backgroundColor: theme.background },
              contentOptions: {
                flexDirection: 'column',
                gap: 0,
                backgroundColor: theme.background,
              },
            }}
          >
            {rows.length === 0 ? (
              <box paddingLeft={1} paddingTop={1}>
                <text
                  fg={theme.mutedFg}
                  content={truncateTaskLine(
                    tasks.length || filter !== 'all' || searchQuery ? 'No task matches this filter.' : 'No background tasks yet.',
                    listWidth,
                  )}
                />
              </box>
            ) : null}

            {groups.map(([name, items]) => (
              <Fragment key={name}>
                <GroupHeader label={name.toUpperCase()} count={items.filter((row) => row.kind !== 'task' || !row.activity.nested).length} width={listWidth} />
                {items.map((row) => (
                  <box key={row.id} id={'activity-' + row.id} flexShrink={0}>
                    {row.kind === 'task' ? (
                      <TaskRow row={row.activity} selected={row === selected} width={listWidth} now={now} tick={tick} />
                    ) : (
                      <SessionRow row={row} selected={row === selected} width={listWidth} tick={tick} />
                    )}
                  </box>
                ))}
              </Fragment>
            ))}
          </scrollbox>
        </box>

        <box
          flexDirection="column"
          flexGrow={1}
          paddingLeft={wide ? 2 : 1}
          paddingTop={wide ? 0 : 1}
          backgroundColor={theme.background}
        >
          <scrollbox
            height={detailPaneHeight}
            scrollY
            focused={detailFocused}
            style={{
              rootOptions: { backgroundColor: theme.background },
              contentOptions: {
                flexDirection: 'column',
                gap: 0,
                paddingRight: 1,
                backgroundColor: theme.background,
              },
            }}
          >
            {selectedTask ? (
              <TaskDetail
                task={selectedTask}
                preview={preview.taskId === selectedTask.id ? preview : emptyPreview}
                width={detailWidth}
                now={now}
                tick={tick}
                outputExpanded={outputExpanded}
                cost={costs?.get(selectedTask.id)}
              />
            ) : (
              selected ? (
                <box gap={1}>
                  <SectionHeader label={selected.kind === 'run' ? selected.run.kind.toUpperCase() : 'MAIN'} width={detailWidth} />
                  <text fg={theme.assistantFg} content={selected.kind === 'run' ? formatTaskTitle(selected.run.title) : 'Main session'} />
                  <text fg={theme.statusFg} content={selected.kind === 'run' ? 'Enter to view the transcript' : 'Enter to return to Main'} />
                </box>
              ) : <EmptyDetail goal={goal} width={detailWidth} filtered={!!tasks.length || !!searchQuery || filter !== 'all'} />
            )}
          </scrollbox>
        </box>
      </box>

      <box
        flexDirection="row"
        justifyContent="space-between"
        width="100%"
        paddingLeft={2}
        paddingRight={2}
        border={['top']}
        style={{ borderColor: theme.bodyBorder }}
      >
        <box flexDirection="row" gap={2}>
          {canOpenSession(selected) && !searchActive ? <Hint keyLabel="Enter" label={selected?.kind === 'main' ? 'return' : 'zoom'} /> : null}
          <Hint keyLabel="↑↓" label="move" />
          {innerWidth >= 96 ? <Hint keyLabel={detailFocused ? '←' : '→'} label={detailFocused ? 'list' : 'detail'} /> : null}
          <Hint keyLabel="/" label="search" />
          <Hint keyLabel="f" label="filter" />
        </box>
        <box flexDirection="row" gap={2}>
          {selectedTask && innerWidth >= 96 ? <Hint keyLabel="o" label={outputExpanded ? 'collapse' : 'output'} /> : null}
          {selectedTask && innerWidth >= 110 ? <Hint keyLabel="c" label="copy path" /> : null}
          {canKill ? <Hint keyLabel="x" label="kill task" danger /> : null}
          <Hint keyLabel="esc" label="close" />
        </box>
      </box>
    </PopupOverlay>
  )
}
