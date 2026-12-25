import {
  parseMemoryFile,
  readMemoryIndex,
  rebuildMemoryIndex,
  scanMemoryRecords,
  slugifyMemoryName,
  upsertMemoryRecord,
} from './memory-index'
import { formatRelevantMemories, loadRelevantMemoryRecords } from './memory-retrieval'
import { workspaceRoot } from '../config'
import type { CreateMemoryInput, MemoryRecord } from './memory-types'

export class MemoryStore {
  constructor(private readonly rootPath: string = workspaceRoot) {}

  async upsert(input: CreateMemoryInput): Promise<MemoryRecord> {
    return upsertMemoryRecord(input, this.rootPath)
  }

  /**
   * Save a free-form note under a name derived from its first words. Unlike
   * `upsert`, a different memory that happens to share the name is kept: the
   * new one gets a numbered name instead of overwriting it.
   */
  async addNote(note: string): Promise<MemoryRecord> {
    const content = note.trim()
    if (!content) {
      throw new Error('Memory content must not be empty.')
    }

    const words = content.split(/\s+/).slice(0, 6).join(' ').slice(0, 60)
    // Text without latin letters or digits has no usable slug of its own.
    const baseName = slugifyMemoryName(words) ? words : 'note'
    const contentBySlug = new Map(
      (await this.list()).map((record) => [slugifyMemoryName(record.name), record.content.trim()]),
    )
    let name = baseName
    for (let suffix = 2; (contentBySlug.get(slugifyMemoryName(name)) ?? content) !== content; suffix += 1) {
      name = `${baseName} (${suffix})`
    }
    return this.upsert({ type: 'feedback', name, description: content.slice(0, 120), content })
  }

  async list(): Promise<MemoryRecord[]> {
    return scanMemoryRecords(this.rootPath)
  }

  async getRelevantContext(query: string): Promise<string> {
    return formatRelevantMemories(await this.getRelevantMemories(query))
  }

  async getRelevantMemories(query: string, options: { limit?: number } = {}): Promise<MemoryRecord[]> {
    return loadRelevantMemoryRecords(query, { rootPath: this.rootPath, limit: options.limit })
  }

  async getIndex(): Promise<string> {
    return readMemoryIndex(this.rootPath)
  }

  async readRecord(slugOrPath: string): Promise<string> {
    const slug = slugifyMemoryName(slugOrPath)
    const record = (await scanMemoryRecords(this.rootPath)).find((entry) => entry.filePath.endsWith(`${slug}.md`))
    if (!record) {
      return ''
    }
    return Bun.file(record.filePath).text()
  }
}

export interface MemoryRecordWithPath extends MemoryRecord {
  path: string
}

export async function writeMemoryRecord(
  input: CreateMemoryInput,
  rootPath: string = workspaceRoot,
): Promise<MemoryRecordWithPath> {
  const record = await upsertMemoryRecord(input, rootPath)
  return {
    ...record,
    path: record.filePath,
  }
}

export async function readMemoryRecord(filePath: string): Promise<MemoryRecord> {
  const raw = await Bun.file(filePath).text()
  const record = parseMemoryFile(filePath, raw)
  if (!record) {
    throw new Error(`Unable to parse memory record: ${filePath}`)
  }
  return record
}

export async function refreshMemoryIndex(rootPath: string = workspaceRoot): Promise<string> {
  await rebuildMemoryIndex(rootPath)
  return readMemoryIndex(rootPath)
}
