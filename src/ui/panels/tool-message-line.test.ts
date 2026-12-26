import { expect, test } from 'bun:test'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { formatToolMessageLine, formatToolMessagePresentation, toolMessageRunningFrames } from './tool-message-line'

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
  expect(presentation.detailLines).toEqual([{ text: '  └ Read REFERENCE.md' }])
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
  expect(presentation.detailLines).toEqual([{ text: '  └ /home/sergio/.agents/skills/opentui' }])
  expect(JSON.stringify(presentation)).not.toContain('Very long instructions')
})

test('an edit carries its changes, a new file those from what was written', () => {
  const patch = ['--- a/src/a.ts', '+++ b/src/a.ts', '@@ -12,2 +12,3 @@', ' one', '+two', ' three', '--- a/b.ts', '+++ /dev/null', '@@ -1 +0,0 @@', '-gone', ''].join('\n')
  const patched = formatToolMessagePresentation(createToolMessage('completed', { toolName: 'patchFile', toolArgs: { patch } }))
  expect(patched.heading).toBe('Edited 2 files (+1 -1)')
  expect(patched.files?.map(({ path, status }) => [path, status])).toEqual([['src/a.ts', 'modified'], ['b.ts', 'deleted']])
  expect(patched.files?.[0]?.hunks[0]?.rows).toEqual([
    { kind: 'context', text: 'one', oldLine: 12, newLine: 12 },
    { kind: 'added', text: 'two', newLine: 13 },
    { kind: 'context', text: 'three', oldLine: 13, newLine: 14 },
  ])

  const written = formatToolMessagePresentation(createToolMessage('completed', {
    toolName: 'write', toolArgs: { path: 'new.ts', content: 'a\nb\n' }, toolResult: 'Wrote 4 bytes to new file new.ts.',
  }))
  expect(written.heading).toBe('Created new.ts (+2 -0)')
  // A failed or running edit has changed nothing.
  for (const status of ['failed', 'started'] as const) {
    expect(formatToolMessagePresentation(createToolMessage(status, { toolName: 'patchFile', toolArgs: { patch } })).files).toBeUndefined()
  }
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
  expect(presentation.detailLines).toEqual([{ text: '  └ Read REFERENCE.md' }])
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
  expect(presentation.detailLines).toEqual([{ text: '  └ Patch failed.' }])
})

test('the call reason is shown first, above the tool own detail', () => {
  const running = formatToolMessagePresentation(
    createToolMessage('started', { toolPreamble: 'checking how submit routes input' }),
  )

  expect(running.detailLines[0]).toEqual({
    text: '  └ checking how submit routes input'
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
