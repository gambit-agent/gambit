import { expect, test } from 'bun:test'

import { formatSavedMemories, MEMORY_PROMPT_CHAR_BUDGET } from './memory-prompt'
import type { MemoryRecord } from './memory-types'

function record(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    name: 'Commit language',
    description: 'Write commits in Spanish',
    type: 'feedback',
    updated: '2026-01-01',
    filePath: '/data/memory/commit-language.md',
    content: 'Write commits in Spanish',
    ...overrides,
  }
}

test('adds nothing when no memory is saved', () => {
  expect(formatSavedMemories([])).toBe('')
})

test('lists every memory, with standing instructions in full and the rest on demand', () => {
  const text = formatSavedMemories([
    record({ name: 'Deploys', type: 'project', description: 'Deploys go to Fly', content: 'Deploys go to Fly.\nRegion: mad' }),
    record(),
    record({ name: 'Style', description: 'How to answer', content: 'Be terse.\nNo recaps.' }),
  ])

  expect(text).toContain('- **Commit language** (feedback, commit-language.md): Write commits in Spanish\n')
  expect(text).toContain('How to answer\n  Be terse.\n  No recaps.')
  expect(text).toContain('Deploys go to Fly (more in file)')
  expect(text).not.toContain('Region: mad')
  expect(text.indexOf('Commit language')).toBeLessThan(text.indexOf('Deploys'))
})

test('a large store stays within budget and says what was left out', () => {
  const huge = record({ name: 'Huge', description: 'Too long to inline', content: 'x'.repeat(MEMORY_PROMPT_CHAR_BUDGET) })
  expect(formatSavedMemories([huge])).toContain('Too long to inline (more in file)')

  const many = Array.from({ length: 400 }, (_, index) => record({ name: `Memory ${index}`, description: 'd'.repeat(100) }))
  const text = formatSavedMemories(many)
  expect(text.length).toBeLessThan(MEMORY_PROMPT_CHAR_BUDGET + 1_000)
  expect(text).toMatch(/\(\d+ more not listed/)
})
