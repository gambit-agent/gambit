import { formatDuration } from '../repl/repl-format'
import { isTerminalTaskStatus } from './task-runtime'
import type { TaskRecord } from './task-types'

const MAX_PROGRESS_CHARS = 120

/** Background work the conversation started itself, oldest first. */
export function getRunningTasks(tasks: readonly TaskRecord[], conversationId: string): TaskRecord[] {
  return tasks
    .filter((task) =>
      task.sessionId === conversationId
      && task.background
      && !isTerminalTaskStatus(task.status)
      // Agents of agents are their starter's business.
      && !task.metadata?.startedBy)
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}

/** One line per task: what it is, how long it has run and what it did last. */
export function describeRunningTask(task: TaskRecord, now: number = Date.now()): string {
  const state = task.startedAt ? `running ${formatDuration(Math.max(0, now - Date.parse(task.startedAt)))}` : 'queued'
  const progress = task.progressSummary?.replace(/\s+/g, ' ').trim().slice(0, MAX_PROGRESS_CHARS)
  return `- "${task.title}" (${task.kind} task ${task.id}, ${state})${progress ? `: ${progress}` : ''}`
}
