import path from 'node:path'

import { toSingleLine } from './memory-files'
import { getMemoryDirectory } from './memory-paths'
import { isGlobalMemoryType, type MemoryRecord } from './memory-types'

/** Bounds what memory adds to every request (about 4k tokens). */
export const MEMORY_PROMPT_CHAR_BUDGET = 16_000
const MAX_DESCRIPTION_CHARS = 300
const MORE_IN_FILE = ' (more in file)'

export const memoryPolicyPrompt = [
  '# Memory',
  'You have persistent memory across sessions. Everything saved for this project is listed under "Saved memories", when there is any.',
  '- When the user asks you to remember something, save it with `writeMemory` right away. When they ask you to forget something, use `deleteMemory`.',
  '- Also save, without being asked, corrections and preferences that will matter in later sessions. Do not save what the code, git history or project docs already record, or details of the current task only.',
  '- Types: `user` (who they are) and `feedback` (how they want you to work) apply in every project; `project` (goals, constraints, decisions) and `reference` (where to find things) apply in this project only.',
  '- Before saving, check the list: reuse the exact name to update a memory instead of adding a near-duplicate, and delete ones that turn out to be wrong.',
].join('\n')

/**
 * Render the memories that apply to this session. All of them are always
 * listed, so following one never depends on how the user phrases a request.
 * Standing instructions are included in full while they fit; the rest are
 * one-liners whose file can be read on demand.
 *
 * This is part of the system prompt: the text must depend only on the saved
 * memories, because any other change would invalidate the provider's prompt cache.
 */
export function formatSavedMemories(records: readonly MemoryRecord[]): string {
  if (records.length === 0) {
    return ''
  }

  const ordered = [
    ...records.filter((record) => isGlobalMemoryType(record.type)),
    ...records.filter((record) => !isGlobalMemoryType(record.type)),
  ]
  let remaining = MEMORY_PROMPT_CHAR_BUDGET

  const entries: Array<{ record: MemoryRecord; line: string; body?: string }> = []
  for (const record of ordered) {
    const line = formatMemoryLine(record)
    const size = line.length + (hasMoreThanDescription(record) ? MORE_IN_FILE.length : 0) + 1
    if (size > remaining) {
      break
    }
    remaining -= size
    entries.push({ record, line })
  }
  for (const entry of entries) {
    const { record } = entry
    if (!isGlobalMemoryType(record.type) || !hasMoreThanDescription(record)) {
      continue
    }
    const body = record.content.replace(/^/gm, '  ')
    if (body.length < remaining) {
      entry.body = body
      remaining -= body.length + 1
    }
  }

  const omitted = ordered.length - entries.length
  return [
    '## Saved memories',
    'Follow `user` and `feedback` memories as standing instructions unless the current request says otherwise. `project` and `reference` memories record what was true when saved; verify them before relying on details.',
    `Files are in ${getMemoryDirectory()}. Use \`read\` on the full path when an entry marked "more in file" is relevant.`,
    '',
    ...entries.flatMap(({ record, line, body }) =>
      body ? [line, body] : [hasMoreThanDescription(record) ? `${line}${MORE_IN_FILE}` : line],
    ),
    ...(omitted > 0 ? [`(${omitted} more not listed; see MEMORY.md in that directory.)`] : []),
  ].join('\n')
}

export function formatMemoryLine({ name, type, description, filePath }: MemoryRecord): string {
  const summary = description.length > MAX_DESCRIPTION_CHARS ? `${description.slice(0, MAX_DESCRIPTION_CHARS - 1)}…` : description
  return `- **${name}** (${type}, ${path.basename(filePath)}): ${summary}`
}

function hasMoreThanDescription({ content, description }: MemoryRecord): boolean {
  return description.length > MAX_DESCRIPTION_CHARS || toSingleLine(content) !== description
}
