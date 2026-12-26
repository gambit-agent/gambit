import { expect, test } from 'bun:test'

import { createUnifiedDiff } from './change-diff'
import { parseUnifiedDiff } from './diff-model'

const diff = (oldText: string, newText: string) => createUnifiedDiff({ oldPath: 'a.ts', newPath: 'a.ts', oldText, newText })
const numbered = (count: number) => Array.from({ length: count }, (_, index) => `line ${index + 1}`)

test('shows only what changed, with a few lines around it', () => {
  const before = numbered(3_000)
  const after = before.with(999, 'changed').toSpliced(2_000, 1)
  const text = diff(before.join('\n'), after.join('\n'))
  expect(text).toBe(`diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -997,7 +997,7 @@
 line 997
 line 998
 line 999
-line 1000
+changed
 line 1001
 line 1002
 line 1003
@@ -1998,7 +1998,6 @@
 line 1998
 line 1999
 line 2000
-line 2001
 line 2002
 line 2003
 line 2004
`)
})

test('joins changes that are close together, and handles both ends of a file', () => {
  const lines = numbered(12)
  expect(diff(lines.join('\n'), lines.with(0, 'a').with(6, 'b').join('\n')).match(/^@@.*$/gm)).toEqual(['@@ -1,10 +1,10 @@'])
  expect(diff(lines.join('\n'), lines.with(0, 'a').with(11, 'b').join('\n')).match(/^@@.*$/gm)).toEqual(['@@ -1,4 +1,4 @@', '@@ -9,4 +9,4 @@'])
  expect(diff('', 'one\ntwo')).toContain('@@ -0,0 +1,2 @@\n+one\n+two')
  expect(diff('one\ntwo\n', '')).toContain('@@ -1,2 +0,0 @@\n-one\n-two')
  expect(diff('same\r\n', 'same\n')).toBe('')
})

test('turns the old text into the new one, whatever changed', () => {
  // A fixed sequence, so that a failure can be repeated.
  let seed = 7
  const random = (below: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed % below
  }
  for (let round = 0; round < 300; round += 1) {
    const before = Array.from({ length: random(30) }, () => `v${random(6)}`)
    const after = before.flatMap((line) => (random(4) === 0 ? [] : random(4) === 0 ? [line, `v${random(6)}`] : [line]))
    const rows = parseUnifiedDiff(diff(before.join('\n'), after.join('\n')))[0]?.hunks.flatMap(({ rows }) => rows) ?? []
    const rebuilt = [...before]
    for (const { oldLine } of rows.filter(({ kind }) => kind === 'removed').reverse()) rebuilt.splice(oldLine! - 1, 1)
    for (const { newLine, text } of rows.filter(({ kind }) => kind === 'added')) rebuilt.splice(newLine! - 1, 0, text)
    expect(rebuilt).toEqual(after)
    for (const { oldLine, newLine, text } of rows.filter(({ kind }) => kind === 'context')) expect([before[oldLine! - 1], after[newLine! - 1]]).toEqual([text, text])
  }
})

test('stays fast for large files that were rewritten', () => {
  const started = performance.now()
  const text = diff(numbered(20_000).join('\n'), numbered(20_000).map((line) => `new ${line}`).join('\n'))
  expect(text.match(/^\+new/gm)).toHaveLength(20_000)
  expect(performance.now() - started).toBeLessThan(2_000)
})
