import { chmod, mkdir, stat, unlink } from 'node:fs/promises'
import path from 'node:path'

import { createUnifiedDiff } from '../lib/change-diff'
import { type DiffFile, parseUnifiedDiff } from '../lib/diff-model'
import { createObservableStore } from '../lib/observable-store'

/**
 * Remembers what Gambit's own tools changed, so that rewinding a conversation
 * can take the files back with it. Changes made by shell commands are not seen.
 *
 * Kept in memory: a rewind only reaches back to messages of this session.
 */

type Bytes = Uint8Array<ArrayBuffer>

/** Content of a file as it was, kept small. */
interface SavedContent {
  fingerprint: string
  /** Null when the file did not exist. */
  packed: Bytes | null
}

interface FileChange {
  path: string
  before: SavedContent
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

/** Larger files are listed without their changes. */
const MAX_DIFF_BYTES = 2 * 1024 * 1024

const ABSENT = 'absent'

function fingerprint(content: Bytes | null): string {
  return content === null ? ABSENT : new Bun.CryptoHasher('sha256').update(content).digest('hex')
}

async function save(content: Bytes | null): Promise<SavedContent> {
  return { fingerprint: fingerprint(content), packed: content && await Bun.zstdCompress(content) as Bytes }
}

async function unpack({ packed }: SavedContent): Promise<Bytes | null> {
  return packed && await Bun.zstdDecompress(packed) as Bytes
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

  /** What was found out about a file, for as long as neither it nor its first version is another. */
  private readonly diffs = new Map<string, { before: SavedContent; name: string; stamp: string; file: DiffFile | null }>()

  /** Counts up with every change, for whoever shows them. */
  private readonly version = createObservableStore(0)

  constructor(private readonly maxBytes = MAX_REMEMBERED_BYTES) {}

  subscribe = (listener: () => void): (() => void) => this.version.subscribe(listener)
  getVersion = (): number => this.version.getSnapshot()

  /** What work that began at `time` or later changed altogether, by file. */
  async listChanges(time: number, root: string): Promise<DiffFile[]> {
    const first = new Map<string, FileChange>()
    for (const change of this.changes) {
      const key = toKey(change.path)
      if (change.since >= time && !first.has(key)) first.set(key, change)
    }
    const files = await Promise.all([...first].map(([key, { path: filePath, before }]) =>
      this.compare(key, filePath, before, path.relative(root, filePath).replaceAll('\\', '/'))))
    return files.filter((file) => file !== null).sort((left, right) => left.path.localeCompare(right.path))
  }

  private async compare(key: string, filePath: string, before: SavedContent, name: string): Promise<DiffFile | null> {
    const info = await stat(filePath).catch(() => null)
    const stamp = info ? `${info.mtimeMs} ${info.size}` : ABSENT
    const known = this.diffs.get(key)
    if (known?.before === before && known.name === name && known.stamp === stamp) return known.file
    const file = await this.createDiff(filePath, before, name)
    this.diffs.set(key, { before, name, stamp, file })
    return file
  }

  private async createDiff(filePath: string, saved: SavedContent, name: string): Promise<DiffFile | null> {
    const after = await readFileBytes(filePath).catch(() => null)
    if (saved.fingerprint === fingerprint(after)) return null
    const before = await unpack(saved)
    const status = before === null ? 'added' : after === null ? 'deleted' : 'modified'
    const unseen: DiffFile = { path: name, status, additions: 0, removals: 0, hunks: [] }
    if ([before, after].some((content) => content !== null && (content.byteLength > MAX_DIFF_BYTES || content.subarray(0, 8_192).includes(0)))) return unseen
    const text = (content: Bytes | null) => (content === null ? '' : new TextDecoder().decode(content))
    const diff = createUnifiedDiff({ oldPath: before && name, newPath: after && name, oldText: text(before), newText: text(after) })
    return parseUnifiedDiff(diff, name)[0] ?? unseen
  }

  /** Change a file and remember how it was. */
  async change(filePath: string, content: string | null, since: number = Date.now()): Promise<void> {
    const [before, info] = await Promise.all([readFileBytes(filePath), stat(filePath).catch(() => null)])
    const saved = await save(before)
    await writeOrDelete(filePath, content)
    this.remember({
      path: filePath,
      before: saved,
      mode: info?.mode,
      after: fingerprint(content === null ? null : new TextEncoder().encode(content)),
      since,
    })
  }

  private remember(change: FileChange): void {
    this.changes.push(change)
    // Two writes within the same millisecond can leave the same size and time.
    this.diffs.delete(toKey(change.path))
    this.rememberedBytes += change.before.packed?.byteLength ?? 0
    while (this.rememberedBytes > this.maxBytes) {
      const dropped = this.changes.shift()
      if (!dropped) break
      this.rememberedBytes -= dropped.before.packed?.byteLength ?? 0
      this.forgottenUntil = Math.max(this.forgottenUntil, dropped.since)
    }
    this.version.setState((count) => count + 1)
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
        const target = before.fingerprint
        // Nothing to do when it is already back, for example after a patch that failed halfway.
        if (fingerprint(current) !== target) {
          if (fingerprint(current) !== affected.at(-1)!.after) {
            result.skipped.push({ path: filePath, reason: 'changed-since' })
            continue
          }
          await writeOrDelete(filePath, await unpack(before))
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
    this.rememberedBytes = this.changes.reduce((sum, { before }) => sum + (before.packed?.byteLength ?? 0), 0)
    this.diffs.clear()
    this.version.setState((count) => count + 1)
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
        const saved = await save(before)
        await writeOrDelete(filePath, content)
        this.remember({ path: filePath, before: saved, mode, after: fingerprint(content), since: Date.now() })
        result.restored.push(filePath)
      } catch {
        result.skipped.push({ path: filePath, reason: 'failed' })
      }
    }
    return result
  }
}
