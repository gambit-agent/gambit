import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { getWorkspaceFiles } from './workspace-files'

let tempRoot: string
const originalWorkspaceRoot = workspaceRoot

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), 'gambit-workspace-files-'))
  setWorkspaceRootForTesting(tempRoot)
})

afterEach(async () => {
  setWorkspaceRootForTesting(originalWorkspaceRoot)
  await rm(tempRoot, { recursive: true, force: true })
})

describe('getWorkspaceFiles', () => {
  test('lists only regular files, relative and sorted, skipping excluded directories', async () => {
    await mkdir(path.join(tempRoot, 'src', 'nested', 'empty-dir'), { recursive: true })
    await mkdir(path.join(tempRoot, 'node_modules', 'dep'), { recursive: true })
    await mkdir(path.join(tempRoot, '.git'), { recursive: true })
    await writeFile(path.join(tempRoot, 'src', 'nested', 'b.ts'), 'b', 'utf8')
    await writeFile(path.join(tempRoot, 'src', 'a.ts'), 'a', 'utf8')
    await writeFile(path.join(tempRoot, 'README.md'), 'readme', 'utf8')
    await writeFile(path.join(tempRoot, 'node_modules', 'dep', 'index.js'), 'x', 'utf8')
    await writeFile(path.join(tempRoot, '.git', 'HEAD'), 'ref', 'utf8')

    const files = await getWorkspaceFiles(true)

    expect(files).toEqual(['README.md', 'src/a.ts', 'src/nested/b.ts'])
  })

  test('includes symlinked files and skips broken and directory links', async () => {
    await mkdir(path.join(tempRoot, 'real'), { recursive: true })
    await writeFile(path.join(tempRoot, 'real', 'target.ts'), 'target', 'utf8')

    // Dirents are lstat-based, so these report isFile() === false; without the
    // follow-up stat the linked file disappears from `@` completion.
    try {
      await symlink(path.join(tempRoot, 'real', 'target.ts'), path.join(tempRoot, 'link.ts'))
      await symlink(path.join(tempRoot, 'real'), path.join(tempRoot, 'dir-link'), 'dir')
      await symlink(path.join(tempRoot, 'missing.ts'), path.join(tempRoot, 'broken.ts'))
    } catch {
      // Windows refuses symlink() without Developer Mode or elevation.
      return
    }

    const files = await getWorkspaceFiles(true)

    expect(files).toContain('link.ts')
    expect(files).toContain('real/target.ts')
    expect(files).not.toContain('dir-link')
    expect(files).not.toContain('broken.ts')
  })

  test('returns the cached listing until a refresh is forced', async () => {
    await writeFile(path.join(tempRoot, 'first.ts'), '1', 'utf8')
    const first = await getWorkspaceFiles(true)
    expect(first).toEqual(['first.ts'])

    await writeFile(path.join(tempRoot, 'second.ts'), '2', 'utf8')
    expect(await getWorkspaceFiles()).toBe(first)
    expect(await getWorkspaceFiles(true)).toEqual(['first.ts', 'second.ts'])
  })

  test('invalidates the listing when the active workspace changes', async () => {
    await writeFile(path.join(tempRoot, 'first.ts'), '1', 'utf8')
    expect(await getWorkspaceFiles(true)).toEqual(['first.ts'])
    const otherRoot = path.join(tempRoot, 'other')
    await mkdir(otherRoot)
    await writeFile(path.join(otherRoot, 'second.ts'), '2', 'utf8')
    setWorkspaceRootForTesting(otherRoot)
    expect(await getWorkspaceFiles()).toEqual(['second.ts'])
  })

  test('skips excluded directories inside nested packages', async () => {
    await mkdir(path.join(tempRoot, 'packages', 'app', 'node_modules'), { recursive: true })
    await writeFile(path.join(tempRoot, 'packages', 'app', 'node_modules', 'dep.js'), 'x')
    await writeFile(path.join(tempRoot, 'packages', 'app', 'index.ts'), 'x')
    expect(await getWorkspaceFiles(true)).toEqual(['packages/app/index.ts'])
  })

  test('keeps the active workspace cached when scans overlap', async () => {
    await writeFile(path.join(tempRoot, 'first.ts'), '1')
    const otherRoot = path.join(tempRoot, 'other')
    await mkdir(otherRoot)
    await writeFile(path.join(otherRoot, 'second.ts'), '2')
    const firstScan = getWorkspaceFiles(true)
    setWorkspaceRootForTesting(otherRoot)
    const secondScan = getWorkspaceFiles()
    const [, secondFiles] = await Promise.all([firstScan, secondScan])
    expect(secondFiles).toEqual(['second.ts'])
    expect(await getWorkspaceFiles()).toBe(secondFiles)
  })
})
