import { describe, expect, test } from 'bun:test'

import { shouldRequestNextPromptSuggestion, type NextPromptTriggerInput } from './useNextPromptSuggestion'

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
