import { generateId } from '../lib/id'
import { isOwnerAlive, parseProcessOwner } from '../lib/process-owner'
import { createSerialQueue } from '../lib/serial-queue'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

import { workspaceRoot } from '../config'
import { withFileLock } from '../session/file-lock'
import {
  appendJsonlEntries,
  appendJsonlEntry,
  isRecord,
  readJsonlEntries,
  writeJsonlEntries,
} from '../session/jsonl'
import {
  getTaskArchivePath,
  getTaskDirectory,
  getTaskOutputPath,
  getTaskStorePath,
  getTaskTranscriptPath,
} from '../session/session-paths'
import type { CreateTaskInput, TaskRecord, TaskStatus, UpdateTaskInput } from './task-types'

const interruptedTaskSummary = 'Task was interrupted when Gambit exited.'
const abandonedTaskSummary = 'Task did not start before Gambit exited.'

function isTaskKind(value: unknown): value is TaskRecord['kind'] {
  return value === 'shell' || value === 'agent' || value === 'workflow' || value === 'loop'
}

function isTaskStatus(value: unknown): value is TaskStatus {
  return (
    value === 'pending' ||
    value === 'running' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'cancelled'
  )
}

function parseTaskRecord(value: unknown): TaskRecord | null {
  if (!isRecord(value)) {
    return null
  }

  const {
    id,
    kind,
    title,
    status,
    background,
    createdAt,
    startedAt,
    finishedAt,
    progressSummary,
    outputPath,
    transcriptPath,
    error,
    sessionId,
    owner,
    metadata,
  } = value

  if (typeof id !== 'string' || !id.trim()) {
    return null
  }
  if (!isTaskKind(kind)) {
    return null
  }
  if (typeof title !== 'string' || !title.trim()) {
    return null
  }
  if (!isTaskStatus(status)) {
    return null
  }
  if (typeof background !== 'boolean') {
    return null
  }
  if (typeof createdAt !== 'string' || !createdAt.trim()) {
    return null
  }
  if (startedAt !== undefined && typeof startedAt !== 'string') {
    return null
  }
  if (finishedAt !== undefined && typeof finishedAt !== 'string') {
    return null
  }
  if (progressSummary !== undefined && typeof progressSummary !== 'string') {
    return null
  }
  if (outputPath !== undefined && typeof outputPath !== 'string') {
    return null
  }
  if (transcriptPath !== undefined && typeof transcriptPath !== 'string') {
    return null
  }
  if (error !== undefined && typeof error !== 'string') {
    return null
  }
  if (sessionId !== undefined && typeof sessionId !== 'string') {
    return null
  }
  if (metadata !== undefined && !isRecord(metadata)) {
    return null
  }

  return {
    id,
    kind,
    title,
    status,
    background,
    createdAt,
    startedAt,
    finishedAt,
    progressSummary,
    outputPath,
    transcriptPath,
    error,
    sessionId,
    owner: parseProcessOwner(owner),
    metadata: metadata as Record<string, unknown> | undefined,
  }
}

async function readTaskRecords(
  storePath: string = getTaskStorePath(workspaceRoot),
): Promise<TaskRecord[]> {
  return readJsonlEntries(storePath, parseTaskRecord)
}

/**
 * Serializes every store mutation. updateTask/removeTask/reconcile are
 * read-all/rewrite-all cycles with realistic concurrent writers (parallel
 * background agents reporting progress); without the queue, interleaved
 * rewrites silently drop each other's updates.
 */
const storeMutationQueue = createSerialQueue()

/** Order mutations within this process, then exclude other Gambit processes. */
function mutateStore<T>(storePath: string, mutation: () => Promise<T>): Promise<T> {
  return storeMutationQueue.run(() => withFileLock(storePath, mutation))
}

async function writeTaskRecords(
  records: readonly TaskRecord[],
  storePath: string = getTaskStorePath(workspaceRoot),
): Promise<void> {
  await writeJsonlEntries(storePath, records)
}

async function ensureTaskDirectories(
  taskDirectory: string,
  outputPath: string,
  transcriptPath: string,
): Promise<void> {
  await mkdir(taskDirectory, { recursive: true })
  await mkdir(path.dirname(outputPath), { recursive: true })
  await mkdir(path.dirname(transcriptPath), { recursive: true })
}

/**
 * Every change reads and writes the whole list, and every window holds it in
 * memory, so it must not grow with everything that ever ran.
 */
const MAX_LISTED_FINISHED = 200
/** Only tidied up now and then. */
const ARCHIVE_ABOVE = 300

/** Move the oldest finished tasks to the archive, where they can still be found by id. */
async function archiveOldTasks(tasks: TaskRecord[], storePath: string): Promise<TaskRecord[]> {
  // A loop goes on when its conversation is opened again, so it stays listed.
  const finished = Map.groupBy(
    tasks.filter(({ kind, status }) => kind !== 'loop' && status !== 'pending' && status !== 'running'),
    ({ kind }) => kind,
  )
  // By when they finished: someone may be waiting for a server that was started long ago and stopped just now.
  const endedAt = ({ finishedAt, createdAt }: TaskRecord) => finishedAt ?? createdAt
  const old = new Set([...finished.values()].flatMap((list) =>
    list.length > ARCHIVE_ABOVE
      ? list.toSorted((left, right) => (endedAt(left) < endedAt(right) ? -1 : 1)).slice(0, -MAX_LISTED_FINISHED)
      : []))
  if (old.size === 0) return tasks
  // First the copy: when this is interrupted, a task is in both files rather than in none.
  await appendJsonlEntries(path.join(path.dirname(storePath), path.basename(getTaskArchivePath())), [...old])
  return tasks.filter((task) => !old.has(task))
}

async function findArchivedTask(id: string): Promise<TaskRecord | null> {
  return (await readTaskRecords(getTaskArchivePath(workspaceRoot))).findLast((task) => task.id === id) ?? null
}

export async function listTasks(): Promise<TaskRecord[]> {
  return readTaskRecords()
}

/**
 * Cancel tasks left unfinished by a process that is gone. Tasks owned by
 * another running Gambit (a second terminal, an editor session) are left alone.
 */
export async function reconcileInterruptedTasks(
  cancelledAt: string = new Date().toISOString(),
): Promise<TaskRecord[]> {
  const storePath = getTaskStorePath(workspaceRoot)
  return mutateStore(storePath, async () => {
    const tasks = await readTaskRecords(storePath)
    let changed = false

    const reconciled = tasks.map((task) => {
      if (task.status !== 'pending' && task.status !== 'running') {
        return task
      }
      if (isOwnerAlive(task.owner)) {
        return task
      }

      changed = true
      return {
        ...task,
        status: 'cancelled' as const,
        finishedAt: task.finishedAt ?? cancelledAt,
        progressSummary: task.status === 'running' ? interruptedTaskSummary : abandonedTaskSummary,
      }
    })

    const nextTasks = await archiveOldTasks(reconciled, storePath)
    if (changed || nextTasks !== reconciled) {
      await writeTaskRecords(nextTasks, storePath)
    }

    return nextTasks
  })
}

export async function getTask(id: string): Promise<TaskRecord | null> {
  const tasks = await readTaskRecords()
  return tasks.find((task) => task.id === id) ?? await findArchivedTask(id)
}

export async function createTask(input: CreateTaskInput): Promise<TaskRecord> {
  const title = input.title.trim()
  if (!title) {
    throw new Error('Task title must not be empty.')
  }

  const id = generateId()
  const createdAt = new Date().toISOString()
  const outputPath = input.outputPath ?? getTaskOutputPath(id, 'output.txt', workspaceRoot)
  const transcriptPath = input.transcriptPath ?? getTaskTranscriptPath(id, workspaceRoot)
  const taskDirectory = getTaskDirectory(id, workspaceRoot)
  const storePath = getTaskStorePath(workspaceRoot)
  const record: TaskRecord = {
    id,
    kind: input.kind,
    title,
    status: input.status ?? 'pending',
    background: input.background,
    createdAt,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    progressSummary: input.progressSummary,
    outputPath,
    transcriptPath,
    error: input.error,
    sessionId: input.sessionId,
    owner: input.owner,
    metadata: input.metadata,
  }

  await ensureTaskDirectories(taskDirectory, outputPath, transcriptPath)
  // The append itself goes through the queue so it cannot land between another
  // mutation's read and rewrite phases (which would drop the new record).
  await mutateStore(storePath, () => appendJsonlEntry(storePath, record))
  return record
}

export async function updateTask(id: string, patch: UpdateTaskInput): Promise<TaskRecord | null> {
  const { results: [task] } = await updateTasks([{ id, patch }])
  return task ?? null
}

/** Apply a burst of progress reports in order, with one read and one durable write. */
export function updateTasks(
  changes: readonly { id: string; patch: UpdateTaskInput }[],
  storePath = getTaskStorePath(workspaceRoot),
): Promise<{ tasks: TaskRecord[]; results: (TaskRecord | null)[] }> {
  return mutateStore(storePath, async () => {
    const tasks = await readTaskRecords(storePath)
    const indices = new Map(tasks.map((task, index) => [task.id, index]))
    let changed = false
    const results = changes.map(({ id, patch }) => {
      const index = indices.get(id)
      if (index === undefined) return null
      const current = tasks[index]!
      // A late progress event or model response cannot resurrect a cancelled task.
      if (current.status === 'cancelled' || current.status === 'completed' || current.status === 'failed') return current
      changed = true
      const next = applyTaskPatch(current, patch)
      tasks[index] = next
      return next
    })
    if (!changed) return { results, tasks }
    const listed = await archiveOldTasks(tasks, storePath)
    await writeTaskRecords(listed, storePath)
    return { results, tasks: listed }
  })
}

/**
 * Put a finished task back to work. Null when it is missing or not finished,
 * so of two processes resuming the same task only one succeeds.
 */
export function reopenTask(id: string, patch: UpdateTaskInput): Promise<TaskRecord | null> {
  const storePath = getTaskStorePath(workspaceRoot)
  return mutateStore(storePath, async () => {
    const tasks = await readTaskRecords(storePath)
    let index = tasks.findIndex((task) => task.id === id)
    if (index === -1) {
      const archived = await findArchivedTask(id)
      if (!archived) return null
      index = tasks.push(archived) - 1
    }
    const current = tasks[index]
    if (!current || current.status === 'pending' || current.status === 'running') return null
    const next = applyTaskPatch(current, { ...patch, status: 'running', finishedAt: null, error: null })
    tasks[index] = next
    await writeTaskRecords(tasks, storePath)
    return next
  })
}

function applyTaskPatch(current: TaskRecord, patch: UpdateTaskInput): TaskRecord {
  return {
    ...current,
    ...patch,
    id: current.id,
    createdAt: current.createdAt,
    kind: patch.kind ?? current.kind,
    title:
      patch.title !== undefined
        ? (() => {
            const nextTitle = patch.title.trim()
            if (!nextTitle) {
              throw new Error('Task title must not be empty.')
            }
            return nextTitle
          })()
        : current.title,
    background: patch.background ?? current.background,
    status: patch.status ?? current.status,
    startedAt: patch.startedAt === null ? undefined : patch.startedAt ?? current.startedAt,
    finishedAt: patch.finishedAt === null ? undefined : patch.finishedAt ?? current.finishedAt,
    progressSummary:
      patch.progressSummary === null ? undefined : patch.progressSummary ?? current.progressSummary,
    outputPath: patch.outputPath === null ? undefined : patch.outputPath ?? current.outputPath,
    transcriptPath: patch.transcriptPath === null ? undefined : patch.transcriptPath ?? current.transcriptPath,
    error: patch.error === null ? undefined : patch.error ?? current.error,
    metadata: patch.metadata === null ? undefined : patch.metadata ?? current.metadata,
  }
}

export async function removeTask(id: string): Promise<TaskRecord | null> {
  const storePath = getTaskStorePath(workspaceRoot)
  return mutateStore(storePath, async () => {
    // It is in both files after it was archived and resumed.
    let removed: TaskRecord | null = null
    for (const filePath of [getTaskArchivePath(workspaceRoot), storePath]) {
      const tasks = await readTaskRecords(filePath)
      const kept = tasks.filter((task) => task.id !== id)
      if (kept.length === tasks.length) continue
      removed = tasks.findLast((task) => task.id === id) ?? null
      await writeTaskRecords(kept, filePath)
    }
    return removed
  })
}
