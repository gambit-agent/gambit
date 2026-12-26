import { expect, test } from 'bun:test'

import {
  buildBorderLine,
  buildRowLines,
  type CellLine,
  fitColumnWidths,
  layoutMarkdownTable,
  measureText,
  padCellLine,
  tableWidth,
  wrapCell,
} from './markdown-table'

const cell = (text: string): CellLine => (text ? [{ text }] : [])
const plain = (lines: readonly CellLine[]) => lines.map((line) => line.map(({ text }) => text).join(''))
const wrap = (text: string, width: number) => plain(wrapCell(cell(text), width))

test('cell text wraps on whitespace', () => {
  expect(wrap('one two three', 9)).toEqual(['one two', 'three'])
  expect(wrap('short', 20)).toEqual(['short'])
  expect(wrap('', 10)).toEqual([''])
  expect(wrap('   ', 10)).toEqual([''])
})

test('a word too long for its column is broken rather than clipped', () => {
  expect(wrap('supercalifragilistic', 6)).toEqual(['superc', 'alifra', 'gilist', 'ic'])
  // The break must not swallow the words around it.
  expect(wrap('a supercalifragilistic b', 6)).toEqual(['a', 'superc', 'alifra', 'gilist', 'ic b'])
})

test('wide characters count as two cells and are never split', () => {
  expect(wrap('你好世界', 5)).toEqual(['你好', '世界'])
  expect(wrap('👨‍👩‍👧👨‍👩‍👧', 2)).toEqual(['👨‍👩‍👧', '👨‍👩‍👧'])
  const layout = layoutMarkdownTable([cell('说明'), cell('State')], [[cell('你好世界'), cell('✅ done')], [cell('a'), cell('b')]], [], 40)!
  const widths = [layout.header, ...layout.rows].flatMap((row) => buildRowLines(row, layout.columnWidths, layout.aligns))
    .map((line) => line.flat().reduce((sum, { text }) => sum + measureText(text), 0))
  expect(new Set(widths).size).toBe(1)
})

test('styles survive wrapping, also within a word', () => {
  const lines = wrapCell([{ text: 'uses ' }, { text: 'the cache', style: 'strong' }, { text: ', then stops' }], 10)
  expect(plain(lines)).toEqual(['uses the', 'cache,', 'then stops'])
  expect(lines[1]).toEqual([{ text: 'cache', style: 'strong' }, { text: ',' }])
})

test('columns keep their natural width when the table already fits', () => {
  expect(fitColumnWidths([5, 10, 3], 100)).toEqual([5, 10, 3])
})

test('shrinking takes from the widest column first', () => {
  // 40 wide must lose 8; all of it comes off the 30-wide column.
  expect(fitColumnWidths([5, 30, 5], 32)).toEqual([5, 22, 5])
  // Once columns even out they shrink together.
  expect(fitColumnWidths([10, 10], 14)).toEqual([7, 7])
  // Rather than overflowing the terminal, they keep going.
  expect(fitColumnWidths([20, 20, 20], 3)).toEqual([1, 1, 1])
})

test('layout wraps every cell to its fitted column', () => {
  const layout = layoutMarkdownTable([cell('Name'), cell('What it does')], [[cell('Runtime'), cell('Bun and TypeScript together')]], ['left', 'left'], 34)!
  expect(tableWidth(layout.columnWidths)).toBeLessThanOrEqual(34)
  expect(plain(layout.header[0]!)).toEqual(['Name'])
  expect(layout.rows[0]![1]!.length).toBeGreaterThan(1)
})

test('a table that would be unreadable has no layout', () => {
  const row = ['alpha beta', 'gamma delta', 'epsilon zeta', 'eta theta iota'].map(cell)
  expect(layoutMarkdownTable(row, [row], [], 30)).toBeNull()
  expect(layoutMarkdownTable(row, [row], [], 60)).not.toBeNull()
  // Short columns are fine however narrow they are.
  expect(layoutMarkdownTable(['a', 'b', 'c'].map(cell), [], [], 14)).not.toBeNull()
})

test('ragged rows are padded out to the widest row', () => {
  const layout = layoutMarkdownTable(['A', 'B', 'C'].map(cell), [[cell('only one')]], [], 60)!
  expect(layout.columnWidths).toHaveLength(3)
  expect(layout.rows[0]).toHaveLength(3)
  expect(plain(layout.rows[0]![2]!)).toEqual([''])
})

test('alignment positions text within its column', () => {
  const pad = (...[width, align]: [number, 'left' | 'right' | 'center']) => plain([padCellLine(cell('ab'), width, align)])[0]
  expect(pad(6, 'left')).toBe('ab    ')
  expect(pad(6, 'right')).toBe('    ab')
  expect(pad(6, 'center')).toBe('  ab  ')
  expect(pad(7, 'center')).toBe('  ab   ')
})

test('borders and rows agree on width', () => {
  const widths = [4, 6]
  expect(buildBorderLine(widths, 'top')).toBe('┌──────┬────────┐')
  expect(buildBorderLine(widths, 'middle')).toBe('├──────┼────────┤')
  expect(buildBorderLine(widths, 'bottom')).toBe('└──────┴────────┘')
  const rows = buildRowLines([[cell('ab')], [cell('cd')]], widths, ['left', 'right'])
  expect(rows.map((line) => `│${plain(line).join('│')}│`)).toEqual(['│ ab   │     cd │'])
  expect(tableWidth(widths)).toBe(17)
})

test('a taller cell stretches its whole row', () => {
  const rows = buildRowLines([[cell('one')], [cell('a'), cell('b')]], [3, 3], [])
  expect(rows.map((line) => plain(line).join('│'))).toEqual([' one │ a   ', '     │ b   '])
})
