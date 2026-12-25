import { mkdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { Glob } from 'bun'

import { parseFrontmatter } from '../lib/frontmatter'
import { getMemoryDirectory, getMemoryIndexPath, MEMORY_INDEX_FILE } from './memory-paths'
import { MEMORY_TYPES, type MemoryFrontmatter, type MemoryRecord, type MemoryType } from './memory-types'

const MAX_SLUG_LENGTH = 80

export function toSingleLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

/** File-name form of a memory name. Letters of any script are kept. */
export function slugifyMemoryName(name: string): string {
  const slug = name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/^-+|-+$/g, '')
  return slug || 'note'
}

/** Frontmatter parsing strips one pair of surrounding quotes; add one so they survive. */
function toFrontmatterValue(value: string): string {
  const line = toSingleLine(value)
  return /^(["']).*\1$/.test(line) ? `"${line}"` : line
}

export function serializeMemory(frontmatter: MemoryFrontmatter, content: string): string {
  return [
    '---',
    `name: ${toFrontmatterValue(frontmatter.name)}`,
    `description: ${toFrontmatterValue(frontmatter.description)}`,
    `type: ${frontmatter.type}`,
    `updated: ${frontmatter.updated}`,
    ...(frontmatter.project ? [`project: ${frontmatter.project}`] : []),
    '---',
    '',
    content.trim(),
    '',
  ].join('\n')
}

/**
 * Parse a memory file. People write these by hand too, so anything missing from
 * the frontmatter is derived instead of the file being silently ignored.
 */
export function parseMemoryFile(filePath: string, raw: string, modifiedAt: Date): MemoryRecord | null {
  const { values, body } = parseFrontmatter(raw)
  const content = body.trim()
  const firstLine = content.split('\n').find((line) => line.trim()) ?? ''
  const description = values.description || toSingleLine(firstLine.replace(/^[#>*\-\s]+/, ''))
  if (!description) {
    return null
  }

  return {
    filePath,
    name: values.name || path.basename(filePath, '.md'),
    description,
    type: (MEMORY_TYPES as readonly string[]).includes(values.type ?? '') ? (values.type as MemoryType) : 'feedback',
    updated: values.updated || modifiedAt.toISOString().slice(0, 10),
    ...(values.project ? { project: values.project } : {}),
    content: content || description,
  }
}

/** Every saved memory, newest first, in an order that is stable between runs. */
export async function scanMemoryFiles(): Promise<MemoryRecord[]> {
  const directory = getMemoryDirectory()
  await mkdir(directory, { recursive: true })
  const filePaths = await Array.fromAsync(
    new Glob('*.md').scan({ cwd: directory, absolute: true, onlyFiles: true, followSymlinks: false }),
  )

  const records = await Promise.all(
    filePaths
      .filter((filePath) => path.basename(filePath).toLowerCase() !== MEMORY_INDEX_FILE.toLowerCase())
      .map(async (filePath) => {
        try {
          return parseMemoryFile(filePath, await Bun.file(filePath).text(), (await stat(filePath)).mtime)
        } catch {
          // Removed by another session mid-scan, or unreadable: the rest still counts.
          return null
        }
      }),
  )

  return records
    .filter((record): record is MemoryRecord => record !== null)
    .sort((left, right) => right.updated.localeCompare(left.updated) || left.filePath.localeCompare(right.filePath))
}

/** Regenerate the human-readable `MEMORY.md`. Gambit itself reads the memory files. */
export async function writeMemoryIndex(): Promise<void> {
  const records = await scanMemoryFiles()
  const lines = records.map(
    ({ filePath, name, type, description, project }) =>
      `- [${name}](${path.basename(filePath)}) (${type}${project ? `, ${project}` : ''}) — ${description}`,
  )
  await Bun.write(
    getMemoryIndexPath(),
    ['# Memory index', '', ...(lines.length > 0 ? lines : ['No memories saved yet.']), ''].join('\n'),
  )
}
