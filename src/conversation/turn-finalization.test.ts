import { expect, test } from 'bun:test'

import { maxAgentSteps } from '../config'
import type { ConversationMessage } from './conversation-types'
import {
  appendTurnNote,
  buildTruncationNote,
  cancelInFlightToolMessages,
  finalizeInFlightToolMessages,
  persistExecutedToolMessages,
  type TurnFinalizationStore,
} from './turn-finalization'

function toolMessage(
  id: string,
  overrides: Partial<ConversationMessage> = {},
): ConversationMessage {
  return {
    id,
    role: 'tool',
    content: `started ${id}`,
    timestamp: new Date().toISOString(),
    metadata: { toolCallId: id, toolName: 'bash', toolStatus: 'started' },
    ...overrides,
  }
}

function makeStore(messages: ConversationMessage[] = []): TurnFinalizationStore & {
  messages: ConversationMessage[]
  updated: { id: string; patch: Partial<ConversationMessage> }[]
  persisted: ConversationMessage[][]
  persistError?: Error
} {
  const state = {
    messages: [...messages],
    updated: [] as { id: string; patch: Partial<ConversationMessage> }[],
    persisted: [] as ConversationMessage[][],
    persistError: undefined as Error | undefined,
    getSnapshot() {
      return { messages: state.messages }
    },
    updateMessage(id: string, patch: Partial<ConversationMessage>) {
      state.updated.push({ id, patch })
      state.messages = state.messages.map((message) => (message.id === id ? { ...message, ...patch } : message))
    },
    async persistMessages(next: readonly ConversationMessage[]) {
      if (state.persistError) {
        throw state.persistError
      }
      state.persisted.push([...next])
    },
  }
  return state
}

test('abort marks this turn in-flight tools cancelled', () => {
  const store = makeStore([
    { id: 'before', role: 'user', content: 'hi', timestamp: new Date().toISOString() },
    toolMessage('tc-abort'),
  ])

  cancelInFlightToolMessages(store, 1)

  expect(store.messages[1]?.metadata?.toolStatus).toBe('cancelled')
  expect(store.messages[1]?.metadata?.toolResult).toBe('[cancelled by user]')
  expect(store.messages[1]?.content).toContain('[cancelled by user]')
  // Messages before the turn boundary are untouched.
  expect(store.updated).toHaveLength(1)
  expect(store.updated[0]?.id).toBe('tc-abort')
})

test('error marks this turn in-flight tools failed', () => {
  const store = makeStore([
    toolMessage('tc-done', { metadata: { toolCallId: 'tc-done', toolName: 'bash', toolStatus: 'completed' } }),
    toolMessage('tc-inflight'),
  ])

  finalizeInFlightToolMessages(store, 1, 'failed', '[interrupted by error]')

  expect(store.messages[0]?.metadata?.toolStatus).toBe('completed')
  expect(store.messages[1]?.metadata?.toolStatus).toBe('failed')
  expect(store.messages[1]?.metadata?.toolResult).toBe('[interrupted by error]')
})

test('step-limit note only fires when the run was actually cut short', () => {
  expect(buildTruncationNote('length', 1)).toContain('truncated')
  expect(buildTruncationNote('stop', maxAgentSteps)).toBeNull()
  expect(buildTruncationNote('tool-calls', maxAgentSteps)).toContain(`${maxAgentSteps}-step limit`)
  expect(buildTruncationNote('tool-calls', maxAgentSteps - 1)).toBeNull()
  expect(buildTruncationNote('interrupted', 1)).toContain('incomplete')
  expect(buildTruncationNote(undefined, 0)).toBeNull()
})

test('appendTurnNote rewrites the last assistant message and the returned content', () => {
  const store = makeStore([
    {
      id: 'a1',
      role: 'assistant',
      content: 'partial answer',
      timestamp: new Date().toISOString(),
    },
  ])

  const returned = appendTurnNote(store, 0, 'partial answer', '[Note: truncated]')

  expect(returned).toBe('partial answer\n\n[Note: truncated]')
  expect(store.messages[0]?.content).toBe('partial answer\n\n[Note: truncated]')
})

test('appendTurnNote with no assistant message still returns the note', () => {
  const store = makeStore([])
  const returned = appendTurnNote(store, 0, '', '[Note: truncated]')

  expect(returned).toBe('[Note: truncated]')
  expect(store.updated).toHaveLength(0)
})

test('persistExecutedToolMessages keeps tools plus steering, drops the rest', async () => {
  const store = makeStore([
    {
      id: 'assistant-1',
      role: 'assistant',
      content: 'draft',
      timestamp: new Date().toISOString(),
    },
    toolMessage('tc-1'),
    {
      id: 'steer-1',
      role: 'user',
      content: 'stop and run the tests',
      timestamp: new Date().toISOString(),
      metadata: { steering: true },
    },
  ])

  await persistExecutedToolMessages(store, 0)

  expect(store.persisted).toHaveLength(1)
  expect(store.persisted[0]?.map((message) => message.id)).toEqual(['tc-1', 'steer-1'])
})

test('persistExecutedToolMessages swallows persist errors so the original error survives', async () => {
  const store = makeStore([toolMessage('tc-1')])
  store.persistError = new Error('disk exploded')

  // Must resolve, never reject: the runner rethrows the original turn error.
  await persistExecutedToolMessages(store, 0)
})
