import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { createEnvironmentDescriber, describeEnvironment } from './environment-context'

let root = ''
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'gambit-environment-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

test('states the directory, date and git state', async () => {
  Bun.spawnSync(['git', 'init', '-b', 'topic'], { cwd: root })
  for (let index = 0; index < 25; index += 1) await writeFile(path.join(root, `file-${index}`), '')

  const text = await describeEnvironment(root, new Date(2026, 0, 5, 23, 30))

  expect(text).toContain(`Working directory: ${root}`)
  expect(text).toContain("Today's date: 2026-01-05")
  expect(text).toContain('topic')
  expect(text).toContain('and 5 more')
})

test('works outside a repository and stays stable within a conversation', async () => {
  const describe = createEnvironmentDescriber(root)
  const first = await describe('a')
  expect(first).toContain('not a git repository')

  Bun.spawnSync(['git', 'init', '-b', 'topic'], { cwd: root })
  expect(await describe('a')).toBe(first)
  expect(await describe('b')).toContain('topic')
})
