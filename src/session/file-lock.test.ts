import { afterEach, beforeEach, expect, test } from 'bun:test'
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { withFileLock } from './file-lock'

let root = ''
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'gambit-file-lock-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

test('separate processes do not lose each other\'s updates', async () => {
  const target = path.join(root, 'counter')
  await writeFile(target, '0')
  const script = path.join(root, 'worker.ts')
  await writeFile(script, `
    import { withFileLock } from ${JSON.stringify(path.join(import.meta.dir, 'file-lock.ts'))}
    for (let i = 0; i < 15; i++) await withFileLock(${JSON.stringify(target)}, async () => {
      const value = Number(await Bun.file(${JSON.stringify(target)}).text())
      await Bun.sleep(1)
      await Bun.write(${JSON.stringify(target)}, String(value + 1))
    })
  `)
  const workers = Array.from({ length: 3 }, () => Bun.spawn([process.execPath, 'run', script]))
  expect(await Promise.all(workers.map((worker) => worker.exited))).toEqual([0, 0, 0])
  expect(await Bun.file(target).text()).toBe('45')
})

test('takes over a lock whose owner is gone and releases on failure', async () => {
  const target = path.join(root, 'store')
  const dead = Bun.spawn([process.execPath, '--version'], { stdout: 'ignore' })
  await dead.exited
  await writeFile(`${target}.lock`, `${dead.pid}:gone`)
  await expect(withFileLock(target, async () => { throw new Error('boom') })).rejects.toThrow('boom')
  await expect(access(`${target}.lock`)).rejects.toThrow()
})
