import { expect, test } from 'bun:test'

import { splitTokenLines, tokenizeCode } from './syntax'

const kinds = (code: string, language: string) =>
  Object.fromEntries(tokenizeCode(code, language).filter(({ kind }) => kind !== 'plain').map(({ text, kind }) => [text, kind]))

test('colours what matters in common languages', () => {
  expect(kinds("export const label: Map = load('hello', 42) // greeting", 'ts')).toEqual({
    export: 'keyword', const: 'keyword', Map: 'type', load: 'function', "'hello'": 'string', '42': 'number', '// greeting': 'comment',
  })
  expect(kinds('def run(self):\n  """Doc # not"""\n  return None # yes', 'python')).toEqual({
    def: 'keyword', run: 'function', self: 'keyword', '"""Doc # not"""': 'string', return: 'keyword', None: 'constant', '# yes': 'comment',
  })
  expect(kinds('{"name": "x", "on": true}', 'json')).toEqual({ '"name"': 'property', '"x"': 'string', '"on"': 'property', true: 'constant' })
  expect(kinds('SELECT id FROM users -- all', 'sql')).toEqual({ SELECT: 'keyword', FROM: 'keyword', '-- all': 'comment' })
  expect(kinds('<a href="x">text</a>', 'html')).toEqual({ a: 'keyword', href: 'property', '"x"': 'string' })
})

test('comment signs count only where the language has them', () => {
  expect(Object.values(kinds('color: #ff0000;', 'css'))).not.toContain('comment')
  expect(Object.values(kinds('this.#count += 1', 'typescript'))).not.toContain('comment')
  expect(Object.values(kinds('curl https://example.com', 'bash'))).not.toContain('comment')
  expect(kinds('rm -rf dist # clean', 'bash')).toEqual({ '# clean': 'comment' })
})

test('keeps every character, and leaves unknown languages alone', () => {
  const code = 'const a = `x\n${b}`\n/* open'
  for (const language of ['ts', 'python', 'json', 'html', 'nonsense', 'constructor']) {
    expect(tokenizeCode(code, language).map(({ text }) => text).join('')).toBe(code)
    expect(splitTokenLines(tokenizeCode(code, language)).map((line) => line.map(({ text }) => text).join(''))).toEqual(code.split('\n'))
  }
  expect(tokenizeCode(code, 'nonsense')).toEqual([{ text: code, kind: 'plain' }])
})
