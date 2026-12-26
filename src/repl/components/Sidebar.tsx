import { TextAttributes } from '@opentui/core'
import type { ReactNode } from 'react'

import type { DiffFile } from '../../lib/diff-model'
import { countDone, type TodoItem } from '../../lib/todos'
import type { TaskRecord } from '../../tasks/task-types'
import { DiffStat } from '../../ui/components/DiffView'
import { TodoList } from '../../ui/panels/TodoList'
import { countCompleted, type TeamSnapshot } from '../../teams/team'
import { theme } from '../../ui/theme'
import { formatUsd } from '../../lib/usage-types'
import type { ConversationCost } from '../hooks/useUsage'
import { formatTaskTitle, formatTokenCount, truncateMiddle } from '../repl-format'
import { getCostColor } from './ReplFooter'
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

function CostSection({ cost }: { cost: ConversationCost }) {
  const { total, limit, byTask } = cost
  const agents = [...byTask.values()].reduce((sum, { costUsd }) => sum + costUsd, 0)
  const width = SIDEBAR_WIDTH - CHROME
  const filled = limit === null ? 0 : Math.min(width, Math.round((total.costUsd / limit) * width))
  return (
    <Section
      title="Cost"
      detail={<text fg={getCostColor(cost)} content={`${formatUsd(total.costUsd, total.isEstimated)}${limit === null ? '' : ` of ${formatUsd(limit)}`}`} />}
    >
      {limit === null ? null : (
        <text wrapMode="none">
          <span fg={getCostColor(cost)}>{'━'.repeat(filled)}</span>
          <span fg={theme.bodyBorder}>{'━'.repeat(width - filled)}</span>
        </text>
      )}
      {agents > 0 ? <text fg={theme.mutedFg} content={`${formatUsd(agents, total.isEstimated)} by agents`} /> : null}
      {total.input > 0 ? (
        <text fg={theme.mutedFg} content={`${formatTokenCount(total.input)} in, ${Math.round((total.cacheRead / total.input) * 100)}% cached · ${formatTokenCount(total.output)} out`} />
      ) : null}
    </Section>
  )
}

/** The team section already names the team, so a member's job shows just its name. */
export function formatSidebarJobTitle(title: string, teamName: string | undefined): string {
  const formatted = formatTaskTitle(title)
  const prefix = teamName ? `${teamName}: ` : ''
  return prefix && formatted.startsWith(prefix) ? formatted.slice(prefix.length) : formatted
}

/** A team's tasks with who does them. */
export function getTeamTodos({ tasks }: TeamSnapshot): TodoItem[] {
  return tasks.map(({ title, status, owner, assignee }) => {
    const member = owner ?? assignee
    return { content: member ? `${member}: ${title}` : title, status }
  })
}

/** What is planned, what has changed and what is still running, next to the conversation. */
export function Sidebar({ todos, team, files, jobs, goal, cost, onOpenChanges, onOpenJobs }: {
  todos: readonly TodoItem[]
  team: TeamSnapshot | null
  files: readonly DiffFile[]
  jobs: readonly TaskRecord[]
  goal: string | null
  cost: ConversationCost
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
      {team ? (
        <Section title={`Team ${team.name}`} detail={<text fg={theme.mutedFg} content={`${countCompleted(team.tasks)}/${team.tasks.length}`} />} onPress={onOpenJobs}>
          <TodoList todos={getTeamTodos(team)} />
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
            const spent = cost.byTask.get(job.id)
            const elapsed = [spent?.costUsd ? formatUsd(spent.costUsd, spent.isEstimated) : null, formatTaskElapsed(job, now)].filter(Boolean).join(' ')
            return (
              <box key={job.id} flexDirection="row" justifyContent="space-between" height={1}>
                <text wrapMode="none" fg={theme.assistantFg} content={truncateMiddle(formatSidebarJobTitle(job.title, team?.name), innerWidth - elapsed.length - 1)} />
                <text wrapMode="none" fg={theme.mutedFg} content={elapsed} />
              </box>
            )
          })}
          {jobs.length > MAX_JOBS ? <text fg={theme.mutedFg} content={`${jobs.length - MAX_JOBS} more`} /> : null}
        </Section>
      ) : null}
      {cost.total.costUsd > 0 ? <CostSection cost={cost} /> : null}
    </scrollbox>
  )
}
