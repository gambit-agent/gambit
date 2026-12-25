import type { TaskRecord } from '../tasks/task-types'
import { getSessionRunStatus, type SessionRun } from './session-runs'
import {
  buildActivityRows,
  matchesActivityFilter,
  splitTaskLists,
  type ActivityFilter,
  type ActivityRow,
} from './task-activity-model'

export type DrawerRow =
  | { id: string; kind: 'task'; activity: ActivityRow }
  | { id: string; kind: 'run'; run: SessionRun }
  | { id: 'main'; kind: 'main' }

export type ZoomTarget = Exclude<DrawerRow, { kind: 'main' }>

export function canOpenSession(row: DrawerRow | undefined): boolean {
  return !!row && (row.kind !== 'task' || row.activity.task.kind === 'agent')
}

export function getDrawerRows(
  tasks: readonly TaskRecord[],
  runs: readonly SessionRun[],
  includeMain: boolean,
  filter: ActivityFilter,
  query: string,
): DrawerRow[] {
  const rows: DrawerRow[] = []
  const search = query.trim().toLowerCase()
  if (includeMain && filter === 'all' && 'main'.includes(search)) {
    rows.push({ id: 'main', kind: 'main' })
  }
  for (const run of runs) {
    if (!matchesActivityFilter(getSessionRunStatus(run), filter)) continue
    if (!`${run.kind} ${run.title}`.toLowerCase().includes(search)) continue
    rows.push({ id: `run:${run.id}`, kind: 'run', run })
  }
  // The footer's recent preview is capped. The switcher needs the entire session.
  const { activeTasks, recentTasks } = splitTaskLists(tasks, Infinity)
  for (const activity of buildActivityRows(activeTasks, recentTasks, filter, query)) {
    rows.push({ id: `task:${activity.task.id}`, kind: 'task', activity })
  }
  return rows
}
