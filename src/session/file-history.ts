import { chmod, mkdir, stat, unlink } from 'node:fs/promises'
import path from 'node:path'

/**
 * Remembers what Gambit's own tools changed, so that rewinding a conversation
 * can take the files back with it. Changes made by shell commands are not seen.
 *
 * Kept in memory: a rewind only reaches back to messages of this session.
 */

type Bytes = Uint8Array<ArrayBuffer>

interface FileChange {
  path: string
  /** Null when the file did not exist. */
  before: Bytes | null
  /** Permissions of the file before, to restore a deleted one fully. */
  mode?: number
  after: string
  /** When the work this belongs to began: the edit itself, or the start of the job that made it. */
  since: number
}

export type SkipReason = 'changed-since' | 'other-job' | 'failed'

export interface UndoResult {
  restored: string[]
  skipped: Array<{ path: string; reason: SkipReason }>
  /** Some changes are too old to be remembered. */
  incomplete: boolean
  redo: RedoEntry[]
}

export interface RedoEntry {
  path: string
  /** What undoing removed; null when it brought a deleted file back. */
  content: Bytes | null
  /** The file as undoing left it. */
  undone: string
}

const MAX_REMEMBERED_BYTES = 100 * 1024 * 1024

const ABSENT = 'absent'

function fingerprint(content: Bytes | null): string {
  return content === null ? ABSENT : new Bun.CryptoHasher('sha256').update(content).digest('hex')
}

export async function readFileBytes(filePath: string): Promise<Bytes | null> {
  const file = Bun.file(filePath)
  return (await file.exists()) ? await file.bytes() as Bytes : null
}

/** Write a file with its folders, or delete it when `content` is null. */
export async function writeOrDelete(filePath: string, content: string | Uint8Array | null): Promise<void> {
  if (content === null) {
    await unlink(filePath).catch((error: NodeJS.ErrnoException) => {
      // Already absent. POSIX reports ENOTDIR when a parent is a regular file.
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
    })
    return
  }
  await mkdir(path.dirname(filePath), { recursive: true })
  await Bun.write(filePath, content)
}

function toKey(filePath: string): string {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export class FileHistory {
  /** Oldest first. */
  private changes: FileChange[] = []
  private rememberedBytes = 0
  /** Work that began up to here may be missing changes. */
  private forgottenUntil = -Infinity

  constructor(private readonly maxBytes = MAX_REMEMBERED_BYTES) {}

  /** Change a file and remember how it was. */
  async change(filePath: string, content: string | null, since: number = Date.now()): Promise<void> {
    const [before, info] = await Promise.all([readFileBytes(filePath), stat(filePath).catch(() => null)])
    await writeOrDelete(filePath, content)
    this.remember({
      path: filePath,
      before,
      mode: info?.mode,
      after: fingerprint(content === null ? null : new TextEncoder().encode(content)),
      since,
    })
  }

  private remember(change: FileChange): void {
    this.changes.push(change)
    this.rememberedBytes += change.before?.byteLength ?? 0
    while (this.rememberedBytes > this.maxBytes) {
      const dropped = this.changes.shift()
      if (!dropped) break
      this.rememberedBytes -= dropped.before?.byteLength ?? 0
      this.forgottenUntil = Math.max(this.forgottenUntil, dropped.since)
    }
  }

  /**
   * Take back every change of work that began at `time` or later. A file that
   * someone else changed too is left alone: their change would be lost.
   */
  async undoSince(time: number): Promise<UndoResult> {
    const result: UndoResult = { restored: [], skipped: [], incomplete: time <= this.forgottenUntil, redo: [] }
    const byFile = new Map<string, FileChange[]>()
    for (const change of this.changes) {
      const key = toKey(change.path)
      byFile.set(key, [...(byFile.get(key) ?? []), change])
    }

    const undone = new Set<FileChange>()
    for (const changes of byFile.values()) {
      const first = changes.findIndex(({ since }) => since >= time)
      if (first === -1) continue
      const { path: filePath, before, mode } = changes[first]!
      const affected = changes.slice(first)
      if (affected.some(({ since }) => since < time)) {
        result.skipped.push({ path: filePath, reason: 'other-job' })
        continue
      }
      try {
        const current = await readFileBytes(filePath)
        const target = fingerprint(before)
        // Nothing to do when it is already back, for example after a patch that failed halfway.
        if (fingerprint(current) !== target) {
          if (fingerprint(current) !== affected.at(-1)!.after) {
            result.skipped.push({ path: filePath, reason: 'changed-since' })
            continue
          }
          await writeOrDelete(filePath, before)
          if (current === null && mode !== undefined) await chmod(filePath, mode).catch(() => undefined)
          result.restored.push(filePath)
          result.redo.push({ path: filePath, content: current, undone: target })
        }
        for (const change of affected) undone.add(change)
      } catch {
        result.skipped.push({ path: filePath, reason: 'failed' })
      }
    }
    this.changes = this.changes.filter((change) => !undone.has(change))
    this.rememberedBytes = this.changes.reduce((sum, { before }) => sum + (before?.byteLength ?? 0), 0)
    return result
  }

  /** Put back what an undo removed, as a new change that can be undone again. */
  async redo(entries: readonly RedoEntry[]): Promise<Pick<UndoResult, 'restored' | 'skipped'>> {
    const result: Pick<UndoResult, 'restored' | 'skipped'> = { restored: [], skipped: [] }
    for (const { path: filePath, content, undone } of entries) {
      try {
        const before = await readFileBytes(filePath)
        if (fingerprint(before) !== undone) {
          result.skipped.push({ path: filePath, reason: 'changed-since' })
          continue
        }
        const mode = (await stat(filePath).catch(() => null))?.mode
        await writeOrDelete(filePath, content)
        this.remember({ path: filePath, before, mode, after: fingerprint(content), since: Date.now() })
        result.restored.push(filePath)
      } catch {
        result.skipped.push({ path: filePath, reason: 'failed' })
      }
    }
    return result
  }
}
