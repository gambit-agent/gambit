import { expect, test } from 'bun:test'

import { groupConversationRenderItems, parseAssistantReasoning } from './ConversationPanel'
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
