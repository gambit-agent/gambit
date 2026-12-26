import { expect, test } from 'bun:test'
import { TextAttributes } from '@opentui/core'

import { chooseTableForm, type TableCell, toChunks } from './markdown-table'

const row = (...cells: string[]): TableCell[] => cells.map((text) => [{ text }])

test('tables that fit are compact, others wrap, and too many columns become a list', () => {
  const table = [row('Name', 'What it does'), row('Runtime', 'Bun and TypeScript together')]
  expect(chooseTableForm(table, 80)).toBe('compact')
  expect(chooseTableForm(table, 30)).toBe('grid')
  expect(chooseTableForm(table, 14)).toBe('list')
  // Short columns are fine however narrow they are.
  expect(chooseTableForm([row('a', 'b', 'c')], 14)).toBe('compact')
  // Wide characters take two cells.
  expect(chooseTableForm([row('你好世界')], 12)).toBe('compact')
  expect(chooseTableForm([row('你好世界')], 11)).not.toBe('compact')
})

test('styles become colours, attributes and real links', () => {
  const [plain, strong, link] = toChunks([{ text: 'a ' }, { text: 'b', style: 'strong' }, { text: 'c', style: 'link', href: 'https://x.y' }])
  expect(plain?.attributes).toBe(0)
  expect(strong?.attributes).toBe(TextAttributes.BOLD)
  expect(link).toMatchObject({ text: 'c', attributes: TextAttributes.UNDERLINE, link: { url: 'https://x.y' } })
  expect(toChunks([{ text: 'a' }], { isHeader: true })[0]?.attributes).toBe(TextAttributes.BOLD)
})
