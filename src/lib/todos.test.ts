import { expect, test } from 'bun:test'

import type { ConversationMessage } from '../conversation/conversation-types'
import { getTodos, parseTodos, summarizeTodos, type TodoStatus } from './todos'

let count = 0
const message = (role: ConversationMessage['role'], metadata?: ConversationMessage['metadata']): ConversationMessage => ({
  id: String(count++), role, content: '', timestamp: '2026-12-26T12:00:00.000Z', metadata,
})
const update = (statuses: TodoStatus[], toolStatus: 'completed' | 'failed' = 'completed') => message('tool', {
  toolName: 'updateTodos', toolStatus, toolArgs: { todos: statuses.map((status, index) => ({ content: `step ${index}`, status })) },
})
const statuses = (messages: ConversationMessage[]) => getTodos(messages).map(({ status }) => status)

test('the last successful update is the list', () => {
  expect(getTodos([])).toEqual([])
  expect(statuses([update(['pending']), message('user'), update(['completed', 'in_progress']), update(['pending'], 'failed'), message('assistant')])).toEqual(['completed', 'in_progress'])
  expect(statuses([update(['pending']), update([])])).toEqual([])
})

test('a finished list goes away with the next request, an unfinished one stays', () => {
  const done = update(['completed', 'completed'])
  expect(statuses([message('user'), done, message('assistant')])).toHaveLength(2)
  expect(statuses([message('user'), done, message('user', { steering: true })])).toHaveLength(2)
  expect(statuses([message('user'), done, message('user')])).toEqual([])
  expect(statuses([update(['completed', 'pending']), message('user')])).toHaveLength(2)
})

test('survives compaction in the summary', () => {
  const summary = message('user', { compactionSummary: true, todos: [{ content: 'x', status: 'pending' }] })
  expect(statuses([summary, message('user')])).toEqual(['pending'])
  expect(statuses([summary, update(['in_progress'])])).toEqual(['in_progress'])
})

test('reads whatever a model sends', () => {
  expect(parseTodos([{ content: ' a ', status: 'done' }, { content: '' }, null, 'x', { content: 'b', status: 'completed' }])).toEqual([
    { content: 'a', status: 'pending' }, { content: 'b', status: 'completed' },
  ])
  expect(summarizeTodos(parseTodos([{ content: 'a', status: 'completed' }, { content: 'b' }]))).toBe('1/2 done · b')
})
