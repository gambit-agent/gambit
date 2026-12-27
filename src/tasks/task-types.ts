import type { ProcessOwner } from '../lib/process-owner'

/** A `loop` waits for its next time and then wakes the conversation; it does no work itself. */
export type TaskKind = 'shell' | 'agent' | 'workflow' | 'loop'

export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled'

export interface TaskRecord {
  id: string
  kind: TaskKind
  title: string
  status: TaskStatus
  background: boolean
  createdAt: string
  startedAt?: string
  finishedAt?: string
  progressSummary?: string
  outputPath?: string
  transcriptPath?: string
  error?: string
  /** Conversation/session that created this task, if any. */
  sessionId?: string
  /** Process running the task. Absent on records written by older versions. */
  owner?: ProcessOwner
  metadata?: Record<string, unknown>
}

export interface CreateTaskInput {
  kind: TaskKind
  title: string
  background: boolean
  status?: TaskStatus
  startedAt?: string
  finishedAt?: string
  progressSummary?: string
  outputPath?: string
  transcriptPath?: string
  error?: string
  sessionId?: string
  owner?: ProcessOwner
  metadata?: Record<string, unknown>
}

export interface UpdateTaskInput {
  kind?: TaskKind
  title?: string
  status?: TaskStatus
  background?: boolean
  startedAt?: string | null
  finishedAt?: string | null
  progressSummary?: string | null
  outputPath?: string | null
  transcriptPath?: string | null
  error?: string | null
  owner?: ProcessOwner
  metadata?: Record<string, unknown> | null
}
