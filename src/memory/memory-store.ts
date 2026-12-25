import { unlink } from 'node:fs/promises'
import path from 'node:path'

import { workspaceRoot } from '../config'
import { createSerialQueue } from '../lib/serial-queue'
import { scanMemoryFiles, serializeMemory, slugifyMemoryName, toSingleLine, writeMemoryIndex } from './memory-files'
import { findProjectRoot, getMemoryDirectory, isSameProject, MEMORY_INDEX_FILE } from './memory-paths'
import { isGlobalMemoryType, type CreateMemoryInput, type MemoryRecord } from './memory-types'

const NOTE_NAME_WORDS = 6
const NOTE_NAME_LENGTH = 60
const NOTE_DESCRIPTION_LENGTH = 200

/** Saves pick a free file name and rewrite the index, so they must not interleave. */
const writeQueue = createSerialQueue()

function isSameName(left: string, right: string): boolean {
  return toSingleLine(left).toLowerCase() === toSingleLine(right).toLowerCase()
}

/**
 * The memories that apply to one project: global ones plus those saved while
 * working in it. All projects share one directory; names are unique per project.
 */
export class MemoryStore {
  private readonly projectRoot: string

  constructor(rootPath: string = workspaceRoot) {
    this.projectRoot = findProjectRoot(rootPath)
  }

  async list(): Promise<MemoryRecord[]> {
    return (await scanMemoryFiles()).filter((record) => this.applies(record))
  }

  /** Create a memory, or replace the one that already has this name here. */
  async save(input: CreateMemoryInput): Promise<{ record: MemoryRecord; created: boolean }> {
    return writeQueue.run(() => this.write(input))
  }

  /**
   * Save a free-form note, named after its first words. A different note that
   * happens to start the same way is kept: the new one gets a numbered name.
   */
  async addNote(note: string): Promise<MemoryRecord> {
    const content = note.trim()
    if (!content) {
      throw new Error('Memory content must not be empty.')
    }

    return writeQueue.run(async () => {
      const records = await this.list()
      const baseName = content.split(/\s+/).slice(0, NOTE_NAME_WORDS).join(' ').slice(0, NOTE_NAME_LENGTH)
      const isTaken = (candidate: string) =>
        records.some((record) => isSameName(record.name, candidate) && record.content !== content)
      let name = baseName
      for (let suffix = 2; isTaken(name); suffix += 1) {
        name = `${baseName} (${suffix})`
      }

      const line = toSingleLine(content)
      const description = line.length > NOTE_DESCRIPTION_LENGTH ? `${line.slice(0, NOTE_DESCRIPTION_LENGTH - 1)}…` : line
      return (await this.write({ type: 'feedback', name, description, content })).record
    })
  }

  /** Forget a memory by name or file name. Returns null when nothing matches. */
  async remove(nameOrFile: string): Promise<MemoryRecord | null> {
    return writeQueue.run(async () => {
      const records = await this.list()
      const record =
        records.find(({ name }) => isSameName(name, nameOrFile)) ??
        records.find(({ filePath }) => isSameName(path.basename(filePath, '.md'), nameOrFile.replace(/\.md$/i, '')))
      if (!record) {
        return null
      }
      await unlink(record.filePath)
      await writeMemoryIndex()
      return record
    })
  }

  private applies(record: MemoryRecord): boolean {
    return !record.project || isSameProject(record.project, this.projectRoot)
  }

  private async write(input: CreateMemoryInput): Promise<{ record: MemoryRecord; created: boolean }> {
    const name = toSingleLine(input.name)
    const description = toSingleLine(input.description)
    const content = input.content.trim()
    if (!name || !description || !content) {
      throw new Error('A memory needs a name, a description and content.')
    }

    const saved = await scanMemoryFiles()
    const existing = saved.find((record) => this.applies(record) && isSameName(record.name, name))
    const record: MemoryRecord = {
      filePath: existing?.filePath ?? this.pickFilePath(name, saved),
      name,
      description,
      type: input.type,
      updated: new Date().toISOString().slice(0, 10),
      ...(isGlobalMemoryType(input.type) ? {} : { project: this.projectRoot }),
      content,
    }
    await Bun.write(record.filePath, serializeMemory(record, content))
    await writeMemoryIndex()
    return { record, created: !existing }
  }

  private pickFilePath(name: string, saved: readonly MemoryRecord[]): string {
    // Compared case-insensitively, as Windows and macOS do: `memory.md` is the index.
    const taken = new Set([MEMORY_INDEX_FILE, ...saved.map(({ filePath }) => path.basename(filePath))].map((file) => file.toLowerCase()))
    const slug = slugifyMemoryName(name)
    let fileName = `${slug}.md`
    for (let suffix = 2; taken.has(fileName.toLowerCase()); suffix += 1) {
      fileName = `${slug}-${suffix}.md`
    }
    return path.join(getMemoryDirectory(), fileName)
  }
}
