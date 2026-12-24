import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { getTaskStorePath } from '../src/session/session-paths'
import { setUserGambitDirectoryForTesting } from '../src/session/user-data-paths'
import { TaskRuntime } from '../src/tasks/task-runtime'

const root = await mkdtemp(path.join(tmpdir(), 'gambit-progress-'))
setUserGambitDirectoryForTesting(root)
try {
  const file = getTaskStorePath()
  await mkdir(path.dirname(file), { recursive: true })
  const history = Array.from({ length: 500 }, (_, i) =>
    JSON.stringify({
      id: String(i),
      kind: 'agent',
      title: 'History',
      background: true,
      createdAt: new Date(i).toISOString(),
      status: 'completed',
    }),
  )
  await Bun.write(file, history.join('\n') + '\n')
  const runtime = new TaskRuntime()
  await runtime.initialize()
  const tasks = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      runtime.createTask({
        title: 'Agent ' + i,
        kind: 'agent',
        status: 'running',
        background: true,
      }),
    ),
  )
  for (let sample = 0; sample < 5; sample++) {
    const start = performance.now()
    for (let step = 0; step < 10; step++) {
      await Promise.all(
        tasks.map((task) =>
          runtime.updateTask(task.id, { progressSummary: sample + '/' + step }),
        ),
      )
    }
    const elapsed = performance.now() - start
    const records = runtime.getSnapshot().tasks
    if (
      records.length !== 508 ||
      records.filter((t) => t.progressSummary === sample + '/9').length !== 8
    ) {
      throw new Error('Lost progress updates')
    }
    console.log('80 progress updates in ' + elapsed.toFixed(1) + ' ms')
  }
} finally {
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true })
}
