import { randomUUID } from 'node:crypto'
import { appendFile, chmod, mkdir, realpath, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'

export type JsonlTransform<T> = (value: unknown) => T | null

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function ensureParentDirectory(filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
}

function serializeJsonlEntry(entry: unknown): string {
  const line = JSON.stringify(entry)
  if (line === undefined) {
    throw new Error('JSONL entries must be serializable.')
  }
  return line
}

export async function appendJsonlEntry(filePath: string, entry: unknown): Promise<void> {
  await ensureParentDirectory(filePath)
  await appendFile(filePath, `${serializeJsonlEntry(entry)}\n`, 'utf8')
}

export async function appendJsonlEntries(filePath: string, entries: readonly unknown[]): Promise<void> {
  if (entries.length === 0) {
    return
  }

  await ensureParentDirectory(filePath)
  await appendFile(filePath, `${entries.map(serializeJsonlEntry).join('\n')}\n`, 'utf8')
}

export async function readJsonlEntries<T>(filePath: string, transform: JsonlTransform<T>): Promise<T[]> {
  let raw = ''

  try {
    raw = await Bun.file(filePath).text()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw error
  }

  return parseJsonlLines(raw, transform)
}

export async function readRawJsonlEntries<T>(filePath: string): Promise<T[]> {
  return readJsonlEntries<T>(filePath, (value) => {
    if (!isRecord(value)) {
      return null
    }
    return value as T
  })
}

export async function readJsonlTailEntries<T>(
  filePath: string,
  maxEntries: number,
  transform: JsonlTransform<T>,
): Promise<T[]> {
  if (maxEntries <= 0) {
    return []
  }

  const file = Bun.file(filePath)
  if (!(await file.exists())) {
    return []
  }

  let windowBytes = 64 * 1024
  const maxWindowBytes = 8 * 1024 * 1024
  const fileSize = file.size

  while (true) {
    const start = Math.max(0, fileSize - windowBytes)
    let raw = await file.slice(start, fileSize).text()
    if (start > 0) {
      const newlineIndex = raw.indexOf('\n')
      raw = newlineIndex >= 0 ? raw.slice(newlineIndex + 1) : ''
    }

    const entries = parseJsonlLines(raw, transform)
    if (entries.length >= maxEntries || start === 0 || windowBytes >= maxWindowBytes) {
      return entries.slice(-maxEntries)
    }
    windowBytes *= 2
  }
}

export async function readRawJsonlTailEntries<T>(filePath: string, maxEntries: number): Promise<T[]> {
  return readJsonlTailEntries<T>(filePath, maxEntries, (value) => {
    if (!isRecord(value)) {
      return null
    }
    return value as T
  })
}

/**
 * Windows refuses to replace a file another process has open without delete
 * sharing (antivirus, indexers, backup tools). Those holds last milliseconds,
 * so back off briefly before treating the failure as real.
 */
const RENAME_RETRY_DELAYS_MS = [10, 25, 50, 100, 200, 400]
const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

/** `rename` with a bounded retry on transient sharing violations. */
export async function renameWithRetry(
  from: string,
  to: string,
  renameFile: (from: string, to: string) => Promise<void> = rename,
): Promise<void> {
  for (const delayMs of RENAME_RETRY_DELAYS_MS) {
    try {
      return await renameFile(from, to)
    } catch (error) {
      if (!TRANSIENT_RENAME_CODES.has((error as NodeJS.ErrnoException).code ?? '')) {
        throw error
      }
      await Bun.sleep(delayMs)
    }
  }
  await renameFile(from, to)
}

/** Follow a symlinked store so a rewrite updates its target, not the link. */
async function resolveRewriteTarget(filePath: string): Promise<{ targetPath: string; mode?: number }> {
  try {
    const targetPath = await realpath(filePath)
    return { targetPath, mode: (await stat(targetPath)).mode & 0o777 }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { targetPath: filePath }
    }
    throw error
  }
}

export async function writeJsonlEntries(filePath: string, entries: readonly unknown[]): Promise<void> {
  // Serialize before touching the filesystem so an unserializable entry cannot
  // truncate the existing transcript or leave a stray temp file behind.
  const content = entries.length === 0 ? '' : `${entries.map(serializeJsonlEntry).join('\n')}\n`

  await ensureParentDirectory(filePath)

  // Write to a sibling temp file and rename over the target. rename(2) is
  // atomic within a directory, so concurrent readers see either the old file
  // or the new one, never a truncated one.
  const { targetPath, mode } = await resolveRewriteTarget(filePath)
  const tempPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`

  try {
    // Create the temp file empty so restricted permissions are in place before
    // any content lands in it.
    await Bun.write(tempPath, '')
    if (mode !== undefined) {
      await chmod(tempPath, mode)
    }
    await appendFile(tempPath, content, 'utf8')
    await renameWithRetry(tempPath, targetPath)
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {})
    throw error
  }
}

function parseJsonlLines<T>(raw: string, transform: JsonlTransform<T>): T[] {
  const entries: T[] = []
  const lines = raw.split(/\r?\n/)

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }

    try {
      const transformed = transform(JSON.parse(trimmed))
      if (transformed !== null) {
        entries.push(transformed)
      }
    } catch {
      // Ignore malformed lines so a single bad record does not block the store.
    }
  }

  return entries
}
