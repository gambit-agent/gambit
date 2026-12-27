import { generateId } from '../lib/id'
import { createObservableStore } from '../lib/observable-store'
import { currentProcessOwner } from '../lib/process-owner'

import { getTaskStorePath } from '../session/session-paths'
import { createTask, getTask, listTasks, reconcileInterruptedTasks, removeTask, reopenTask, updateTasks } from './task-store'
import type { CreateTaskInput, TaskRecord, TaskStatus, UpdateTaskInput } from './task-types'

export interface TaskRuntimeSnapshot {
  tasks: TaskRecord[]
}

export function isTerminalTaskStatus(status: TaskStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled'
}

/** Longer than the two seconds a command gets between being asked to stop and being killed. */
const STOP_TIMEOUT_MS = 2_500

interface PendingUpdates {
  storePath: string
  changes: { id: string; patch: UpdateTaskInput }[]
  done: Promise<(TaskRecord | null)[]>
}

export class TaskRuntime {
  private readonly store = createObservableStore<TaskRuntimeSnapshot>({ tasks: [] })
  private readonly controllers = new Map<string, AbortController>()
  /** Tasks this process is working on. Each resolves once the task has fully stopped. */
  private readonly working = new Map<string, PromiseWithResolvers<void>>()
  /** Tasks that have decided how to hand over their result but not saved it yet. */
  private readonly finishing = new Set<string>()
  /** How many callers are waiting for each task. */
  private readonly waiters = new Map<string, number>()
  private pending: PendingUpdates | null = null

  /** Told about background work that ended without anyone waiting for it. */
  onJobEnd?: (task: TaskRecord, output: string) => void

  async initialize(): Promise<void> {
    this.publish(await reconcileInterruptedTasks())
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener)
  }

  getSnapshot(): TaskRuntimeSnapshot {
    return this.store.getSnapshot()
  }

  async refresh(): Promise<void> {
    this.publish(await listTasks())
  }

  private publish(tasks: TaskRecord[]): void {
    tasks.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    this.store.setState({ tasks })
  }

  async createTask(input: CreateTaskInput): Promise<TaskRecord> {
    const task = await createTask({ ...input, owner: currentProcessOwner })
    this.publish([task, ...this.getSnapshot().tasks.filter(item => item.id !== task.id)])
    return task
  }

  /** Resume a finished task in this process; see {@link reopenTask}. */
  async reopenTask(id: string, patch: UpdateTaskInput): Promise<TaskRecord | null> {
    const task = await reopenTask(id, { ...patch, owner: currentProcessOwner })
    if (task) this.publish([task, ...this.getSnapshot().tasks.filter(item => item.id !== id)])
    return task
  }

  /** Whether someone is waiting for this task and will see it finish. */
  isAwaited(id: string): boolean {
    return this.waiters.has(id)
  }

  /**
   * A task is about to save its result, which lets waiting callers go. Returns
   * whether someone is waiting. From here on it cannot move to the background,
   * so a result is either returned or reported, never both or neither.
   */
  beginFinishing(id: string): { awaited: boolean } {
    this.finishing.add(id)
    return { awaited: this.isAwaited(id) }
  }

  isFinishing(id: string): boolean {
    return this.finishing.has(id)
  }

  /** A caller that stops waiting calls this first, or it could miss a result nobody will report. */
  async waitForFinishing(ids: readonly string[]): Promise<void> {
    await Promise.all(ids.filter((id) => this.finishing.has(id)).map((id) => this.working.get(id)?.promise))
  }

  private addWaiter(id: string, change: 1 | -1): void {
    const count = (this.waiters.get(id) ?? 0) + change
    if (count > 0) this.waiters.set(id, count)
    else this.waiters.delete(id)
  }

  async updateTask(id: string, patch: UpdateTaskInput): Promise<TaskRecord | null> {
    if (patch.title !== undefined && !patch.title.trim()) throw new Error('Task title must not be empty.')
    const storePath = getTaskStorePath()
    // Calls made before the next microtask share one commit and one UI notification.
    if (this.pending?.storePath !== storePath) {
      const changes: PendingUpdates['changes'] = []
      const done = Promise.resolve().then(async () => {
        if (this.pending?.changes === changes) this.pending = null
        const { results, tasks } = await updateTasks(changes, storePath)
        this.publish(tasks)
        return results
      })
      this.pending = { storePath, changes, done }
    }
    const index = this.pending.changes.push({ id, patch }) - 1
    return (await this.pending.done)[index] ?? null
  }

  async removeTask(id: string): Promise<TaskRecord | null> {
    await this.cancelTask(id)
    const task = await removeTask(id)
    this.store.setState({ tasks: this.getSnapshot().tasks.filter(task => task.id !== id) })
    return task
  }

  async getTask(id: string): Promise<TaskRecord | null> {
    return getTask(id)
  }

  async *watchTasks(
    ids: readonly string[],
    options: { signal?: AbortSignal; timeoutMs?: number } = {},
  ): AsyncGenerator<TaskRecord[]> {
    const uniqueIds = [...new Set(ids)]
    if (uniqueIds.length === 0) {
      return
    }

    // Finished so long ago that they are not listed any more.
    const listed = new Set(this.getSnapshot().tasks.map(({ id }) => id))
    const archived = new Map<string, TaskRecord>()
    for (const id of uniqueIds) {
      const task = listed.has(id) ? null : await getTask(id)
      if (task && isTerminalTaskStatus(task.status)) archived.set(id, task)
    }

    let timeout: ReturnType<typeof setTimeout> | null = null
    let timedOut = false
    let pendingResolve: (() => void) | null = null
    let lastSignature = ''
    let pendingError: Error | null = null
    const queue: TaskRecord[][] = []

    const wake = () => {
      pendingResolve?.()
      pendingResolve = null
    }

    const enqueueIfChanged = (): void => {
      const found = uniqueIds
        .map((id) => this.getSnapshot().tasks.find((task) => task.id === id) ?? archived.get(id))
        .filter((task): task is TaskRecord => Boolean(task))
      const foundIds = new Set(found.map((task) => task.id))
      const missing = uniqueIds.filter((id) => !foundIds.has(id))
      if (missing.length > 0) {
        pendingError = new Error(`Task not found: ${missing.join(', ')}`)
        wake()
        return
      }
      const signature = found
        .map((task) =>
          [
            task.id,
            task.status,
            task.progressSummary ?? '',
            task.finishedAt ?? '',
            task.error ?? '',
          ].join('\u0000'),
        )
        .join('\u0001')

      if (signature !== lastSignature) {
        lastSignature = signature
        queue.push(found)
        wake()
      }
    }

    const unsubscribe = this.subscribe(enqueueIfChanged)

    const abort = () => {
      wake()
    }
    options.signal?.addEventListener('abort', abort, { once: true })

    if (options.timeoutMs !== undefined) {
      timeout = setTimeout(() => {
        timedOut = true
        wake()
      }, options.timeoutMs)
    }

    for (const id of uniqueIds) this.addWaiter(id, 1)
    try {
      enqueueIfChanged()
      while (true) {
        if (options.signal?.aborted) {
          throw new Error('Task wait was cancelled.')
        }
        if (pendingError) {
          throw pendingError
        }
        if (timedOut) {
          throw new Error(`Timed out waiting for tasks: ${uniqueIds.join(', ')}`)
        }

        const next = queue.shift()
        if (!next) {
          await new Promise<void>((resolve) => {
            pendingResolve = resolve
          })
          continue
        }

        yield next

        const foundIds = new Set(next.map((task) => task.id))
        const allFound = uniqueIds.every((id) => foundIds.has(id))
        if (allFound && next.every((task) => isTerminalTaskStatus(task.status))) {
          return
        }
      }
    } finally {
      for (const id of uniqueIds) this.addWaiter(id, -1)
      unsubscribe()
      options.signal?.removeEventListener('abort', abort)
      if (timeout) {
        clearTimeout(timeout)
      }
      pendingResolve = null
    }
  }

  async waitForTasks(
    ids: readonly string[],
    options: { signal?: AbortSignal; timeoutMs?: number; mode?: 'any' | 'all' } = {},
  ): Promise<TaskRecord[]> {
    let latest: TaskRecord[] = []
    for await (const tasks of this.watchTasks(ids, options)) {
      if (options.mode === 'any') {
        const finished = tasks.filter(task => isTerminalTaskStatus(task.status))
        if (finished.length) return finished
      }
      latest = tasks
    }
    return latest
  }

  registerController(id: string, controller: AbortController): () => void {
    this.controllers.set(id, controller)
    const stopped = Promise.withResolvers<void>()
    this.working.set(id, stopped)
    return () => {
      stopped.resolve()
      if (this.working.get(id) === stopped) {
        this.working.delete(id)
        this.finishing.delete(id)
      }
      if (this.controllers.get(id) === controller) {
        this.controllers.delete(id)
      }
    }
  }

  /** Cancel tasks and wait until they have stopped. */
  async stop(ids: readonly string[]): Promise<void> {
    const stopped = ids.map((id) => this.working.get(id)?.promise)
    await Promise.all(ids.map((id) => this.cancelTask(id)))
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([Promise.all(stopped), new Promise((resolve) => { timer = setTimeout(resolve, STOP_TIMEOUT_MS) })])
    clearTimeout(timer)
  }

  /** Cancel everything this process runs and wait until it has stopped, so commands do not outlive Gambit. */
  async stopAll(timeoutMs = STOP_TIMEOUT_MS): Promise<void> {
    const deadline = Date.now() + timeoutMs
    // An agent can start one more command while it is being stopped.
    while (this.working.size > 0 && Date.now() < deadline) {
      await Promise.all([...this.controllers.keys()].map((id) => this.cancelTask(id)))
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  async cancelTask(id: string): Promise<TaskRecord | null> {
    const current = this.getSnapshot().tasks.find(task => task.id === id) ?? await getTask(id)
    if (!current) {
      return null
    }

    const controller = this.controllers.get(id)
    if (controller && !controller.signal.aborted) {
      controller.abort()
    }
    this.controllers.delete(id)

    if (current.status !== 'pending' && current.status !== 'running') {
      return current
    }

    return this.updateTask(id, {
      status: 'cancelled',
      finishedAt: new Date().toISOString(),
      progressSummary: 'Task was cancelled.',
    })
  }

  createEventId(): string {
    return generateId()
  }

}
