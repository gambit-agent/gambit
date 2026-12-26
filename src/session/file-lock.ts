import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { reportWarning } from '../lib/diagnostics'
import { generateId } from '../lib/id'
import { isProcessAlive } from '../lib/process-owner'

const RETRY_MIN_MS = 4
const RETRY_MAX_MS = 40
/** Critical sections take milliseconds; anything this old was abandoned. */
const STALE_LOCK_MS = 30_000
const ACQUIRE_TIMEOUT_MS = 10_000

/** EEXIST is a held lock; Windows reports EPERM/EACCES/EBUSY while one is being deleted. */
const CONTENDED_CODES = new Set(['EEXIST', 'EPERM', 'EACCES', 'EBUSY'])

/**
 * Run `task` while holding an exclusive lock on `targetPath` across processes.
 * The in-process serial queues only order one process's writers; two Gambit
 * windows rewriting the same file would still drop each other's records.
 */
export async function withFileLock<T>(
  targetPath: string,
  task: () => Promise<T>,
  options: { timeoutMs?: number } = {},
): Promise<T> {
  const lockPath = `${targetPath}.lock`
  const token = `${process.pid}:${generateId()}`
  await mkdir(path.dirname(targetPath), { recursive: true })

  const deadline = Date.now() + (options.timeoutMs ?? ACQUIRE_TIMEOUT_MS)
  let held = false
  while (!held) {
    try {
      await writeFile(lockPath, token, { flag: 'wx' })
      held = true
    } catch (error) {
      if (!CONTENDED_CODES.has((error as NodeJS.ErrnoException).code ?? '')) throw error
      if (Date.now() >= deadline) {
        // Losing an update is possible here, but refusing to write would lose
        // it for certain.
        reportWarning(`Timed out waiting for ${lockPath}; continuing without it.`)
        break
      }
      if (await isAbandoned(lockPath)) await discardLock(lockPath)
      await Bun.sleep(RETRY_MIN_MS + Math.random() * (RETRY_MAX_MS - RETRY_MIN_MS))
    }
  }

  try {
    return await task()
  } finally {
    if (held) await releaseLock(lockPath, token)
  }
}

async function isAbandoned(lockPath: string): Promise<boolean> {
  try {
    const [content, info] = await Promise.all([readFile(lockPath, 'utf8'), stat(lockPath)])
    if (Date.now() - info.mtimeMs > STALE_LOCK_MS) return true
    const pid = Number.parseInt(content, 10)
    // An empty file is a lock whose owner has not written its pid yet.
    return Number.isInteger(pid) && !isProcessAlive(pid)
  } catch {
    return false
  }
}

/** Rename first so that of several waiters, only one removes a given lock. */
async function discardLock(lockPath: string): Promise<void> {
  const discarded = `${lockPath}.${generateId()}`
  try {
    await rename(lockPath, discarded)
    await rm(discarded, { force: true })
  } catch {
    // Another waiter got there first.
  }
}

async function releaseLock(lockPath: string, token: string): Promise<void> {
  try {
    if ((await readFile(lockPath, 'utf8')) === token) await rm(lockPath, { force: true })
  } catch {
    // Already discarded as stale by another process.
  }
}
