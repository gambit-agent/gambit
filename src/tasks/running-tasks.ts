import { formatDuration } from '../repl/repl-format'
import { isTerminalTaskStatus } from './task-runtime'
import type { TaskRecord } from './task-types'

const MAX_PROGRESS_CHARS = 120

/**
 * Leave out what a working agent started: its commands and agents are part of
 * its job. Once that agent has ended, anything it left running stands alone.
 */
export function withoutNestedWork(tasks: readonly TaskRecord[]): TaskRecord[] {
  const active = new Set(tasks.filter(({ status }) => !isTerminalTaskStatus(status)).map(({ id }) => id))
  return tasks.filter(({ metadata }) => typeof metadata?.startedBy !== 'string' || !active.has(metadata.startedBy))
}

/** Background jobs of a conversation, oldest first. */
export function getRunningTasks(tasks: readonly TaskRecord[], conversationId: string): TaskRecord[] {
  return withoutNestedWork(tasks)
    .filter((task) => task.sessionId === conversationId && task.background && !isTerminalTaskStatus(task.status))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}

/** One line per task: what it is, how long it has run and what it did last. */
export function describeRunningTask(task: TaskRecord, now: number = Date.now()): string {
  const progress = task.progressSummary?.replace(/\s+/g, ' ').trim().slice(0, MAX_PROGRESS_CHARS)
  if (task.kind === 'loop') return `- "${task.title}" (loop, task ${task.id})${progress ? `: ${progress}` : ''}`
  const state = task.startedAt ? `running ${formatDuration(Math.max(0, now - Date.parse(task.startedAt)))}` : 'queued'
  return `- "${task.title}" (${task.kind} task ${task.id}, ${state})${progress ? `: ${progress}` : ''}`
}

/** When the job a task belongs to began: its own start, or that of whoever started it. */
export function getJobStart(tasks: readonly TaskRecord[], id: string): number {
  const seen = new Set<string>()
  let task = tasks.find((candidate) => candidate.id === id)
  while (task && !seen.has(task.id)) {
    seen.add(task.id)
    const parent: unknown = task.metadata?.startedBy ?? task.metadata?.partOf
    const starter = tasks.find((candidate) => candidate.id === parent)
    if (!starter) return Date.parse(task.startedAt ?? task.createdAt)
    task = starter
  }
  return Date.now()
}
