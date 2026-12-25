import { afterEach, describe, expect, test } from 'bun:test'
import { chmod, lstat, mkdtemp, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import {
  appendJsonlEntry,
  readJsonlEntries,
  readJsonlTailEntries,
  readRawJsonlEntries,
  renameWithRetry,
  writeJsonlEntries,
} from './jsonl'

describe('jsonl helpers', () => {
  let root = ''

  afterEach(async () => {
    if (!root) {
      return
    }
    await rm(root, { recursive: true, force: true })
  })

  test('writes and reads structured entries', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'gambit-jsonl-'))
    const filePath = path.join(root, 'records.jsonl')

    await writeJsonlEntries(filePath, [{ id: 1 }, { id: 2 }])
    await appendJsonlEntry(filePath, { id: 3 })
    await writeFile(filePath, `${await Bun.file(filePath).text()}not-json\n`, 'utf8')

    const entries = await readJsonlEntries(filePath, (value) => {
      if (typeof value === 'object' && value !== null && 'id' in value) {
        const candidate = value as { id?: unknown }
        if (typeof candidate.id === 'number') {
          return candidate.id
        }
      }
      return null
    })

    expect(entries).toEqual([1, 2, 3])
  })

  test('reads only the requested JSONL tail entries', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'gambit-jsonl-'))
    const filePath = path.join(root, 'records.jsonl')
    await writeJsonlEntries(filePath, Array.from({ length: 20 }, (_, index) => ({ id: index + 1 })))

    const entries = await readJsonlTailEntries(filePath, 3, (value) => {
      if (typeof value === 'object' && value !== null && 'id' in value) {
        const candidate = value as { id?: unknown }
        return typeof candidate.id === 'number' ? candidate.id : null
      }
      return null
    })

    expect(entries).toEqual([18, 19, 20])
  })

  test('preserves JSON values and recovers after malformed lines and rejected transforms', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'gambit-jsonl-'))
    const filePath = path.join(root, 'records.jsonl')
    await writeFile(filePath, [
      '  {"text":"escaped\\nnewline and café"}  ',
      '',
      'not-json',
      'null',
      'false',
      '42',
      '[1,2]',
      '"skip"',
      '"throw"',
      '{"last":true}',
    ].join('\r\n'), 'utf8')
    const entries = await readJsonlEntries(filePath, (value) => {
      if (value === 'throw') throw new Error('Rejected record')
      return value === 'skip' ? null : { value }
    })
    expect(entries).toEqual([
      { value: { text: 'escaped\nnewline and café' } },
      { value: null },
      { value: false },
      { value: 42 },
      { value: [1, 2] },
      { value: { last: true } },
    ])
  })

  test('rewrites the file through a sibling temp file instead of truncating it in place', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'gambit-jsonl-'))
    const filePath = path.join(root, 'records.jsonl')

    await writeJsonlEntries(filePath, [{ id: 1 }])
    const before = await stat(filePath)

    await writeJsonlEntries(filePath, [{ id: 1 }, { id: 2 }, { id: 3 }])
    const after = await stat(filePath)

    // An in-place truncating write keeps the inode; a temp-file + rename
    // swap replaces it, which is what makes concurrent readers safe.
    expect(after.ino).not.toBe(before.ino)
    expect(await readRawJsonlEntries<{ id: number }>(filePath)).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }])
    // No temp files are left behind in the target directory.
    expect(await readdir(root)).toEqual(['records.jsonl'])
  })

  test('leaves the previous file intact when an entry cannot be serialized', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'gambit-jsonl-'))
    const filePath = path.join(root, 'records.jsonl')
    await writeJsonlEntries(filePath, [{ id: 1 }])

    await expect(writeJsonlEntries(filePath, [{ id: 2 }, undefined])).rejects.toThrow(
      'JSONL entries must be serializable.',
    )

    expect(await readRawJsonlEntries<{ id: number }>(filePath)).toEqual([{ id: 1 }])
    expect(await readdir(root)).toEqual(['records.jsonl'])
  })

  test('creates missing parent directories and writes an empty file for no entries', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'gambit-jsonl-'))
    const filePath = path.join(root, 'nested', 'deeper', 'records.jsonl')

    await writeJsonlEntries(filePath, [{ id: 1 }, { id: 2 }])
    expect(await readRawJsonlEntries<{ id: number }>(filePath)).toEqual([{ id: 1 }, { id: 2 }])

    await writeJsonlEntries(filePath, [])
    expect(await Bun.file(filePath).text()).toBe('')
    expect(await readRawJsonlEntries<{ id: number }>(filePath)).toEqual([])
    expect(await readdir(path.dirname(filePath))).toEqual(['records.jsonl'])
  })

  test('retries a rename that hits a transient sharing violation', async () => {
    let attempts = 0
    await renameWithRetry('from', 'to', async () => {
      attempts += 1
      if (attempts < 3) throw Object.assign(new Error('busy'), { code: 'EPERM' })
    })
    expect(attempts).toBe(3)
  })

  test('does not retry a rename that fails for a permanent reason', async () => {
    let attempts = 0
    await expect(
      renameWithRetry('from', 'to', async () => {
        attempts += 1
        throw Object.assign(new Error('gone'), { code: 'ENOENT' })
      }),
    ).rejects.toThrow('gone')
    expect(attempts).toBe(1)
  })

  test.skipIf(process.platform === 'win32')('keeps the permissions and symlink of an existing store', async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'gambit-jsonl-'))
    const target = path.join(root, 'target.jsonl')
    const link = path.join(root, 'link.jsonl')
    await writeJsonlEntries(target, [{ id: 1 }])
    await chmod(target, 0o600)
    await symlink(target, link)

    await writeJsonlEntries(link, [{ id: 2 }])

    expect((await lstat(link)).isSymbolicLink()).toBe(true)
    expect((await stat(target)).mode & 0o777).toBe(0o600)
    expect(await readRawJsonlEntries<{ id: number }>(target)).toEqual([{ id: 2 }])
  })
})
