import { afterEach, expect, test } from 'bun:test'
import type { ModelMessage } from '@ai-sdk/provider-utils'
import { type LanguageModel, tool } from 'ai'
import { z } from 'zod'

import { ModelStreamRunner } from '../lib/streaming/model-stream-runner'
import { createStepCompactor, estimatePromptOverhead } from './step-compaction'

const originalWarnings = (globalThis as { AI_SDK_LOG_WARNINGS?: unknown }).AI_SDK_LOG_WARNINGS
afterEach(() => {
  ;(globalThis as { AI_SDK_LOG_WARNINGS?: unknown }).AI_SDK_LOG_WARNINGS = originalWarnings
})

/** A model that calls `read` until it has made `calls` calls, recording each prompt. */
function createToolLoopModel(calls: number, prompts: ModelMessage[][]): LanguageModel {
  return {
    specificationVersion: 'v2',
    provider: 'test',
    modelId: 'test-model',
    supportedUrls: {},
    async doStream(options: { prompt: ModelMessage[] }) {
      prompts.push(options.prompt)
      const step = prompts.length
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] })
            if (step <= calls) {
              controller.enqueue({ type: 'tool-call', toolCallId: `tc-${step}`, toolName: 'read', input: `{"path":"${step}.ts"}` })
              controller.enqueue({ type: 'finish', finishReason: 'tool-calls', usage: {} })
            } else {
              controller.enqueue({ type: 'text-start', id: 't' })
              controller.enqueue({ type: 'text-delta', id: 't', delta: 'done' })
              controller.enqueue({ type: 'text-end', id: 't' })
              controller.enqueue({ type: 'finish', finishReason: 'stop', usage: {} })
            }
            controller.close()
          },
        }),
      }
    },
  } as unknown as LanguageModel
}

async function runLoop(calls: number, resultChars: number, maxTokens: number) {
  ;(globalThis as { AI_SDK_LOG_WARNINGS?: unknown }).AI_SDK_LOG_WARNINGS = false
  const prompts: ModelMessage[][] = []
  let summaries = 0
  const result = await new ModelStreamRunner().run({
    streamId: 'loop',
    model: createToolLoopModel(calls, prompts),
    messages: [{ role: 'user', content: 'Audit every file. CONSTRAINT: read only' }],
    tools: {
      read: tool({
        description: 'read',
        inputSchema: z.object({ path: z.string() }),
        execute: async () => 'z'.repeat(resultChars),
      }),
    },
    maxSteps: calls + 2,
    compact: createStepCompactor({
      getMaxTokens: async () => maxTokens,
      overheadTokens: 100,
      summarize: async () => {
        summaries += 1
        return `summary ${summaries}`
      },
    }),
  })
  return { prompts, summaries, result }
}

test('a long tool loop stays within the context and keeps its task', async () => {
  const maxTokens = 10_000
  const { prompts, summaries, result } = await runLoop(40, 4_000, maxTokens)

  expect(result.text).toBe('done')
  expect(prompts).toHaveLength(41)
  expect(summaries).toBeGreaterThan(1)
  // Uncompacted, the last request would hold about 40k tokens.
  for (const prompt of prompts) expect(JSON.stringify(prompt).length / 4).toBeLessThan(maxTokens * 1.2)
  const last = prompts.at(-1)!
  expect(JSON.stringify(last)).toContain('CONSTRAINT: read only')
  expect(JSON.stringify(last)).toContain(`summary ${summaries}`)

  // Every tool result still follows the call it answers.
  for (const prompt of prompts) {
    const called = new Set<string>()
    for (const message of prompt) {
      if (typeof message.content === 'string') continue
      for (const part of message.content) {
        if (part.type === 'tool-call') called.add(part.toolCallId)
        if (part.type === 'tool-result') expect(called.has(part.toolCallId)).toBe(true)
      }
    }
  }
})

test('a short loop is not compacted', async () => {
  expect((await runLoop(3, 100, 10_000)).summaries).toBe(0)
})

test('gives up instead of compacting on every step when the context refills at once', async () => {
  let attempts = 0
  const compactor = createStepCompactor({
    getMaxTokens: async () => 1_000,
    overheadTokens: 990,
    summarize: async () => {
      attempts += 1
      return 'note'
    },
  })
  const messages = Array.from({ length: 6 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: 'x'.repeat(2_000) }) as const)
  for (let stepNumber = 0; stepNumber < 12; stepNumber += 1) await compactor(messages, { stepNumber })
  expect(attempts).toBeLessThan(5)
})

test('trusts the provider\'s own count over the estimate', async () => {
  let called = false
  const compactor = createStepCompactor({
    getMaxTokens: async () => 10_000,
    overheadTokens: 0,
    summarize: async () => {
      called = true
      return 'note'
    },
  })
  const messages = Array.from({ length: 10 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: 'x'.repeat(2_000) }) as const)
  expect(await compactor(messages, { stepNumber: 1, reportedTokens: 5_000 })).toBe(messages)
  expect((await compactor(messages, { stepNumber: 2, reportedTokens: 11_000 })).length).toBeLessThan(messages.length)
  expect(called).toBe(true)
})

test('prompt overhead includes tool descriptions and schemas', async () => {
  const tools = { read: tool({ description: 'd'.repeat(400), inputSchema: z.object({ path: z.string() }) }) }
  const overhead = await estimatePromptOverhead('s'.repeat(400), tools)
  expect(overhead).toBeGreaterThan(200)
  expect(await estimatePromptOverhead('s'.repeat(400), tools)).toBe(overhead)
})
