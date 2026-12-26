import { TextAttributes } from '@opentui/core'
import type { ReactNode } from 'react'

import type { DiffFile } from '../../lib/diff-model'
import { countDone, type TodoItem } from '../../lib/todos'
import type { TaskRecord } from '../../tasks/task-types'
import { DiffStat } from '../../ui/components/DiffView'
import { TodoList } from '../../ui/panels/TodoList'
import { theme } from '../../ui/theme'
import { formatTaskTitle, truncateMiddle } from '../repl-format'
import { formatTaskElapsed } from '../task-activity-model'

export const SIDEBAR_WIDTH = 38
/** Narrower terminals have no room for it next to a readable conversation. */
const MIN_TERMINAL_WIDTH = 112
const MAX_FILES = 10
const MAX_JOBS = 5
/** Border and padding. */
const CHROME = 4

export function hasSidebarRoom(terminalWidth: number): boolean {
  return terminalWidth >= MIN_TERMINAL_WIDTH
}

function Section({ title, detail, onPress, children }: { title: string; detail?: ReactNode; onPress?: () => void; children: ReactNode }) {
  return (
    <box flexDirection="column" flexShrink={0} onMouseDown={onPress && ((event) => { event.preventDefault(); onPress() })}>
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme.headerAccent} attributes={TextAttributes.BOLD} content={title} />
        {detail}
      </box>
      {children}
    </box>
  )
}

const STATUS_COLOR = {
  added: () => theme.diffAddedFg,
  deleted: () => theme.diffRemovedFg,
  modified: () => theme.assistantFg,
  renamed: () => theme.infoFg,
} satisfies Record<DiffFile['status'], () => string>

/** What is planned, what has changed and what is still running, next to the conversation. */
export function Sidebar({ todos, files, jobs, goal, onOpenChanges, onOpenJobs }: {
  todos: readonly TodoItem[]
  files: readonly DiffFile[]
  jobs: readonly TaskRecord[]
  goal: string | null
  onOpenChanges: (index: number) => void
  onOpenJobs: () => void
}) {
  const now = Date.now()
  const innerWidth = SIDEBAR_WIDTH - CHROME
  const total = files.reduce((sum, { additions, removals }) => ({ additions: sum.additions + additions, removals: sum.removals + removals }), { additions: 0, removals: 0 })
  return (
    <scrollbox
      width={SIDEBAR_WIDTH}
      flexShrink={0}
      scrollY
      scrollbarOptions={{ trackOptions: { foregroundColor: theme.statusFg, backgroundColor: theme.panel } }}
      style={{
        rootOptions: { border: ['left'], borderColor: theme.bodyBorder, backgroundColor: theme.background },
        contentOptions: { flexDirection: 'column', gap: 1, paddingLeft: 2, paddingRight: 1, paddingY: 1 },
      }}
    >
      {goal ? (
        <Section title="Goal">
          <text fg={theme.assistantFg} content={goal} />
        </Section>
      ) : null}
      {todos.length > 0 ? (
        <Section title="Todos" detail={<text fg={theme.mutedFg} content={`${countDone(todos)}/${todos.length}`} />}>
          <TodoList todos={todos} />
        </Section>
      ) : null}
      {files.length > 0 ? (
        <Section title="Changes" detail={<DiffStat {...total} />}>
          {files.slice(0, MAX_FILES).map((file, index) => {
            const counts = [file.additions && `+${file.additions}`, file.removals && `-${file.removals}`].filter(Boolean).join(' ')
            return (
              <box
                key={file.path}
                flexDirection="row"
                justifyContent="space-between"
                height={1}
                onMouseDown={(event) => { event.preventDefault(); onOpenChanges(index) }}
              >
                <text wrapMode="none" fg={STATUS_COLOR[file.status]()} content={truncateMiddle(file.path, innerWidth - counts.length - 1)} />
                <DiffStat {...file} />
              </box>
            )
          })}
          {files.length > MAX_FILES ? <text fg={theme.mutedFg} content={`${files.length - MAX_FILES} more`} /> : null}
          <text fg={theme.mutedFg} attributes={TextAttributes.DIM} content="Ctrl+G to look through them" />
        </Section>
      ) : null}
      {jobs.length > 0 ? (
        <Section title="Running" detail={<text fg={theme.mutedFg} attributes={TextAttributes.DIM} content="Ctrl+B" />} onPress={onOpenJobs}>
          {jobs.slice(0, MAX_JOBS).map((job) => {
            const elapsed = formatTaskElapsed(job, now)
            return (
              <box key={job.id} flexDirection="row" justifyContent="space-between" height={1}>
                <text wrapMode="none" fg={theme.assistantFg} content={truncateMiddle(formatTaskTitle(job.title), innerWidth - elapsed.length - 1)} />
                <text wrapMode="none" fg={theme.mutedFg} content={elapsed} />
              </box>
            )
          })}
          {jobs.length > MAX_JOBS ? <text fg={theme.mutedFg} content={`${jobs.length - MAX_JOBS} more`} /> : null}
        </Section>
      ) : null}
    </scrollbox>
  )
}
