import { expect, test } from 'bun:test'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { inferFiletype } from '../../lib/change-diff'
import { theme } from '../theme'
import { formatToolMessageLine, formatToolMessagePresentation, previewTokenFg, splitPreviewCodeTokens, toolMessageRunningFrames } from './tool-message-line'
import { resolvePreviewSegmentFg } from './ConversationPanel'

function createToolMessage(
  status: 'started' | 'completed' | 'failed' | 'cancelled',
  metadata: NonNullable<ConversationMessage['metadata']> = {},
): ConversationMessage {
  return {
    id: 'tool-1',
    role: 'tool',
    content: '',
    timestamp: '2026-04-01T12:00:00.000Z',
    metadata: {
      toolName: 'executeShell',
      toolArgs: { command: 'echo hello' },
      toolStatus: status,
      ...metadata,
    },
  }
}

test('formats running tool messages with a tool-specific prefix', () => {
  const line = formatToolMessageLine(createToolMessage('started'), 1)

  expect(line.indicator).toBe(toolMessageRunningFrames[1])
  expect(line.text).toBe('• Ran echo hello')
})

test('omits the animated indicator once the tool finishes', () => {
  const line = formatToolMessageLine(createToolMessage('completed'), 2)

  expect(line.indicator).toBeNull()
  expect(line.text).toBe('• Ran echo hello')
})

test('uses varied action verbs based on the tool name', () => {
  expect(
    formatToolMessageLine(createToolMessage('completed', { toolName: 'readFile', toolArgs: { path: 'src/index.tsx' } })).text,
  ).toBe('• Explored')
  expect(
    formatToolMessageLine(createToolMessage('started', { toolName: 'searchFiles', toolArgs: { pattern: 'TODO' } })).text,
  ).toBe('• Explored')
  expect(
    formatToolMessageLine(createToolMessage('completed', { toolName: 'patchFile', toolArgs: { path: 'src/index.tsx' } })).text,
  ).toStartWith('• Edited')
  expect(
    formatToolMessageLine(createToolMessage('completed', { toolName: 'listTasks', toolArgs: {} })).text,
  ).toBe('• Explored')
  expect(
    formatToolMessageLine(createToolMessage('started', { toolName: 'waitForTasks', toolArgs: { taskIds: ['a'] } })).text,
  ).toBe('• Explored')
  expect(
    formatToolMessageLine(
      createToolMessage('started', {
        toolName: 'runAgents',
        toolArgs: { agents: [{ role: 'explorer', prompt: 'inspect' }] },
      }),
    ).text,
  ).toStartWith('• Delegated')
})

test('formats read tools as explored tree entries', () => {
  const presentation = formatToolMessagePresentation(
    createToolMessage('completed', { toolName: 'readFile', toolArgs: { path: 'REFERENCE.md' } }),
  )

  expect(presentation.heading).toBe('Explored')
  expect(presentation.detailLines).toEqual([{ text: '  └ Read REFERENCE.md', kind: 'normal' }])
})

test('formats skill activation without dumping the skill body', () => {
  const presentation = formatToolMessagePresentation(
    createToolMessage('completed', {
      toolName: 'activateSkill',
      toolArgs: { name: 'opentui' },
      toolResult: [
        '<skill_content name="opentui" scope="project">',
        '# OpenTUI Platform Skill',
        'Very long instructions.',
        '',
        'Skill directory: /home/sergio/.agents/skills/opentui',
        '</skill_content>',
      ].join('\n'),
    }),
  )

  expect(presentation.heading).toBe('Activated skill · opentui')
  expect(presentation.detailLines).toEqual([{ text: '  └ /home/sergio/.agents/skills/opentui', kind: 'normal' }])
  expect(JSON.stringify(presentation)).not.toContain('Very long instructions')
})

test('formats edited file diffs with counts and a compact changed-line preview', () => {
  const presentation = formatToolMessagePresentation(
    createToolMessage('completed', {
      toolName: 'patchFile',
      toolArgs: {
        patch: [
          'diff --git a/src/repl/components/ReplHeader.tsx b/src/repl/components/ReplHeader.tsx',
          '--- a/src/repl/components/ReplHeader.tsx',
          '+++ b/src/repl/components/ReplHeader.tsx',
          '@@ -12,2 +12,3 @@',
          '       alignItems="center"',
          '+      paddingTop={1}',
          '       paddingBottom={1}',
          '',
        ].join('\n'),
      },
    }),
  )

  expect(presentation.heading).toBe('Edited src/repl/components/ReplHeader.tsx (+1 -0)')
  expect(presentation.detailLines.map(({ text, kind }) => ({ text, kind }))).toEqual([
    { text: '    12        alignItems="center"', kind: 'context' },
    { text: '    13 +      paddingTop={1}', kind: 'added' },
    { text: '    14        paddingBottom={1}', kind: 'context' },
  ])
  // Plain-text fallbacks are unchanged so grouping/tests/clipboard keep working.
  for (const line of presentation.detailLines) {
    expect(line.segments?.map((segment) => segment.text).join('')).toBe(line.text)
  }
})

test('a TS diff preview carries syntax-tinted segments with bg + sign colors intact', () => {
  const presentation = formatToolMessagePresentation(
    createToolMessage('completed', {
      toolName: 'patchFile',
      toolArgs: {
        patch: [
          'diff --git a/src/app.ts b/src/app.ts',
          '--- a/src/app.ts',
          '+++ b/src/app.ts',
          '@@ -1,2 +1,3 @@',
          " const name = 'gambit'",
          "+ const label = 'hello' // greeting",
          ' const count = 42',
          '',
        ].join('\n'),
      },
    }),
  )

  const added = presentation.detailLines.find((line) => line.kind === 'added')
  expect(added?.filetype).toBe('typescript')
  // Marker-only tint: the first segment is the line-number + sign prefix.
  expect(added?.segments?.[0]?.text).toMatch(/^\s+2 \+$/)
  expect(added?.segments?.[0]?.tokenKind).toBeUndefined()
  const tinted = added?.segments?.filter((segment) => segment.tokenKind) ?? []
  expect(tinted.length).toBeGreaterThan(0)
  expect(tinted.some((segment) => segment.tokenKind === 'string')).toBe(true)
  // Prefix inherits the diff fg; tinted spans resolve to theme foregrounds.
  expect(resolvePreviewSegmentFg(added?.segments?.[0] ?? { text: '' }, theme.diffAddedFg)).toBeUndefined()
  for (const segment of tinted) {
    expect(resolvePreviewSegmentFg(segment, theme.diffAddedFg)).not.toBe(theme.diffAddedFg)
  }
  // Context rows keep dim styling and still join back to the fallback text.
  const context = presentation.detailLines.find((line) => line.kind === 'context')
  expect(context?.segments?.map((segment) => segment.text).join('')).toBe(context?.text)
})

test('an unknown-extension diff yields marker-only tint with no language', () => {
  expect(inferFiletype('notes.unknownext')).toBeUndefined()
  expect(inferFiletype('file.xyz123')).toBeUndefined()

  const presentation = formatToolMessagePresentation(
    createToolMessage('completed', {
      toolName: 'patchFile',
      toolArgs: {
        patch: [
          'diff --git a/notes.unknownext b/notes.unknownext',
          '--- a/notes.unknownext',
          '+++ b/notes.unknownext',
          '@@ -1,1 +1,2 @@',
          ' hello',
          "+ world 'quoted' // note",
          '',
        ].join('\n'),
      },
    }),
  )

  const added = presentation.detailLines.find((line) => line.kind === 'added')
  expect(added?.filetype).toBeUndefined()
  expect(added?.segments).toEqual([{ text: '     2 +' }, { text: " world 'quoted' // note" }])
  expect(added?.segments?.map((segment) => segment.text).join('')).toBe(added?.text)
})

test('the preview tokenizer splits strings, comments, and numbers', () => {
  expect(splitPreviewCodeTokens("const label = 'hello' // greeting")).toEqual([
    { text: 'const label = ', kind: 'plain' },
    { text: "'hello'", kind: 'string' },
    { text: ' ', kind: 'plain' },
    { text: '// greeting', kind: 'comment' },
  ])
  expect(splitPreviewCodeTokens('const count = 42')).toContainEqual({ text: '42', kind: 'number' })
  expect(previewTokenFg('string', theme)).toBe(theme.codeBlockAccent)
  expect(previewTokenFg('comment', theme)).toBe(theme.statusFg)
  expect(previewTokenFg('number', theme)).toBe(theme.codeBlockFg)
  expect(previewTokenFg('plain', theme)).toBeUndefined()
})

test('the preview tokenizer picks its comment rule from the filetype', () => {
  // `#` is not a comment in CSS or TS: a shared rule greyed out hex colours
  // and private fields to end of line.
  expect(splitPreviewCodeTokens('  color: #ff0000;', 'css')).not.toContainEqual(
    expect.objectContaining({ kind: 'comment' }),
  )
  expect(splitPreviewCodeTokens('    this.#count += 1', 'typescript')).not.toContainEqual(
    expect.objectContaining({ kind: 'comment' }),
  )

  // ...and `//` is not a comment in shell, where it shows up inside URLs.
  expect(splitPreviewCodeTokens('curl https://example.com', 'bash')).not.toContainEqual(
    expect.objectContaining({ kind: 'comment' }),
  )

  // Each language still highlights its own line comment.
  expect(splitPreviewCodeTokens('rm -rf dist # clean', 'bash')).toContainEqual({ text: '# clean', kind: 'comment' })
  expect(splitPreviewCodeTokens('const x = 1 // one', 'typescript')).toContainEqual({ text: '// one', kind: 'comment' })
})

test('inferFiletype keeps the languages the extension pass-through used to cover', () => {
  expect(inferFiletype('build.zig')).toBe('zig')
  expect(inferFiletype('ci.yml')).toBe('yaml')
  expect(inferFiletype('action.yaml')).toBe('yaml')
  expect(inferFiletype('Cargo.toml')).toBe('toml')
  expect(inferFiletype('schema.sql')).toBe('sql')
})


test('marks cancelled tools so they do not render identically to completed ones', () => {
  const cancelled = formatToolMessagePresentation(createToolMessage('cancelled'))
  const completed = formatToolMessagePresentation(createToolMessage('completed'))

  expect(cancelled.indicator).toBeNull()
  expect(cancelled.heading).toBe('Ran echo hello (cancelled)')
  expect(cancelled.heading).not.toBe(completed.heading)
})

test('keeps the explored detail line on a cancelled read tool', () => {
  const presentation = formatToolMessagePresentation(
    createToolMessage('cancelled', { toolName: 'readFile', toolArgs: { path: 'REFERENCE.md' } }),
  )

  expect(presentation.heading).toBe('Explored (cancelled)')
  expect(presentation.detailLines).toEqual([{ text: '  └ Read REFERENCE.md', kind: 'normal' }])
})

test('does not render failed patch inputs as completed edits', () => {
  const presentation = formatToolMessagePresentation(
    createToolMessage('failed', {
      toolName: 'patchFile',
      toolArgs: {
        patch: [
          'diff --git a/src/index.tsx b/src/index.tsx',
          '--- a/src/index.tsx',
          '+++ b/src/index.tsx',
          '@@ -1,1 +1,1 @@',
          '-old',
          '+new',
          '',
        ].join('\n'),
      },
      toolResult: 'Patch failed.',
    }),
  )

  expect(presentation.heading).toBe('patchFile failed')
  expect(presentation.detailLines).toEqual([{ text: '  └ Patch failed.', kind: 'normal' }])
})

test('the call reason is shown first, above the tool own detail', () => {
  const running = formatToolMessagePresentation(
    createToolMessage('started', { toolPreamble: 'checking how submit routes input' }),
  )

  expect(running.detailLines[0]).toEqual({
    text: '  └ checking how submit routes input',
    kind: 'normal',
  })
})

test('the call reason survives failure and cancellation', () => {
  const failed = formatToolMessagePresentation(
    createToolMessage('failed', {
      toolPreamble: 'running the type checker',
      toolResult: 'Error: boom',
    }),
  )
  const cancelled = formatToolMessagePresentation(
    createToolMessage('cancelled', { toolPreamble: 'running the type checker' }),
  )

  expect(failed.detailLines[0]?.text).toBe('  └ running the type checker')
  expect(cancelled.detailLines[0]?.text).toBe('  └ running the type checker')
  expect(cancelled.heading).toContain('(cancelled)')
})

test('a tool call with no stated reason renders unchanged', () => {
  const withoutPreamble = formatToolMessagePresentation(createToolMessage('completed'))
  const blankPreamble = formatToolMessagePresentation(createToolMessage('completed', { toolPreamble: '   ' }))

  expect(blankPreamble.detailLines).toEqual(withoutPreamble.detailLines)
})
