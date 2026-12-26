import { describe, expect, test } from 'bun:test'

import {
  buildNextPromptPrompt,
  collectNextPromptContext,
  generateNextPromptSuggestion,
  MAX_NEXT_PROMPT_CHARS,
  sanitizeNextPromptSuggestion,
} from './next-prompt'
import type { ConversationMessage } from './conversation-types'

function message(
  role: ConversationMessage['role'],
  content: string,
  overrides: Partial<ConversationMessage> = {},
): ConversationMessage {
  return {
    id: `${role}-${content.length}`,
    role,
    content,
    timestamp: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('collectNextPromptContext', () => {
  test('returns the recent visible exchange when the last message is an assistant reply', () => {
    const entries = collectNextPromptContext([
      message('user', 'Fix the build'),
      message('assistant', 'Done — tests pass.'),
    ])

    expect(entries).toEqual([
      { role: 'user', content: 'Fix the build' },
      { role: 'assistant', content: 'Done — tests pass.' },
    ])
  })

  test('returns null when the last visible message is not an assistant reply', () => {
    expect(collectNextPromptContext([message('user', 'Still waiting')])).toBeNull()
    expect(collectNextPromptContext([
      message('assistant', 'Working on it'),
      message('user', 'Actually, never mind'),
    ])).toBeNull()
  })

  test('skips tool messages between the exchange', () => {
    const entries = collectNextPromptContext([
      message('user', 'Run the tests'),
      message('assistant', 'Running them'),
      message('tool', 'result', { metadata: { toolName: 'bash' } }),
      message('assistant', 'All green.'),
    ])

    expect(entries).toEqual([
      { role: 'user', content: 'Run the tests' },
      { role: 'assistant', content: 'Running them' },
      { role: 'assistant', content: 'All green.' },
    ])
  })

  test('ignores hidden messages and empty assistant replies', () => {
    expect(collectNextPromptContext([
      message('user', 'Hi'),
      message('assistant', '   '),
    ])).toBeNull()

    const entries = collectNextPromptContext([
      message('user', 'Hi'),
      message('assistant', 'Hello!'),
      message('system', 'secret', { hidden: true }),
    ])
    expect(entries).toEqual([
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello!' },
    ])
  })

  test('keeps the tail of long assistant replies and the head of long user prompts', () => {
    const longUser = 'u'.repeat(700)
    const longAssistant = `start ${'a'.repeat(1600)} FINAL CONCLUSION`
    const entries = collectNextPromptContext([
      message('user', longUser),
      message('assistant', longAssistant),
    ])

    expect(entries?.[0]?.content.startsWith('uuuu')).toBe(true)
    expect(entries?.[0]?.content.endsWith('...')).toBe(true)
    expect(entries?.[1]?.content.startsWith('...')).toBe(true)
    expect(entries?.[1]?.content.endsWith('FINAL CONCLUSION')).toBe(true)
  })
})

describe('buildNextPromptPrompt', () => {
  test('formats the transcript and final instruction', () => {
    const prompt = buildNextPromptPrompt([
      { role: 'user', content: 'Add tests' },
      { role: 'assistant', content: 'Tests added.' },
    ])

    expect(prompt).toContain('User: Add tests')
    expect(prompt).toContain('Assistant: Tests added.')
    expect(prompt).toContain('single most likely next prompt')
  })
})

describe('sanitizeNextPromptSuggestion', () => {
  test('strips labels, bullets, quotes, and extra lines', () => {
    expect(sanitizeNextPromptSuggestion('Next prompt: "Run the test suite"')).toBe('Run the test suite')
    expect(sanitizeNextPromptSuggestion('- `Fix the lint errors`\nexplanation')).toBe('Fix the lint errors')
    expect(sanitizeNextPromptSuggestion('1. Update the docs')).toBe('Update the docs')
    expect(sanitizeNextPromptSuggestion('User: Show me the diff')).toBe('Show me the diff')
  })

  test('treats NONE and blank replies as no suggestion', () => {
    expect(sanitizeNextPromptSuggestion('NONE')).toBeNull()
    expect(sanitizeNextPromptSuggestion('none')).toBeNull()
    expect(sanitizeNextPromptSuggestion('   \n  ')).toBeNull()
    expect(sanitizeNextPromptSuggestion(null)).toBeNull()
  })

  test('caps very long output at a word boundary', () => {
    const raw = Array.from({ length: 60 }, (_, index) => `word${index}`).join(' ')
    const suggestion = sanitizeNextPromptSuggestion(raw)

    expect(suggestion).not.toBeNull()
    expect(suggestion!.length).toBeLessThanOrEqual(MAX_NEXT_PROMPT_CHARS)
    expect(suggestion!.endsWith(' ')).toBe(false)
  })
})

describe('generateNextPromptSuggestion', () => {
  test('returns the sanitized suggestion from the injected generator', async () => {
    const prompts: string[] = []
    const suggestion = await generateNextPromptSuggestion({
      messages: [
        message('user', 'Explain the bug'),
        message('assistant', 'It is off by one.'),
      ],
      apiKey: 'test-key',
      modelId: 'test/model',
      generate: async (request) => {
        prompts.push(request.prompt)
        return { text: 'Fix it' }
      },
    })

    expect(suggestion).toBe('Fix it')
    expect(prompts).toHaveLength(1)
  })

  test('returns null without calling the model when there is no assistant reply', async () => {
    let called = false
    const suggestion = await generateNextPromptSuggestion({
      messages: [message('user', 'Hello')],
      apiKey: 'test-key',
      modelId: 'test/model',
      generate: async () => {
        called = true
        return { text: 'Ignored' }
      },
    })

    expect(suggestion).toBeNull()
    expect(called).toBe(false)
  })

  test('returns null silently when the generator throws', async () => {
    const suggestion = await generateNextPromptSuggestion({
      messages: [
        message('user', 'Explain the bug'),
        message('assistant', 'It is off by one.'),
      ],
      apiKey: 'test-key',
      modelId: 'test/model',
      generate: async () => {
        throw new Error('network down')
      },
    })

    expect(suggestion).toBeNull()
  })

  test('does not suggest an offered step while background work is running', async () => {
    let called = false
    const suggestion = await generateNextPromptSuggestion({
      messages: [
        message('user', 'Run a team'),
        message('assistant', 'The team is working.\n\n**Next**\n\nOnce it is done, say **"check the results"**.'),
      ],
      apiKey: 'test-key',
      modelId: 'test/model',
      hasRunningBackgroundWork: true,
      generate: async () => {
        called = true
        return { text: 'Ignored' }
      },
    })

    expect(suggestion).toBeNull()
    expect(called).toBe(false)
  })
})
