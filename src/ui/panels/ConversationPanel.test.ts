import { expect, test } from 'bun:test'

import { foldMessage, formatTimestamp, groupConversationRenderItems, parseAssistantReasoning } from './ConversationPanel'
import { splitAttachedFiles } from '../../lib/attached-files'
import { shouldRenderMessageTimestamp } from './ConversationPanel'
import type { ConversationMessage } from '../../conversation/conversation-types'

function createMessage(role: ConversationMessage['role'], content: string): ConversationMessage {
  return {
    id: `${role}-1`,
    role,
    content,
    timestamp: '2026-04-01T12:00:00.000Z',
  }
}

function createToolMessage(
  id: string,
  toolName: string,
  toolArgs: Record<string, unknown>,
  toolStatus: NonNullable<ConversationMessage['metadata']>['toolStatus'] = 'completed',
): ConversationMessage {
  return {
    id,
    role: 'tool',
    content: '',
    timestamp: '2026-04-01T12:00:00.000Z',
    metadata: {
      toolName,
      toolArgs,
      toolStatus,
    },
  }
}

test('parses assistant reasoning prefix into reasoning and response sections', () => {
  expect(parseAssistantReasoning('Reasoning:\nInspect intent.\n\nDone.')).toEqual({
    reasoning: 'Inspect intent.',
    response: 'Done.',
  })
})

test('parses streaming reasoning before the answer starts', () => {
  expect(parseAssistantReasoning('Reasoning:\nStill thinking...')).toEqual({
    reasoning: 'Still thinking...',
    response: '',
  })
})

test('ignores regular assistant text', () => {
  expect(parseAssistantReasoning('Reasoning is useful, but this is normal prose.')).toBeNull()
})

test('omits timestamp footer for assistant thought blocks', () => {
  expect(shouldRenderMessageTimestamp(createMessage('assistant', 'Reasoning:\nInspect intent.'))).toBe(false)
  expect(shouldRenderMessageTimestamp(createMessage('assistant', 'Reasoning:\nInspect intent.\n\nDone.'))).toBe(false)
})

test('keeps timestamps on ordinary answers and omits them on user prompts', () => {
  expect(shouldRenderMessageTimestamp(createMessage('assistant', 'Done.'))).toBe(true)
  expect(shouldRenderMessageTimestamp(createMessage('user', 'Please inspect this.'))).toBe(false)
})

test('long messages are folded, short ones are not', () => {
  const log = Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n')
  expect(foldMessage(log)).toEqual({ shown: log.split('\n').slice(0, 8).join('\n'), hiddenLines: 32 })
  expect(foldMessage('one\ntwo')).toBeNull()
  expect(foldMessage('x'.repeat(5_000))?.shown).toHaveLength(800)
})

test('attached files are named instead of shown', () => {
  const content = 'fix @a.ts\n\nFile context from @ mentions:\n\n<file_context>\n<file path="a.ts">\ncode\n\n</file>\n<file path="b/c.ts">\nmore\n\n</file>\n</file_context>'
  expect(splitAttachedFiles(content)).toEqual({ text: 'fix @a.ts', files: ['a.ts', 'b/c.ts'] })
  expect(splitAttachedFiles('plain')).toEqual({ text: 'plain', files: [] })
})

test('the date is only shown when it is another day', () => {
  const noon = new Date(2026, 3, 1, 12, 5)
  expect(formatTimestamp(noon.toISOString(), new Date(2026, 3, 1, 18))).toMatch(/^12:05/)
  expect(formatTimestamp(noon.toISOString(), new Date(2026, 3, 2))).toMatch(/, 12:05/)
})

test('todo updates are left out, because the list is always in view', () => {
  const update = createToolMessage('t', 'updateTodos', { todos: [] })
  expect(groupConversationRenderItems([update], false)).toEqual([])
  expect(groupConversationRenderItems([update], true)).toHaveLength(1)
  expect(groupConversationRenderItems([createToolMessage('t', 'updateTodos', {}, 'failed')], false)).toHaveLength(1)
})

test('groups adjacent explored tool messages in normal mode', () => {
  const items = groupConversationRenderItems(
    [
      createToolMessage('tool-1', 'readFile', { path: 'src/repl/ReplScreen.tsx' }),
      createToolMessage('tool-2', 'readFile', { path: 'src/lib/modelPicker.ts' }),
      createToolMessage('tool-3', 'readFile', { path: 'src/tools/mcp.ts' }),
    ],
    false,
  )

  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({
    type: 'tool-group',
    messages: [{ id: 'tool-1' }, { id: 'tool-2' }, { id: 'tool-3' }],
  })
})

test('keeps cancelled tool messages out of explored groups so they stay visible', () => {
  const items = groupConversationRenderItems(
    [
      createToolMessage('tool-1', 'readFile', { path: 'src/repl/ReplScreen.tsx' }),
      createToolMessage('tool-2', 'readFile', { path: 'src/lib/modelPicker.ts' }, 'cancelled'),
      createToolMessage('tool-3', 'readFile', { path: 'src/tools/mcp.ts' }),
    ],
    false,
  )

  expect(items).toHaveLength(3)
  expect(items[0]).toMatchObject({ type: 'tool-group', messages: [{ id: 'tool-1' }] })
  expect(items[1]).toMatchObject({ type: 'message', message: { id: 'tool-2' } })
  expect(items[2]).toMatchObject({ type: 'tool-group', messages: [{ id: 'tool-3' }] })
})

test('does not group tool messages in transcript mode', () => {
  const items = groupConversationRenderItems(
    [
      createToolMessage('tool-1', 'readFile', { path: 'src/repl/ReplScreen.tsx' }),
      createToolMessage('tool-2', 'readFile', { path: 'src/lib/modelPicker.ts' }),
    ],
    true,
  )

  expect(items).toEqual([
    { type: 'message', message: expect.objectContaining({ id: 'tool-1' }) },
    { type: 'message', message: expect.objectContaining({ id: 'tool-2' }) },
  ])
})

test('an assistant message absorbed as a tool preamble is not also rendered as prose', () => {
  const preamble: ConversationMessage = {
    id: 'assistant-preamble',
    role: 'assistant',
    content: 'checking how submit routes input',
    timestamp: '2026-04-01T12:00:00.000Z',
  }
  const toolMessage: ConversationMessage = {
    ...createToolMessage('tool-1', 'executeShell', { command: 'ls' }),
    metadata: {
      toolCallId: 'tool-1',
      toolName: 'executeShell',
      toolArgs: { command: 'ls' },
      toolStatus: 'completed',
      toolPreamble: 'checking how submit routes input',
      toolPreambleSourceId: 'assistant-preamble',
    },
  }
  const messages = [createMessage('user', 'look around'), preamble, toolMessage]

  const items = groupConversationRenderItems(messages, false)

  expect(items.some((item) => item.type === 'message' && item.message.id === 'assistant-preamble')).toBe(false)
  expect(items).toHaveLength(2)

  // Transcript mode is the raw view: nothing is folded away there.
  const transcript = groupConversationRenderItems(messages, true)
  expect(transcript).toHaveLength(3)
})

test('assistant messages no tool claimed as a preamble still render', () => {
  const messages = [
    createMessage('assistant', 'checking how submit routes input'),
    createToolMessage('tool-1', 'executeShell', { command: 'ls' }),
  ]

  const items = groupConversationRenderItems(messages, false)

  expect(items.some((item) => item.type === 'message' && item.message.role === 'assistant')).toBe(true)
})
