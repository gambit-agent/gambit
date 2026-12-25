import { expect, test } from 'bun:test'

import { RGBA, type ScrollBoxRenderable } from '@opentui/core'
import { testRender } from '@opentui/react/test-utils'
import { act, createRef, useState } from 'react'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { theme } from '../theme'
import { ConversationPanel, groupConversationRenderItems } from './ConversationPanel'
import { formatActivitySummary, formatToolTranscript } from './tool-transcript'

const timestamp = '2026-04-01T12:00:00.000Z'

function tool(id: string, toolName: string, toolArgs: unknown, toolResult?: unknown): ConversationMessage {
  return {
    id, role: 'tool', timestamp, content: '',
    metadata: { toolName, toolArgs, toolResult, toolStatus: 'completed' },
  }
}

const history = tool('log', 'bash', { command: 'git log --oneline' },
  'exit_code: 0\n\nstdout:\n' + Array.from({ length: 10 }, (_, i) => 'commit ' + i).join('\n') + '\n\nstderr: <empty>')
const status = tool('status', 'executeShell', { command: 'git status' }, { stdout: 'Clean', exitCode: 0 })
const read = tool('read', 'readFile', { path: 'README.md' },
  '<path>README.md</path>\n<type>file</type>\n<content>\n1: Hello\n\n(End of file - total 1 lines)\n</content>')
const messages: ConversationMessage[] = [
  { id: 'prompt', role: 'user', timestamp, content: 'What changed?' },
  history,
  { id: 'thought', role: 'assistant', timestamp, content: 'Reasoning:\nChecking history.' },
  status,
  read,
  {
    id: 'answer', role: 'assistant', timestamp,
    content: 'Reasoning:\nChecking results.\n\nOne more step.\n\nLatest changes.',
    metadata: { reasoningText: 'Checking results.\n\nOne more step.', reasoningTokens: 100 },
  },
]

test('the prompt, activity counts and answer align, and a click expands only the tool details', async () => {
  const view = await testRender(
    <ConversationPanel messages={messages} scrollboxRef={createRef<ScrollBoxRenderable>()} />,
    { width: 64, height: 40 },
  )
  try {
    await act(async () => { await view.renderOnce() })
    const lines = view.captureCharFrame().split('\n').map((line) => line.trimEnd())
    expect(lines.filter(Boolean)).toEqual([
      '│', '│  What changed?', '│',
      '   + 2 commands, 1 thought, 1 read',
      '   Latest changes.',
    ])
    const userRow = lines.findIndex((line) => line.includes('What changed?'))
    const spans = view.captureSpans().lines[userRow]!.spans
    expect(spans[0]!.fg.equals(RGBA.fromHex(theme.headerAccent))).toBe(true)
    expect(spans.at(-1)!.bg.equals(RGBA.fromHex(theme.userBg))).toBe(true)
    const toggle = async () => {
      await act(async () => { await view.mockMouse.click(4, userRow + 3) })
      await act(async () => { await view.renderOnce() })
      return view.captureCharFrame()
    }
    const expanded = await toggle()
    expect(expanded).toContain('$ git status')
    expect(expanded).not.toContain('Checking')
    expect(await toggle()).not.toContain('$ git status')
  } finally {
    view.renderer.destroy()
  }
})

test('expanded calls use padded output tails and respect live thinking visibility for saved messages', async () => {
  const ref = createRef<ScrollBoxRenderable>()
  let toggle: () => void
  function Harness() {
    const [visible, setVisible] = useState(false)
    toggle = () => setVisible((value) => !value)
    return <ConversationPanel transcriptMode showThinking={visible} messages={messages} scrollboxRef={ref} />
  }
  const view = await testRender(<Harness />, { width: 42, height: 46 })
  try {
    await act(async () => { await view.renderOnce() })
    const frame = view.captureCharFrame()
    const lines = frame.split('\n').map((line) => line.trimEnd())
    const start = lines.findIndex((line) => line.includes('$ git log'))
    expect(lines.slice(start - 1, start + 4)).toEqual([
      '│', '│  $ git log --oneline', '│', '│  (2 earlier lines)', '│  commit 2',
    ])
    expect(frame).toContain('commit 9')
    expect(frame).toContain('Clean')
    expect(frame).toContain('Read file · README.md')
    expect(frame).toContain('Hello')
    expect(frame).toContain('Latest changes.')
    expect(frame).not.toMatch(/Checking|One more step|reasoning tokens|commit 0|Args:|Result:|exit_code|stdout|stderr|<content>/)
    await act(async () => { toggle() })
    await act(async () => { await view.renderOnce() })
    expect(view.captureCharFrame()).toMatch(/Checking\s+history\./)
    expect(view.captureCharFrame()).toContain('Latest changes.')
    await act(async () => { toggle() })
    await act(async () => { await view.renderOnce() })
    expect(view.captureCharFrame()).not.toContain('Checking')
  } finally {
    view.renderer.destroy()
  }
})

test('running, unsuccessful, and cancelled commands interrupt groups', () => {
  const failure = tool('failure', 'bash', { command: 'bad' }, 'exit_code: 2\n\nstdout: <empty>\n\nstderr:\nBad option')
  for (const middle of [
    failure,
    ...(['started', 'failed', 'cancelled'] as const).map((toolStatus) => ({
      ...failure, metadata: { ...failure.metadata, toolStatus, toolResult: undefined },
    })),
  ]) {
    const items = groupConversationRenderItems([history, middle, read], false)
    expect(items).toHaveLength(3)
    expect(items[1]).toEqual({ type: 'message', message: middle })
  }
  expect(formatToolTranscript(failure)).toEqual({ heading: '$ bad', output: 'Bad option' })
})

test('preserves long shell commands and indentation, with bounded output even on a single line', () => {
  const command = 'echo "' + 'x'.repeat(160) + '"'
  const call = tool('long', 'bash', { command }, 'exit_code: 0\r\n\r\nstdout:\r\n  indented\r\n\r\nstderr: <empty>')
  expect(formatToolTranscript(call)).toEqual({ heading: '$ ' + command, output: '  indented' })
  const long = formatToolTranscript(tool('long', 'bash', { command }, 'x'.repeat(4000) + 'end'))
  expect(long.output.length).toBeLessThan(1500)
  expect(long.output).toEndWith('end')
})

test('counts aliases and pluralizes the activity labels', () => {
  const search = tool('find', 'grep', { pattern: 'foo' })
  const glob = tool('files', 'globFiles', { pattern: '*.ts' })
  expect(formatActivitySummary([search, history, read, glob], 2)).toBe('1 command, 2 thoughts, 1 read, 2 searches')
})
