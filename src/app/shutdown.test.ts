import { expect, test } from 'bun:test'

import { onShutdown, runShutdownTasks } from './shutdown'

test('waits for every task, but never for long', async () => {
  const done: string[] = []
  const remove = [
    onShutdown(async () => { done.push('one') }),
    onShutdown(async () => { throw new Error('must not stop the others') }),
    onShutdown(async () => {
      await Bun.sleep(5)
      done.push('two')
    }),
  ]
  await runShutdownTasks(5_000)
  expect(done).toEqual(['one', 'two'])

  remove.push(onShutdown(() => new Promise(() => {})))
  const started = performance.now()
  await runShutdownTasks(50)
  expect(performance.now() - started).toBeLessThan(2_000)
  for (const undo of remove) undo()
})
