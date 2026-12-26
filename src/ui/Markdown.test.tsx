import { afterEach, expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import { act } from 'react'

import { Markdown } from './Markdown'

let setup: Awaited<ReturnType<typeof testRender>> | null = null

afterEach(async () => {
  await act(async () => {
    setup?.renderer.destroy()
  })
  setup = null
})

async function renderMarkdown(content: string, width: number): Promise<string> {
  setup = await testRender(
    <box flexDirection="column" width={width}>
      <Markdown content={content} availableWidth={width} />
    </box>,
    { width, height: 30 },
  )
  await setup.renderOnce()
  return setup.captureCharFrame()
}

const FLOWCHART_BLOCK = ['```mermaid', 'flowchart LR', '  A[Composer] --> B[Runner]', '```'].join('\n')

test('a mermaid flowchart block is drawn as a diagram', async () => {
  const frame = await renderMarkdown(FLOWCHART_BLOCK, 60)

  expect(frame).toContain('Composer')
  expect(frame).toContain('Runner')
  expect(frame).toContain('▶')
  // The source must not also be shown once the diagram rendered.
  expect(frame).not.toContain('flowchart LR')
})

test('a mermaid sequence block is drawn as a diagram', async () => {
  const frame = await renderMarkdown(
    ['```mermaid', 'sequenceDiagram', '  C->>R: submit', '```'].join('\n'),
    60,
  )

  expect(frame).toContain('submit')
  expect(frame).toContain('▶')
  expect(frame).not.toContain('sequenceDiagram')
})

test('a diagram is drawn once its block is complete', async () => {
  const frame = await renderMarkdown(FLOWCHART_BLOCK.replace(/\n```$/, ''), 60)
  expect(frame).toContain('flowchart LR')
})

test('an unsupported diagram type falls back to its source', async () => {
  const frame = await renderMarkdown(
    ['```mermaid', 'pie title Tools', '  "Read" : 40', '```'].join('\n'),
    60,
  )

  // Nothing the model wrote may be lost to a rendering limit.
  expect(frame).toContain('pie title Tools')
  expect(frame).toContain('mermaid')
})

test('a diagram too wide to scale falls back to its source', async () => {
  const frame = await renderMarkdown(FLOWCHART_BLOCK, 12)

  expect(frame).toContain('flowchart')
})

test('a non-mermaid code block is untouched', async () => {
  const frame = await renderMarkdown(['```ts', 'const value = 1', '```'].join('\n'), 60)

  expect(frame).toContain('const value = 1')
  expect(frame).toMatch(/ts +copy/)
})

test('a table is drawn as a grid that fits the available width', async () => {
  const table = [
    '| Name | Role | Status |',
    '|---|---|---|',
    '| Alice | Developer | Active |',
    '| Charlie | Manager | Offline |',
  ].join('\n')

  const frame = await renderMarkdown(table, 34)
  const lines = frame.split('\n')

  expect(frame).toContain('╭')
  expect(frame).toContain('Name')
  expect(frame).toContain('Alice')
  // Columns shrink to fit rather than the grid being clipped mid-cell.
  for (const line of lines) {
    expect(line.trimEnd().length).toBeLessThanOrEqual(34)
  }
  expect(lines.some((line) => line.includes('╮'))).toBe(true)
})

test('a table nested in a list item is still drawn as a grid', async () => {
  const content = ['- here is the data:', '  | Name | Role |', '  |---|---|', '  | Alice | Dev |'].join('\n')

  const frame = await renderMarkdown(content, 50)

  expect(frame).toContain('here is the data:')
  expect(frame).toContain('╭')
  expect(frame).toContain('Alice')
  // The raw delimiter row must never survive into the output.
  expect(frame).not.toContain('|---|')
})

test('a task list has one box per item and no gaps', async () => {
  const frame = await renderMarkdown('- [x] First\n- [ ] Second', 30)
  expect(frame.trimEnd().split('\n').map((line) => line.trimEnd())).toEqual(['✓ First', '○ Second'])
})

test('a table with too many columns for the width becomes a list', async () => {
  const row = ['alpha beta', 'gamma delta', 'epsilon zeta', 'eta theta'].join(' | ')
  const frame = await renderMarkdown(`| A | B | C | D |\n|--|--|--|--|\n| ${row} |`, 30)
  expect(frame).toContain('A: alpha beta')
  expect(frame).toContain('D: eta theta')
  expect(frame).not.toContain('╭')
})

test('the address of a link is not repeated when it is the text', async () => {
  const frame = await renderMarkdown('https://bun.sh and [docs](https://bun.sh/docs)', 70)
  expect(frame.trim()).toBe('https://bun.sh and docs <https://bun.sh/docs>')
})
