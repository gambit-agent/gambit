import { describe, expect, it } from 'bun:test'

import { toCoreMessages } from '../lib/messages'
import { compactConversation, estimateContextTokens, type SummaryRequest } from './compaction'
import type { ConversationMessage } from './conversation-types'

let nextId = 0
function makeMessage(
  role: ConversationMessage['role'],
  content: string,
  options: Partial<ConversationMessage> = {},
): ConversationMessage {
  nextId += 1
  return { id: `msg-${nextId}`, role, content, timestamp: '2026-01-01T00:00:00.000Z', ...options }
}

function makeTool(toolName: string, toolArgs: unknown, toolResult: unknown): ConversationMessage {
  nextId += 1
  return makeMessage('tool', `ran ${toolName}`, {
    metadata: { toolCallId: `tc-${nextId}`, toolName, toolArgs, toolResult, toolStatus: 'completed' },
  })
}

/** One request followed by a long tool loop, the shape of most agent sessions. */
function makeAgentSession(steps: number, resultChars: number): ConversationMessage[] {
  const messages = [makeMessage('user', `Fix the parser. ${'context '.repeat(40)}CONSTRAINT: never touch schema.sql`)]
  for (let step = 0; step < steps; step += 1) {
    messages.push(makeMessage('assistant', `step ${step}`), makeTool('read', { path: `src/${step}.ts` }, 'y'.repeat(resultChars)))
  }
  return messages
}

const summaryOf = (messages: readonly ConversationMessage[]) =>
  messages.find((message) => message.metadata?.compactionSummary)?.content ?? ''

describe('estimateContextTokens', () => {
  it('counts text, tool traffic and images', () => {
    expect(estimateContextTokens([makeMessage('user', 'a'.repeat(400))])).toBe(100)
    expect(estimateContextTokens([makeTool('read', { path: 'foo.ts' }, 'x'.repeat(400))])).toBeGreaterThan(100)
    const image = { id: 'i', name: 'a.png', mediaType: 'image/png', data: 'A'.repeat(400_000) }
    const withImage = makeMessage('user', 'look', { metadata: { attachments: [image] as never } })
    expect(estimateContextTokens([withImage])).toBeGreaterThan(1_000)
    expect(estimateContextTokens([withImage])).toBeLessThan(5_000)
  })

  it('reuses the estimate for an unchanged object and recomputes for a replacement', () => {
    const message = makeTool('read', { path: 'a.ts' }, 'x'.repeat(4_000))
    const first = estimateContextTokens([message])
    expect(estimateContextTokens([message])).toBe(first)
    const grown = { ...message, metadata: { ...message.metadata, toolResult: 'x'.repeat(8_000) } }
    expect(estimateContextTokens([grown])).toBeGreaterThan(first)
  })
})

describe('compactConversation', () => {
  it('leaves a conversation under the limit alone, however many messages it has', async () => {
    const messages = Array.from({ length: 200 }, (_, index) => makeMessage(index % 2 ? 'assistant' : 'user', `short ${index}`))
    const result = await compactConversation(messages, { limitTokens: 80_000 })
    expect(result.compacted).toBe(false)
    expect(result.messages).toBe(messages)
  })

  it('always ends up well below the limit, whatever the size of the messages', async () => {
    for (const [steps, chars] of [[60, 40_000], [400, 1_000], [3, 400_000], [1, 900_000]] as const) {
      const messages = makeAgentSession(steps, chars)
      const result = await compactConversation(messages, { limitTokens: 80_000, summarize: async () => 'S'.repeat(500_000) })
      expect(result.compacted).toBe(true)
      expect(result.compactedTokens).toBeLessThan(80_000 * 0.75)
      expect(estimateContextTokens(result.messages)).toBe(result.compactedTokens)
    }
  })

  it('keeps the user\'s own words even without a model to summarize', async () => {
    const messages = makeAgentSession(40, 12_000)
    messages.push(makeMessage('user', 'Also run the linter'), makeMessage('assistant', 'ok'))
    const { messages: compacted } = await compactConversation(messages, { limitTokens: 80_000 })
    const text = JSON.stringify(compacted)
    expect(text).toContain('CONSTRAINT: never touch schema.sql')
    expect(text).toContain('Also run the linter')
    expect(summaryOf(compacted)).toContain('read x')
  })

  it('uses the model summary, and survives the model failing', async () => {
    const messages = makeAgentSession(40, 12_000)
    messages[21] = makeMessage('assistant', 'ROOT CAUSE is off-by-one in foo.ts:42')
    const requests: SummaryRequest[] = []
    const result = await compactConversation(messages, {
      limitTokens: 80_000,
      focus: 'the parser',
      summarize: async (request) => {
        requests.push(request)
        return 'Root cause: foo.ts:42'
      },
    })
    expect(summaryOf(result.messages)).toContain('Root cause: foo.ts:42')
    expect(requests[0]?.transcript).toContain('ROOT CAUSE is off-by-one in foo.ts:42')
    expect(requests[0]?.focus).toBe('the parser')

    const errors: unknown[] = []
    const fallback = await compactConversation(messages, {
      limitTokens: 80_000,
      summarize: async () => { throw new Error('offline') },
      onSummaryError: (error) => errors.push(error),
    })
    expect(fallback.compacted).toBe(true)
    expect(errors).toHaveLength(1)
  })

  it('restores what the agent needs, and carries it through a second compaction', async () => {
    const skill = '<skill_content name="deploy" scope="user">\nUse blue-green.\n</skill_content>'
    const messages = makeAgentSession(30, 12_000)
    messages.splice(3, 0,
      makeMessage('assistant', 'loading'), makeTool('activateSkill', { name: 'deploy' }, skill),
      makeMessage('assistant', 'editing'), makeTool('edit', { path: 'src/a.ts' }, 'ok'),
      makeTool('patchFile', { patch: '--- a/src/b.ts\n+++ b/src/b.ts\n@@' }, 'ok'))
    const options = { limitTokens: 80_000, summarize: async () => 'note', describeState: async () => 'Plan: step 2 of 3' }

    const first = await compactConversation(messages, options)
    const second = await compactConversation([
      ...first.messages,
      ...makeAgentSession(30, 12_000).slice(1),
      makeMessage('assistant', 'more'), makeTool('write', { path: 'src/c.ts' }, 'ok'),
      ...makeAgentSession(20, 12_000).slice(1),
    ], options)

    for (const { messages: compacted } of [first, second]) {
      const summary = summaryOf(compacted)
      expect(summary).toContain('Use blue-green.')
      expect(summary).toContain('- src/a.ts\n- src/b.ts')
      expect(summary).toContain('Plan: step 2 of 3')
      expect(JSON.stringify(compacted)).toContain('CONSTRAINT: never touch schema.sql')
      expect(compacted.filter((message) => message.metadata?.compactionSummary)).toHaveLength(1)
    }
    expect(summaryOf(second.messages)).toContain('- src/c.ts')
  })

  it('understands a summary written by an older version', async () => {
    const old = makeMessage(
      'user',
      '[Context compaction] The following is a summary of the earlier conversation:\n\nUser: asked about widgets\n\n--- End of summary. The recent messages follow verbatim. ---',
      { hidden: true, metadata: { compactionSummary: true } },
    )
    const { messages } = await compactConversation([old, ...makeAgentSession(40, 12_000)], { limitTokens: 80_000 })
    expect(messages.some((message) => message.id === old.id)).toBe(false)
    expect(summaryOf(messages)).toContain('asked about widgets')
  })

  it('never separates a tool result from its call', async () => {
    const messages = [makeMessage('user', 'do the big task')]
    for (let step = 0; step < 40; step += 1) {
      messages.push(makeMessage('assistant', `step ${step}`), makeTool('bash', {}, 'a'.repeat(3_000)), makeTool('bash', {}, 'b'.repeat(1_000 + step * 100)))
    }
    for (let limitTokens = 6_000; limitTokens < 30_000; limitTokens += 700) {
      const { messages: compacted } = await compactConversation(messages, { limitTokens })
      const afterSummary = compacted.findIndex((message) => message.metadata?.compactionSummary) + 1
      expect(compacted[afterSummary]?.content).toBe('do the big task')
      expect(compacted[afterSummary + 1]?.role).toBe('assistant')
      // Replay pairs every result with a call; none may be synthesized here.
      expect(toCoreMessages(compacted.map((message) => ({ ...message, timestamp: new Date(message.timestamp) }))).at(-1)?.role).toBe('tool')
    }
  })

  it('keeps hidden context such as the goal but drops memories from older versions', async () => {
    const goal = makeMessage('system', 'goal', { hidden: true })
    const memory = makeMessage('user', 'old memory', { hidden: true, metadata: { memoryContext: true } })
    const { messages } = await compactConversation([goal, memory, ...makeAgentSession(40, 12_000)], { limitTokens: 80_000 })
    expect(messages.map((message) => message.id)).toContain(goal.id)
    expect(messages.map((message) => message.id)).not.toContain(memory.id)
  })

  it('compacts early when asked to, and says so when there is nothing to do', async () => {
    const summarize = async () => 'note'
    const messages = makeAgentSession(12, 2_000)
    expect((await compactConversation(messages, { limitTokens: 80_000, summarize, force: true })).compacted).toBe(true)
    expect((await compactConversation([makeMessage('user', 'hi')], { limitTokens: 80_000, summarize, force: true })).compacted).toBe(false)
  })
})
