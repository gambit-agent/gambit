import { afterEach, beforeEach, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { chmod, mkdtemp, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { FileHistory, readFileBytes } from './file-history'

let root = ''
const at = (name: string) => path.join(root, name)
const read = async (name: string) => {
  const bytes = await readFileBytes(at(name))
  return bytes && new TextDecoder().decode(bytes)
}

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'gambit-file-history-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

test('undoes edits, new files and deletions, and can bring them back twice', async () => {
  const history = new FileHistory()
  await Bun.write(at('a.txt'), 'original\r\n')
  await Bun.write(at('gone.bin'), new Uint8Array([0, 255, 10]))
  await history.change(at('a.txt'), 'before the message', 1)
  await history.change(at('a.txt'), 'first', 10)
  await history.change(at('a.txt'), 'second', 11)
  await history.change(at('deep/new.txt'), 'new', 12)
  await history.change(at('gone.bin'), null, 13)

  for (let round = 0; round < 2; round += 1) {
    const undo = await history.undoSince(round === 0 ? 10 : Date.now() - 60_000)
    expect(undo.restored.map((file) => path.basename(file)).sort()).toEqual(['a.txt', 'gone.bin', 'new.txt'])
    expect(undo.skipped).toEqual([])
    expect([await read('a.txt'), await read('deep/new.txt')]).toEqual(['before the message', null])
    expect(await readFileBytes(at('gone.bin'))).toEqual(new Uint8Array([0, 255, 10]))

    expect((await history.redo(undo.redo)).restored).toHaveLength(3)
    expect([await read('a.txt'), await read('deep/new.txt'), await read('gone.bin')]).toEqual(['second', 'new', null])
  }
  // Further back, over the redone changes.
  await history.undoSince(0)
  expect(await read('a.txt')).toBe('original\r\n')
})

test('never overwrites what someone else wrote', async () => {
  const history = new FileHistory()
  await history.change(at('user.txt'), 'gambit', 10)
  await Bun.write(at('user.txt'), 'the user went on')
  await history.change(at('shared.txt'), 'job two', 10)
  await history.change(at('shared.txt'), 'job two and the older job one', 5)
  await history.change(at('mine.txt'), 'mine', 10)
  const undo = await history.undoSince(10)
  expect(undo.skipped.map(({ path: file, reason }) => [path.basename(file), reason])).toEqual([
    ['user.txt', 'changed-since'], ['shared.txt', 'other-job'],
  ])
  expect([await read('user.txt'), await read('shared.txt'), await read('mine.txt')])
    .toEqual(['the user went on', 'job two and the older job one', null])

  await Bun.write(at('mine.txt'), 'written after the undo')
  expect((await history.redo(undo.redo)).skipped).toHaveLength(1)
  expect(await read('mine.txt')).toBe('written after the undo')
})

test('a file that is already back is no problem', async () => {
  const history = new FileHistory()
  await Bun.write(at('a.txt'), 'same')
  await history.change(at('a.txt'), 'other', 10)
  await Bun.write(at('a.txt'), 'same')
  expect(await history.undoSince(10)).toMatchObject({ restored: [], skipped: [] })
})

test('lists changes, also those someone else makes to the same files', async () => {
  const history = new FileHistory()
  const list = async () => (await history.listChanges(0, root)).map(({ path: file, status, additions, removals }) => [file, status, additions, removals])
  await Bun.write(at('a.txt'), 'one\ntwo\n')
  await history.change(at('a.txt'), 'one\n2\n', 1)
  await history.change(at('new.txt'), 'new\n', 1)
  const added = ['new.txt', 'added', 1, 0]
  expect(await list()).toEqual([['a.txt', 'modified', 1, 1], added])
  expect(await list()).toEqual([['a.txt', 'modified', 1, 1], added])
  // As long as before, by Gambit and right away.
  await history.change(at('a.txt'), 'uno\n2\n', 1)
  expect(await list()).toEqual([['a.txt', 'modified', 2, 2], added])
  await Bun.write(at('a.txt'), 'one\ntwo\nthree\n')
  await rm(at('new.txt'))
  expect(await list()).toEqual([['a.txt', 'modified', 1, 0]])
  await history.undoSince(0)
  expect(await list()).toEqual([['a.txt', 'modified', 1, 0]])
})

test('says so when it had to forget', async () => {
  const history = new FileHistory(1_000)
  // Random, because what is remembered is compressed.
  const noise = () => randomBytes(675).toString('base64')
  const second = noise()
  await Bun.write(at('big.txt'), noise())
  await history.change(at('big.txt'), second, 1)
  await history.change(at('big.txt'), 'z', 2)
  expect((await history.undoSince(2)).incomplete).toBe(false)
  expect((await history.undoSince(1)).incomplete).toBe(true)
  expect(await read('big.txt')).toBe(second)
})

test.skipIf(process.platform === 'win32')('a restored script can still be run', async () => {
  const history = new FileHistory()
  await Bun.write(at('run.sh'), 'echo hi')
  await chmod(at('run.sh'), 0o755)
  await history.change(at('run.sh'), null, 1)
  await history.undoSince(1)
  expect((await stat(at('run.sh'))).mode & 0o777).toBe(0o755)
})
