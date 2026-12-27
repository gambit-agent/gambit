import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { getTaskArchivePath, getTaskOutputPath, getTaskStorePath, getTaskTranscriptPath } from '../session/session-paths'
import { readJsonlEntries, writeJsonlEntries } from '../session/jsonl'
import { createTask, getTask, listTasks, reconcileInterruptedTasks, removeTask, reopenTask, updateTask } from './task-store'
import { TaskRuntime } from './task-runtime'
import type { TaskKind } from './task-types'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'

describe('task store', () => {
  const originalWorkspaceRoot = workspaceRoot
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'gambit-task-store-'))
    setWorkspaceRootForTesting(root)
    setUserGambitDirectoryForTesting(root)
  })

  test('creates, updates, lists, and removes task records', async () => {
    const created = await createTask({
      kind: 'shell',
      title: 'Build the project',
      background: true,
      metadata: { source: 'test' },
    })

    expect(created.outputPath).toBe(getTaskOutputPath(created.id, 'output.txt', root))
    expect(created.transcriptPath).toBe(getTaskTranscriptPath(created.id, root))
    expect(await getTask(created.id)).toEqual(created)
    expect(await listTasks()).toHaveLength(1)
    expect(getTaskStorePath(root)).toBe(path.join(root, 'tasks', 'tasks.jsonl'))

    const updated = await updateTask(created.id, {
      status: 'running',
      progressSummary: 'halfway there',
    })

    expect(updated).not.toBeNull()
    expect(updated?.status).toBe('running')
    expect(updated?.progressSummary).toBe('halfway there')

    const removed = await removeTask(created.id)
    expect(removed?.id).toBe(created.id)
    expect(await getTask(created.id)).toBeNull()
    expect(await listTasks()).toEqual([])
  })

  const seedFinished = async (counts: Partial<Record<TaskKind, number>>) => {
    const records = Object.entries(counts).flatMap(([kind, count]) => Array.from({ length: count }, (_, index) => ({
      id: `${kind}-${index}`,
      kind,
      title: `${kind} ${index}`,
      status: 'completed',
      background: false,
      createdAt: new Date(1_700_000_000_000 + index * 1_000).toISOString(),
      sessionId: 'old',
    })))
    await writeJsonlEntries(getTaskStorePath(root), records)
  }
  const readArchive = () => readJsonlEntries(getTaskArchivePath(root), (value) => value as { id: string })

  test('old finished tasks leave the list, and are still found by id', async () => {
    await seedFinished({ shell: 1_000, agent: 120, loop: 400 })
    const listed = await reconcileInterruptedTasks()
    expect(Object.fromEntries([...Map.groupBy(listed, ({ kind }) => kind)].map(([kind, list]) => [kind, list.length])))
      .toEqual({ shell: 200, agent: 120, loop: 400 })
    expect(await listTasks()).toEqual(listed)
    expect(listed.some(({ id }) => id === 'shell-999')).toBe(true)
    expect(await readArchive()).toHaveLength(800)
    expect((await getTask('shell-3'))?.title).toBe('shell 3')
    expect(await getTask('missing')).toBeNull()
    // Nothing more to do the next time.
    expect(await reconcileInterruptedTasks()).toEqual(listed)
    expect(await readArchive()).toHaveLength(800)
  })

  test('tidies up during a long session, but never what still runs', async () => {
    const running = await createTask({ kind: 'shell', title: 'dev server', background: true, status: 'running' })
    await seedFinished({ shell: 350 })
    await writeJsonlEntries(getTaskStorePath(root), [running, ...await listTasks()])
    await updateTask(running.id, { progressSummary: 'listening' })
    const listed = await listTasks()
    expect(listed).toHaveLength(201)
    expect(listed[0]).toMatchObject({ id: running.id, status: 'running', progressSummary: 'listening' })
  })

  test('whoever waits for the oldest task sees it finish, also when the list is tidied up then', async () => {
    const runtime = new TaskRuntime()
    const server = await runtime.createTask({ kind: 'shell', title: 'dev server', background: true, status: 'running' })
    const finished = Array.from({ length: 300 }, (_, index) => ({
      ...server, id: `later-${index}`, status: 'completed' as const, finishedAt: server.createdAt,
    }))
    await writeJsonlEntries(getTaskStorePath(root), [server, ...finished])
    await runtime.refresh()
    const waiting = runtime.waitForTasks([server.id])
    await runtime.updateTask(server.id, { status: 'completed', finishedAt: new Date(Date.now() + 1_000).toISOString() })
    expect((await waiting).map(({ id, status }) => [id, status])).toEqual([[server.id, 'completed']])
    expect(runtime.getSnapshot().tasks).toHaveLength(200)
  })

  test('an archived agent can be resumed, waited for and removed', async () => {
    await seedFinished({ agent: 400 })
    const runtime = new TaskRuntime()
    await runtime.initialize()
    expect(runtime.getSnapshot().tasks.some(({ id }) => id === 'agent-5')).toBe(false)
    expect((await runtime.waitForTasks(['agent-5'])).map(({ status }) => status)).toEqual(['completed'])
    await expect(runtime.waitForTasks(['missing'])).rejects.toThrow('Task not found: missing')

    expect((await reopenTask('agent-5', {}))?.status).toBe('running')
    expect((await getTask('agent-5'))?.status).toBe('running')
    expect(await reopenTask('agent-5', {})).toBeNull()
    expect((await removeTask('agent-5'))?.status).toBe('running')
    expect(await getTask('agent-5')).toBeNull()
  })

  test('concurrent updateTask calls do not lose updates', async () => {
    const count = 12
    const tasks: Awaited<ReturnType<typeof createTask>>[] = []
    for (let index = 0; index < count; index += 1) {
      tasks.push(
        await createTask({
          kind: 'shell',
          title: `Task ${index}`,
          background: true,
        }),
      )
    }

    await Promise.all(
      tasks.map((task, index) =>
        updateTask(task.id, {
          status: 'running',
          progressSummary: `progress-${index}`,
        }),
      ),
    )

    const stored = await listTasks()
    expect(stored).toHaveLength(count)
    for (let index = 0; index < count; index += 1) {
      const task = stored.find((record) => record.id === tasks[index]!.id)
      expect(task?.status).toBe('running')
      expect(task?.progressSummary).toBe(`progress-${index}`)
    }
  })

  test('concurrent createTask calls append every record', async () => {
    const created = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        createTask({
          kind: 'agent',
          title: `Parallel ${index}`,
          background: true,
        }),
      ),
    )

    const stored = await listTasks()
    expect(stored).toHaveLength(created.length)
    for (const task of created) {
      expect(stored.some((record) => record.id === task.id)).toBe(true)
    }
  })

  test('binds queued mutations to the data root active when requested', async () => {
    const alternateRoot = await mkdtemp(path.join(os.tmpdir(), 'gambit-task-store-alternate-'))

    try {
      const createPromise = createTask({
        kind: 'shell',
        title: 'Root-bound task',
        background: true,
      })
      setUserGambitDirectoryForTesting(alternateRoot)

      const created = await createPromise
      setUserGambitDirectoryForTesting(root)
      expect(await getTask(created.id)).toEqual(created)

      const updatePromise = updateTask(created.id, { status: 'running' })
      setUserGambitDirectoryForTesting(alternateRoot)

      const updated = await updatePromise
      expect(updated?.status).toBe('running')
    } finally {
      setUserGambitDirectoryForTesting(root)
      await rm(alternateRoot, { recursive: true, force: true })
    }
  })

  test('rejects empty task titles', async () => {
    await expect(
      createTask({
        kind: 'agent',
        title: '   ',
        background: false,
      }),
    ).rejects.toThrow('Task title must not be empty.')
  })

  afterEach(async () => {
    setWorkspaceRootForTesting(originalWorkspaceRoot)
    setUserGambitDirectoryForTesting(null)
    await rm(root, { recursive: true, force: true })
  })
})
