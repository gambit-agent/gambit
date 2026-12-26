import { describe, expect, test } from 'bun:test'

import type { TaskRecord } from '../../tasks/task-types'
import {
  hasRunningBackgroundWork,
  shouldRequestNextPromptSuggestion,
  type NextPromptTriggerInput,
} from './useNextPromptSuggestion'

const base: NextPromptTriggerInput = {
  previousStatus: 'running',
  status: 'idle',
  error: null,
  conversationId: 'conversation-1',
  previousConversationId: 'conversation-1',
  inputValue: '',
  hasContext: true,
  hasRunningBackgroundWork: false,
}

describe('shouldRequestNextPromptSuggestion', () => {
  test('allows a clean running -> idle transition with an empty composer', () => {
    expect(shouldRequestNextPromptSuggestion(base)).toBe(true)
  })

  test('does not fire on initial mount or while still running', () => {
    expect(shouldRequestNextPromptSuggestion({ ...base, previousStatus: null })).toBe(false)
    expect(shouldRequestNextPromptSuggestion({ ...base, status: 'running' })).toBe(false)
    expect(shouldRequestNextPromptSuggestion({ ...base, previousStatus: 'idle' })).toBe(false)
  })

  test('suppresses suggestions after errors, with a draft, or without context', () => {
    expect(shouldRequestNextPromptSuggestion({ ...base, error: 'Generation cancelled.' })).toBe(false)
    expect(shouldRequestNextPromptSuggestion({ ...base, inputValue: 'draft' })).toBe(false)
    expect(shouldRequestNextPromptSuggestion({ ...base, hasContext: false })).toBe(false)
  })

  test('suppresses suggestions when the conversation changed', () => {
    expect(shouldRequestNextPromptSuggestion({
      ...base,
      conversationId: 'conversation-2',
    })).toBe(false)
    expect(shouldRequestNextPromptSuggestion({ ...base, previousConversationId: null })).toBe(false)
  })

  test('suppresses suggestions while background work is still running', () => {
    expect(shouldRequestNextPromptSuggestion({ ...base, hasRunningBackgroundWork: true })).toBe(false)
  })
})

function task(overrides: Partial<TaskRecord>): TaskRecord {
  return {
    id: 't1',
    kind: 'agent',
    title: 'Agent · worker',
    status: 'running',
    background: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('hasRunningBackgroundWork', () => {
  test('holds suggestions back for agents, workflows and teams', () => {
    expect(hasRunningBackgroundWork([task({ kind: 'agent', status: 'running' })], false)).toBe(true)
    expect(hasRunningBackgroundWork([task({ kind: 'agent', status: 'pending' })], false)).toBe(true)
    expect(hasRunningBackgroundWork([task({ kind: 'workflow', status: 'running' })], false)).toBe(true)
    expect(hasRunningBackgroundWork([], true)).toBe(true)
  })

  test('ignores shell commands such as a dev server or file watcher left running', () => {
    expect(hasRunningBackgroundWork([task({ kind: 'shell', status: 'running' })], false)).toBe(false)
    expect(hasRunningBackgroundWork([task({ kind: 'shell', status: 'pending' })], false)).toBe(false)
  })

  test('ignores finished work', () => {
    expect(hasRunningBackgroundWork([task({ kind: 'agent', status: 'completed' })], false)).toBe(false)
    expect(hasRunningBackgroundWork([task({ kind: 'workflow', status: 'failed' })], false)).toBe(false)
    expect(hasRunningBackgroundWork([], false)).toBe(false)
  })
})
