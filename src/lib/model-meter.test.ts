import { afterEach, beforeEach, expect, test } from 'bun:test'
import type { LanguageModel } from 'ai'

import { estimateCost, meterModel, readTokens } from './model-meter'
import { getModelPrices, resetModelCatalogForTesting } from './model-info'
import type { UsageMeter, UsageRecord } from './usage-types'

const originalFetch = globalThis.fetch
let records: UsageRecord[] = []
let asked = 0
const meter: UsageMeter = {
  beforeRequest: async () => { asked += 1 },
  record: (record) => { records.push(record) },
}
const MILLION = 1_000_000

beforeEach(() => {
  resetModelCatalogForTesting()
  records = []
  asked = 0
  globalThis.fetch = (async () => Response.json({ data: [
    { id: 'anthropic/claude-opus-4.5', context_length: 200_000, pricing: { prompt: '0.000005', completion: '0.000025', input_cache_read: '0.0000005', input_cache_write: '0.00000625' } },
    { id: 'openai/gpt-tiered', context_length: 1_000_000, pricing: { prompt: '0.000001', completion: '0.000002', overrides: [{ min_prompt_tokens: 1_000, prompt: '0.000003', completion: '0.000004' }] } },
  ] })) as unknown as typeof fetch
})
afterEach(() => {
  resetModelCatalogForTesting()
  globalThis.fetch = originalFetch
})

const usage = (total: number, cacheRead: number, output: number, raw?: object) => ({
  inputTokens: { total, cacheRead, cacheWrite: 0, noCache: total - cacheRead }, outputTokens: { total: output, reasoning: 0, text: output }, raw,
})
const fake = (parts: object[], error?: Error): LanguageModel => ({
  doStream: async () => ({
    stream: new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(part)
        if (error) controller.error(error)
        else controller.close()
      },
    }),
  }),
  doGenerate: async () => ({ usage: usage(10, 0, 5), providerMetadata: { openrouter: { usage: { cost: 0.5 } } } }),
}) as unknown as LanguageModel
type Streaming = { doStream: (options: object) => Promise<{ stream: ReadableStream<unknown> }>; doGenerate: (options: object) => Promise<unknown> }
const wrap = (model: LanguageModel, modelId: string) => meterModel(model, modelId, meter) as unknown as Streaming
const settle = () => Bun.sleep(5)
const read = async (model: LanguageModel, modelId: string, prompt: unknown = []) => {
  const { stream } = await wrap(model, modelId).doStream({ prompt })
  await Array.fromAsync(stream).catch(() => undefined)
  await settle()
}

test('takes what OpenRouter charged', async () => {
  const cost = { openrouter: { usage: { cost: 0.0123 } } }
  await read(fake([{ type: 'text-delta', delta: 'hi' }, { type: 'finish', usage: usage(1_000, 900, 20), providerMetadata: cost }]), 'x/y')
  expect(records).toEqual([{ modelId: 'x/y', input: 1_000, cacheRead: 900, cacheWrite: 0, output: 20, costUsd: 0.0123, basis: 'billed' }])
  // With an own provider key, that is only the fee.
  const raw = { is_byok: true, cost_details: { upstream_inference_cost: 0.2 } }
  await read(fake([{ type: 'finish', usage: usage(1, 0, 1, raw), providerMetadata: cost }]), 'x/y')
  expect(records[1]?.costUsd).toBeCloseTo(0.2123)
  await wrap(fake([]), 'x/y').doGenerate({})
  await settle()
  expect(records[2]).toMatchObject({ costUsd: 0.5, basis: 'billed' })
  expect(asked).toBe(3)
})

test('works out the cost of direct providers, and counts subscriptions as included', async () => {
  const finish = fake([{ type: 'finish', usage: usage(MILLION, 800_000, 100_000) }])
  // The catalog writes the version with a dot and without a date.
  await read(finish, 'anthropic:claude-opus-4-5-20251101')
  expect(records[0]).toMatchObject({ basis: 'estimated' })
  expect(records[0]?.costUsd).toBeCloseTo(0.2 * 5 + 0.8 * 0.5 + 0.1 * 25)
  for (const modelId of ['chatgpt:gpt-5.5', 'codex/gpt-5.5', 'zai:glm-5.3', 'lmstudio:any']) await read(finish, modelId)
  expect(records.slice(1).map(({ costUsd, basis }) => [costUsd, basis])).toEqual(Array.from({ length: 4 }, () => [0, 'included']))
  await read(finish, 'openai:not-in-the-catalog')
  expect(records[5]).toMatchObject({ costUsd: 0, basis: 'unknown' })
})

test('an interrupted request is estimated, with as much from the cache as the one before', async () => {
  await read(fake([{ type: 'finish', usage: usage(1_000, 900, 0) }]), 'anthropic:claude-opus-4-5')
  const prompt = [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(40_000) }, { type: 'file', data: 'y'.repeat(900_000) }] }]
  const { stream } = await wrap(fake([{ type: 'text-delta', delta: 'z'.repeat(400) }, { type: 'text-delta', delta: '' }]), 'anthropic:claude-opus-4-5').doStream({ prompt })
  const reader = stream.getReader()
  await reader.read()
  await reader.cancel()
  await settle()
  expect(records).toHaveLength(2)
  expect(records[1]).toMatchObject({ basis: 'estimated', output: 100 })
  expect(records[1]!.input).toBeWithin(10_000, 10_020)
  // Reported once, also when it breaks off with an error.
  await read(fake([{ type: 'text-delta', delta: 'abcd' }], new Error('gone')), 'anthropic:claude-opus-4-5')
  expect(records).toHaveLength(2 + 1)
})

test('long inputs have their own price, and odd usage is no tokens', async () => {
  const prices = (await getModelPrices('openai:gpt-tiered'))!
  const tokens = (input: number) => ({ input, cacheRead: 0, cacheWrite: 0, output: 1_000 })
  expect(estimateCost(tokens(999), prices)).toBeCloseTo(0.000999 + 0.002)
  expect(estimateCost(tokens(1_000), prices)).toBeCloseTo(0.003 + 0.004)
  expect(readTokens(undefined)).toEqual({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0 })
  expect(readTokens({ inputTokens: 5, outputTokens: Number.NaN })).toMatchObject({ input: 5, output: 0 })
})
