import { expect, test } from 'bun:test'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { formatPastedPath, readPastedPaths } from './pasted-paths'

const root = path.resolve('/work/app')
const file = (name: string) => path.join(root, name)
const exists = (known: string[]) => (filePath: string) => known.includes(filePath)

test('recognises files dropped on the terminal', () => {
  const [a, spaced] = [file('src/a.ts'), file('my notes.md')]
  const known = exists([a, spaced])
  expect(readPastedPaths(`${a} `, known)).toEqual([a])
  expect(readPastedPaths(`"${spaced}" ${a}`, known)).toEqual([spaced, a])
  expect(readPastedPaths(`'${spaced}'\n${a}\n`, known)).toEqual([spaced, a])
  expect(readPastedPaths(pathToFileURL(spaced).href, known)).toEqual([spaced])
})

test('leaves everything else as text', () => {
  const a = file('src/a.ts')
  for (const text of ['hello', '', `see ${a}`, file('missing.ts'), 'src/a.ts', '/help', 'https://x.y/a.ts']) {
    expect([text, readPastedPaths(text, (entry) => entry === a || !path.isAbsolute(entry) || entry === '/help')]).toEqual([text, null])
  }
})

test('writes a file of the project as a mention', () => {
  expect(formatPastedPath(file('src/a.ts'), root)).toBe('@src/a.ts')
  expect(formatPastedPath(file('my notes.md'), root)).toBe(`"${file('my notes.md')}"`)
  expect(formatPastedPath(path.resolve('/elsewhere/b.ts'), root)).toBe(path.resolve('/elsewhere/b.ts'))
})
