import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { getMemoryDirectory, getMemoryIndexPath } from './memory-paths'
import { MemoryStore } from './memory-store'
import type { CreateMemoryInput } from './memory-types'

let tempRoot: string
let projectA: string
let projectB: string

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), 'gambit-memory-store-'))
  projectA = path.join(tempRoot, 'a')
  projectB = path.join(tempRoot, 'b')
  await mkdir(path.join(projectA, '.git'), { recursive: true })
  await mkdir(path.join(projectB, '.git'), { recursive: true })
  setUserGambitDirectoryForTesting(path.join(tempRoot, 'data'))
})

afterEach(async () => {
  setUserGambitDirectoryForTesting(null)
  await rm(tempRoot, { recursive: true, force: true })
})

function memory(overrides: Partial<CreateMemoryInput> = {}): CreateMemoryInput {
  return { name: 'Commit language', description: 'Write commits in Spanish', type: 'feedback', content: 'Write commits in Spanish', ...overrides }
}

async function contents(store: MemoryStore): Promise<string[]> {
  return (await store.list()).map((record) => record.content).sort()
}

test('saves a memory, lists it in the index, and replaces it by name', async () => {
  const store = new MemoryStore(projectA)
  const first = await store.save(memory())
  expect(first.created).toBe(true)

  const second = await store.save(memory({ name: 'commit LANGUAGE', content: 'Write commits in French' }))
  expect(second.created).toBe(false)
  expect(second.record.filePath).toBe(first.record.filePath)
  expect(await contents(store)).toEqual(['Write commits in French'])

  expect(await Bun.file(getMemoryIndexPath()).text()).toContain('(commit-language.md) (feedback) — Write commits in Spanish')
})

test('preferences apply in every project, project memories only where they were saved', async () => {
  const a = new MemoryStore(projectA)
  const b = new MemoryStore(projectB)
  await a.save(memory())
  await a.save(memory({ name: 'Deploy target', type: 'project', content: 'A deploys to Fly' }))
  await b.save(memory({ name: 'Deploy target', type: 'project', content: 'B deploys to AWS' }))

  expect(await contents(a)).toEqual(['A deploys to Fly', 'Write commits in Spanish'])
  expect(await contents(b)).toEqual(['B deploys to AWS', 'Write commits in Spanish'])

  // Forgetting B's memory cannot reach A's one of the same name.
  await b.remove('Deploy target')
  expect(await b.remove('Deploy target')).toBeNull()
  expect(await contents(a)).toContain('A deploys to Fly')
})

test('a subdirectory of a repository shares its project memories', async () => {
  const nested = path.join(projectA, 'packages', 'cli')
  await mkdir(nested, { recursive: true })
  await new MemoryStore(projectA).save(memory({ type: 'project', content: 'shared' }))
  expect(await contents(new MemoryStore(nested))).toEqual(['shared'])
})

test('forgets by name or file name', async () => {
  const store = new MemoryStore(projectA)
  await store.save(memory())
  expect((await store.remove('commit-language.md'))?.name).toBe('Commit language')
  expect(await store.list()).toEqual([])
  expect(await Bun.file(getMemoryIndexPath()).text()).toContain('No memories saved yet.')
})

test('names that map to the same file, or to the index, are kept apart', async () => {
  const store = new MemoryStore(projectA)
  await store.save(memory({ name: 'Memory', content: 'one' }))
  await store.save(memory({ name: 'memory!', content: 'two' }))
  await store.save(memory({ name: '日本語で返信', content: 'three' }))
  await store.save(memory({ name: '🚀', content: 'four' }))
  await store.save(memory({ name: '"quoted"', content: 'five' }))

  const records = await store.list()
  expect(records.map((record) => record.name).sort()).toEqual(['"quoted"', 'Memory', 'memory!', '日本語で返信', '🚀'].sort())
  expect(records).toHaveLength(5)
})

test('reads memories people write by hand', async () => {
  await mkdir(getMemoryDirectory(), { recursive: true })
  await writeFile(path.join(getMemoryDirectory(), 'tabs.md'), '# Always indent with tabs\n\nNever spaces.\n')
  await writeFile(path.join(getMemoryDirectory(), 'nested.md'), '---\nname: Nested\ndescription: d\nmetadata:\n  type: user\n---\nbody\n')
  await writeFile(path.join(getMemoryDirectory(), 'empty.md'), '')

  const records = await new MemoryStore(projectA).list()
  expect(records.find((record) => record.name === 'tabs')).toMatchObject({
    description: 'Always indent with tabs',
    type: 'feedback',
  })
  expect(records.find((record) => record.name === 'Nested')?.type).toBe('user')
  expect(records).toHaveLength(2)
})

test('notes that share their first words do not overwrite each other', async () => {
  const store = new MemoryStore(projectA)
  const first = await store.addNote('Always run the tests before you push to main')
  const second = await store.addNote('Always run the tests before you tag a release')
  const repeated = await store.addNote('Always run the tests before you push to main')

  expect(second.filePath).not.toBe(first.filePath)
  expect(repeated.filePath).toBe(first.filePath)
  expect(await contents(store)).toEqual([first.content, second.content].sort())
})

test('parallel saves all reach the disk and the index', async () => {
  const stores = [new MemoryStore(projectA), new MemoryStore(projectB)]
  await Promise.all(Array.from({ length: 20 }, (_, index) => stores[index % 2]!.save(memory({ name: `same!${'?'.repeat(index)}` }))))

  expect((await readdir(getMemoryDirectory())).filter((file) => file !== 'MEMORY.md')).toHaveLength(20)
  expect((await Bun.file(getMemoryIndexPath()).text()).match(/^- /gm)).toHaveLength(20)
})
