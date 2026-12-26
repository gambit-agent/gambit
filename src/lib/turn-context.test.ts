import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { formatLocalTime, parseGitStatus, TurnContext } from './turn-context'

let root = ''
const git = (...args: string[]) => {
  const result = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
}
const write = (file: string, content: string) => writeFile(path.join(root, file), content)

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-turn-context-')))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** The lines about changes, after `act` ran between two turns. */
async function changesAfter(act: () => Promise<void> | void): Promise<string[]> {
  const context = new TurnContext(root)
  // Git can take longer than usual while the whole suite runs.
  context.waitMs = 10_000
  await context.remember('c')
  await act()
  return (await context.describe('c', 'Normal')).split('\n').slice(3)
}

test('states local time with its zone', () => {
  expect(formatLocalTime(new Date(2026, 11, 26, 8, 5))).toMatch(/^Saturday 2026-12-26 08:05 \(.+, UTC[+-]\d\d:\d\d\)$/)
})

test('reads paths with spaces and renames', () => {
  const zeros = 'N... 100644 100644 100644 aaa bbb'
  expect(parseGitStatus([
    '# branch.oid abc', '# branch.head main', `1 .M ${zeros} my file.txt`, `2 R. ${zeros} R100 new name.txt`, 'old name.txt', '? extra', '',
  ].join('\0'))).toEqual({
    commit: 'abc',
    branch: 'main',
    files: [
      { path: 'my file.txt', state: 'modified' },
      { path: 'new name.txt', state: 'modified' },
      { path: 'extra', state: 'new' },
    ],
  })
})

test('reports what changed between turns, and nothing else', async () => {
  await write('a.txt', 'a')
  await write('b.txt', 'b')
  git('init', '-b', 'main')
  git('add', '.')
  git('commit', '-m', 'first')
  await write('a.txt', 'edited by the agent')

  expect(await changesAfter(() => {})).toEqual([])
  // Already modified, so only the file itself shows the second edit.
  expect(await changesAfter(() => write('a.txt', 'edited again by the user'))).toEqual(['- modified: a.txt'])
  expect(await changesAfter(async () => {
    await write('new file.txt', '')
    await rm(path.join(root, 'b.txt'))
  })).toEqual(['- deleted: b.txt', '- new: new file.txt'])
  expect(await changesAfter(() => git('checkout', '--', 'b.txt'))).toEqual(['- back to the committed version: b.txt'])

  const committed = await changesAfter(() => {
    git('switch', '-c', 'topic')
    git('commit', '-am', 'user commit')
  })
  expect(committed[0]).toBe('- Branch: main -> topic')
  expect(committed[1]).toMatch(/^- Latest commit: \w{7} -> \w{7}$/)
  expect(committed[2]).toContain('user commit')
  expect(committed).toHaveLength(3)
}, 20_000)

test('says nothing about changes outside a repository or in another conversation', async () => {
  expect(await changesAfter(() => write('a.txt', 'a'))).toEqual([])
  git('init', '-b', 'main')
  const context = new TurnContext(root)
  await context.remember('one')
  await write('b.txt', 'b')
  expect((await context.describe('two', 'Auto-accept')).split('\n')).toEqual([expect.any(String), 'Permission mode: Auto'])
})
