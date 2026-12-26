/** Unified diffs as data, for drawing them. */

export type DiffRowKind = 'context' | 'added' | 'removed'

export interface DiffRow {
  kind: DiffRowKind
  text: string
  /** Line number before the change. Absent for added lines. */
  oldLine?: number
  /** Line number after the change. Absent for removed lines. */
  newLine?: number
  /** Part of the line that differs from the one it replaces. */
  changed?: { start: number; end: number }
}

export interface DiffHunk {
  rows: DiffRow[]
}

export interface DiffFile {
  path: string
  /** Name before, when it was renamed. */
  oldPath?: string
  status: 'added' | 'deleted' | 'modified' | 'renamed'
  additions: number
  removals: number
  hunks: DiffHunk[]
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

function toName(value: string): string | null {
  // Git puts a tab after names with spaces, and quotes unusual ones.
  const name = value.split('\t')[0]!.trim().replace(/^"(.*)"$/, '$1')
  return !name || name === '/dev/null' ? null : name.replace(/^[ab]\//, '').replace(/\\/g, '/')
}

export function parseUnifiedDiff(diff: string, fallbackPath = 'file'): DiffFile[] {
  const files: DiffFile[] = []
  let file: DiffFile | null = null
  let hunk: DiffHunk | null = null
  let [oldLine, newLine, oldLeft, newLeft] = [0, 0, 0, 0]
  let before: string | null = null

  const open = (path: string): DiffFile => {
    const created: DiffFile = { path, status: 'modified', additions: 0, removals: 0, hunks: [] }
    files.push(created)
    hunk = null
    return created
  }

  for (const line of diff.split(/\r?\n/)) {
    // Within a hunk, a removed line such as `-- x` is not a header.
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const [sign, text] = [line[0], line.slice(1)]
      if (sign === '+') {
        hunk.rows.push({ kind: 'added', text, newLine })
        newLine += 1
        newLeft -= 1
        file!.additions += 1
        continue
      }
      if (sign === '-') {
        hunk.rows.push({ kind: 'removed', text, oldLine })
        oldLine += 1
        oldLeft -= 1
        file!.removals += 1
        continue
      }
      if (sign === ' ' || line === '') {
        hunk.rows.push({ kind: 'context', text, oldLine, newLine })
        oldLine += 1
        newLine += 1
        oldLeft -= 1
        newLeft -= 1
        continue
      }
    }

    const header = /^diff --git (?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/.exec(line)
    if (header) {
      file = open(header[2]!.replace(/\\/g, '/'))
      if (header[1] !== header[2]) {
        file.status = 'renamed'
        file.oldPath = header[1]!.replace(/\\/g, '/')
      }
      continue
    }
    if (line.startsWith('new file mode') && file) file.status = 'added'
    else if (line.startsWith('deleted file mode') && file) file.status = 'deleted'
    else if (line.startsWith('--- ')) before = toName(line.slice(4))
    else if (line.startsWith('+++ ')) {
      const after = toName(line.slice(4))
      if (!file || file.hunks.length > 0) file = open(after ?? before ?? fallbackPath)
      if (!before) file.status = 'added'
      else if (!after) file.status = 'deleted'
      file.path = after ?? before ?? file.path
    } else {
      const start = HUNK_HEADER.exec(line)
      if (!start) continue
      file ??= open(fallbackPath)
      hunk = { rows: [] }
      file.hunks.push(hunk)
      ;[oldLine, newLine] = [Number(start[1]), Number(start[3])]
      ;[oldLeft, newLeft] = [Number(start[2] ?? 1), Number(start[4] ?? 1)]
    }
  }

  for (const { hunks } of files) for (const { rows } of hunks) markChangedParts(rows)
  return files
}

/** Below this share of common text, two lines are not versions of each other. */
const MIN_COMMON_SHARE = 0.4

/** Find what changed within lines that were replaced one by one. */
function markChangedParts(rows: DiffRow[]): void {
  for (let index = 0; index < rows.length; index += 1) {
    if (rows[index]!.kind !== 'removed') continue
    let added = index
    while (rows[added]?.kind === 'removed') added += 1
    const removedCount = added - index
    let end = added
    while (rows[end]?.kind === 'added') end += 1
    if (end - added === removedCount) {
      for (let offset = 0; offset < removedCount; offset += 1) markPair(rows[index + offset]!, rows[added + offset]!)
    }
    index = end - 1
  }
}

function markPair(before: DiffRow, after: DiffRow): void {
  const [left, right] = [before.text, after.text]
  const shortest = Math.min(left.length, right.length)
  let start = 0
  while (start < shortest && left[start] === right[start]) start += 1
  let end = 0
  while (end < shortest - start && left.at(-1 - end) === right.at(-1 - end)) end += 1
  // Whole words are easier to compare than parts of them.
  const isWord = (character: string | undefined) => character !== undefined && /[\p{L}\p{N}_$]/u.test(character)
  while (start > 0 && isWord(left[start - 1]) && (isWord(left[start]) || isWord(right[start]))) start -= 1
  while (end > 0 && isWord(left.at(-end)) && (isWord(left.at(-1 - end)) || isWord(right.at(-1 - end)))) end -= 1

  const common = left.slice(0, start).trim().length + left.slice(left.length - end).trim().length
  if (common < Math.max(left.trim().length, right.trim().length) * MIN_COMMON_SHARE) return
  before.changed = { start, end: left.length - end }
  after.changed = { start, end: right.length - end }
}

export type DisplayRow = DiffRow | { kind: 'gap'; hidden: number }

/** All rows of a file, with a marker where unchanged lines were left out. */
export function listDiffRows({ hunks }: DiffFile, context = Infinity): DisplayRow[] {
  const rows: DisplayRow[] = []
  let nextLine = 1
  for (const hunk of hunks) {
    const shown = hunk.rows.filter((row, index) => row.kind !== 'context'
      || hunk.rows.slice(Math.max(0, index - context), index + context + 1).some(({ kind }) => kind !== 'context'))
    const firstLine = shown[0]?.newLine ?? shown.find(({ newLine }) => newLine)?.newLine
    if (firstLine && firstLine > nextLine && rows.length > 0) rows.push({ kind: 'gap', hidden: firstLine - nextLine })
    rows.push(...shown)
    nextLine = (shown.findLast(({ newLine }) => newLine)?.newLine ?? nextLine - 1) + 1
  }
  return rows
}

export interface SplitRow {
  left: DiffRow | null
  right: DiffRow | null
}

/** Rows side by side: what was removed next to what replaced it. */
export function pairDiffRows(rows: readonly DisplayRow[]): Array<SplitRow | { kind: 'gap'; hidden: number }> {
  const pairs: Array<SplitRow | { kind: 'gap'; hidden: number }> = []
  let removed: DiffRow[] = []
  let added: DiffRow[] = []
  const flush = () => {
    for (let index = 0; index < Math.max(removed.length, added.length); index += 1) {
      pairs.push({ left: removed[index] ?? null, right: added[index] ?? null })
    }
    removed = []
    added = []
  }
  for (const row of rows) {
    if (row.kind === 'removed') {
      if (added.length > 0) flush()
      removed.push(row)
    } else if (row.kind === 'added') added.push(row)
    else {
      flush()
      pairs.push(row.kind === 'gap' ? row : { left: row, right: row })
    }
  }
  flush()
  return pairs
}
