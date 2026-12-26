/**
 * Layout for GFM tables. OpenTUI's own table has been reported rendering as raw
 * pipe text on real terminals, so tables are laid out here and drawn with the
 * same text as everything else.
 *
 * This is pure text work, measured in terminal cells: an emoji or a Chinese
 * character takes two.
 */

export type ColumnAlign = 'left' | 'center' | 'right'
export type RunStyle = 'strong' | 'em' | 'code' | 'link' | 'del'

/** A piece of a cell in one style. */
export interface CellRun {
  text: string
  style?: RunStyle
  href?: string
}

/** Runs that share a line. */
export type CellLine = CellRun[]

export interface MarkdownTableLayout {
  columnWidths: number[]
  /** Lines of each header cell. */
  header: CellLine[][]
  /** Lines of each cell of each row. */
  rows: CellLine[][][]
  aligns: ColumnAlign[]
}

/** Space either side of a cell's text. */
const CELL_PADDING = 1
/** Columns never shrink below this until every column is already at it. */
const PREFERRED_MIN_COLUMN = 3
const ABSOLUTE_MIN_COLUMN = 1
/** Narrower columns than this break most words, which reads worse than a list. */
const READABLE_COLUMN = 8

export function measureText(text: string): number {
  return Bun.stringWidth(text)
}

function measureRuns(runs: readonly CellRun[]): number {
  return runs.reduce((sum, { text }) => sum + measureText(text), 0)
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Cut a word into pieces of at most `width` cells. */
function breakWord(word: string, width: number): string[] {
  const pieces: string[] = []
  let current = ''
  let used = 0
  for (const { segment } of graphemes.segment(word)) {
    const size = measureText(segment)
    if (current && used + size > width) {
      pieces.push(current)
      current = ''
      used = 0
    }
    current += segment
    used += size
  }
  return current ? [...pieces, current] : pieces
}

/** Wrap on whitespace, breaking a word only when it cannot fit on a line of its own. */
export function wrapCell(runs: readonly CellRun[], width: number): CellLine[] {
  const lines: CellLine[] = [[]]
  let used = 0
  let needsSpace = false
  const append = (text: string, run: CellRun) => {
    const line = lines.at(-1)!
    const last = line.at(-1)
    if (last && last.style === run.style && last.href === run.href) last.text += text
    else line.push({ ...run, text })
    used += measureText(text)
  }
  const startLine = () => {
    lines.push([])
    used = 0
  }

  // A word can span runs, such as `**bold**,`.
  let word: CellRun[] = []
  const placeWord = () => {
    if (word.length === 0) return
    const size = measureRuns(word)
    if (needsSpace && used > 0) {
      if (used + 1 + size <= width) append(' ', word[0]!.style === lines.at(-1)?.at(-1)?.style ? word[0]! : { text: '' })
      else startLine()
    }
    for (const run of word) {
      const pieces = size <= width ? [run.text] : breakWord(run.text, Math.max(1, width))
      for (const piece of pieces) {
        if (used > 0 && used + measureText(piece) > width) startLine()
        append(piece, run)
      }
    }
    word = []
    needsSpace = false
  }
  for (const run of runs) {
    for (const part of run.text.split(/(\s+)/u)) {
      if (!part) continue
      if (/^\s/u.test(part)) {
        placeWord()
        needsSpace = true
      } else word.push({ ...run, text: part })
    }
  }
  placeWord()
  return lines
}

/**
 * Shrink columns until the row fits, always taking from the widest column so
 * one long column gives up space before several short ones do.
 */
export function fitColumnWidths(natural: readonly number[], contentWidth: number): number[] {
  const widths = natural.map((width) => Math.max(width, ABSOLUTE_MIN_COLUMN))
  const shrinkTo = (floor: number): void => {
    let total = widths.reduce((sum, width) => sum + width, 0)
    while (total > contentWidth) {
      const widest = widths.indexOf(Math.max(...widths))
      if (widest === -1 || widths[widest]! <= floor) return
      widths[widest]! -= 1
      total -= 1
    }
  }
  shrinkTo(PREFERRED_MIN_COLUMN)
  // A cramped table is better than one that overflows the terminal.
  shrinkTo(ABSOLUTE_MIN_COLUMN)
  return widths
}

/** Null when the table has too many columns for the width: show it as a list then. */
export function layoutMarkdownTable(
  header: ReadonlyArray<readonly CellRun[]>,
  rows: ReadonlyArray<ReadonlyArray<readonly CellRun[]>>,
  aligns: ReadonlyArray<ColumnAlign>,
  availableWidth: number,
): MarkdownTableLayout | null {
  const columns = Array.from({ length: Math.max(header.length, ...rows.map((row) => row.length), 1) }, (_, index) => index)
  const natural = columns.map((index) =>
    Math.max(ABSOLUTE_MIN_COLUMN, ...[header, ...rows].map((row) => measureRuns(row[index] ?? []))))
  // Borders take one column per separator plus the two outer edges.
  const chrome = columns.length + 1 + columns.length * CELL_PADDING * 2
  const columnWidths = fitColumnWidths(natural, Math.max(columns.length * ABSOLUTE_MIN_COLUMN, availableWidth - chrome))
  if (columnWidths.some((width, index) => width < Math.min(natural[index]!, READABLE_COLUMN))) return null

  const wrapRow = (row: ReadonlyArray<readonly CellRun[]>) => columnWidths.map((width, index) => wrapCell(row[index] ?? [], width))
  return {
    columnWidths,
    header: wrapRow(header),
    rows: rows.map(wrapRow),
    aligns: columns.map((index) => aligns[index] ?? 'left'),
  }
}

/** Pad a line out to its column width, honouring alignment. */
export function padCellLine(line: CellLine, width: number, align: ColumnAlign): CellLine {
  const slack = Math.max(0, width - measureRuns(line))
  const left = align === 'right' ? slack : align === 'center' ? Math.floor(slack / 2) : 0
  return [{ text: ' '.repeat(left) }, ...line, { text: ' '.repeat(slack - left) }].filter(({ text }) => text)
}

export type BorderKind = 'top' | 'middle' | 'bottom'

const BORDER_GLYPHS: Record<BorderKind, { left: string; join: string; right: string }> = {
  top: { left: '┌', join: '┬', right: '┐' },
  middle: { left: '├', join: '┼', right: '┤' },
  bottom: { left: '└', join: '┴', right: '┘' },
}

export function buildBorderLine(columnWidths: readonly number[], kind: BorderKind): string {
  const { left, join, right } = BORDER_GLYPHS[kind]
  return `${left}${columnWidths.map((width) => '─'.repeat(width + CELL_PADDING * 2)).join(join)}${right}`
}

/** One row of the table as padded cells, line by line. */
export function buildRowLines(
  cells: ReadonlyArray<readonly CellLine[]>,
  columnWidths: readonly number[],
  aligns: ReadonlyArray<ColumnAlign>,
): CellLine[][] {
  const height = Math.max(1, ...cells.map((lines) => lines.length))
  const padding = { text: ' '.repeat(CELL_PADDING) }
  return Array.from({ length: height }, (_, line) => columnWidths.map((width, index) =>
    [padding, ...padCellLine(cells[index]?.[line] ?? [], width, aligns[index] ?? 'left'), padding]))
}

/** Total rendered width, including borders and padding. */
export function tableWidth(columnWidths: readonly number[]): number {
  return columnWidths.reduce((sum, width) => sum + width + CELL_PADDING * 2, 0) + columnWidths.length + 1
}
