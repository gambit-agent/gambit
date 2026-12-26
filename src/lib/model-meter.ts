import type { LanguageModel } from 'ai'

import { isCodexModel } from './codex-auth'
import { reportWarning } from './diagnostics'
import { getModelPrices, type ModelPrices } from './model-info'
import { parseDirectProviderModelId } from './providers'
import { isRecord } from '../session/jsonl'
import { NO_TOKENS, type TokenUsage, type UsageMeter, type UsageRecord } from './usage-types'

/** Counts tokens and cost of every request a model makes. */

type CallOptions = { prompt?: unknown; abortSignal?: AbortSignal }
interface StreamResult {
  stream: ReadableStream<unknown>
}

/** Subscriptions and local models, where a request has no price of its own. */
function isIncluded(modelId: string): boolean {
  const provider = parseDirectProviderModelId(modelId)?.providerId
  return isCodexModel(modelId) || provider === 'chatgpt' || provider === 'zai' || provider === 'lmstudio'
}

const toCount = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

export function readTokens(usage: unknown): TokenUsage {
  if (!isRecord(usage)) return NO_TOKENS
  const { inputTokens: input, outputTokens: output } = usage
  if (!isRecord(input)) return { ...NO_TOKENS, input: toCount(input), output: toCount(output) }
  return {
    input: toCount(input.total),
    cacheRead: toCount(input.cacheRead),
    cacheWrite: toCount(input.cacheWrite),
    output: isRecord(output) ? toCount(output.total) : toCount(output),
  }
}

/** What OpenRouter charged, or null when a provider does not say. */
function readBilledCost(usage: unknown, providerMetadata: unknown): number | null {
  const openrouter = isRecord(providerMetadata) && isRecord(providerMetadata.openrouter) ? providerMetadata.openrouter.usage : null
  const cost = isRecord(openrouter) ? openrouter.cost : null
  if (typeof cost !== 'number') return null
  // With the user's own provider key, OpenRouter charges a fee and the provider the rest.
  const raw = isRecord(usage) && isRecord(usage.raw) ? usage.raw : {}
  const upstream = raw.is_byok === true && isRecord(raw.cost_details) ? toCount(raw.cost_details.upstream_inference_cost) : 0
  return cost + upstream
}

export function estimateCost(tokens: TokenUsage, prices: ModelPrices): number {
  const tier = prices.tiers.findLast(({ minInputTokens }) => tokens.input >= minInputTokens) ?? prices
  const fresh = Math.max(0, tokens.input - tokens.cacheRead - tokens.cacheWrite)
  return fresh * tier.input
    + tokens.cacheRead * (tier.cacheRead ?? tier.input)
    + tokens.cacheWrite * (tier.cacheWrite ?? tier.input)
    + tokens.output * tier.output
}

async function priceTokens(modelId: string, tokens: TokenUsage, billed: number | null): Promise<UsageRecord> {
  if (billed !== null) return { modelId, ...tokens, costUsd: billed, basis: 'billed' }
  if (isIncluded(modelId)) return { modelId, ...tokens, costUsd: 0, basis: 'included' }
  const prices = await getModelPrices(modelId)
  return prices
    ? { modelId, ...tokens, costUsd: estimateCost(tokens, prices), basis: 'estimated' }
    : { modelId, ...tokens, costUsd: 0, basis: 'unknown' }
}

/** Characters of text in a prompt, leaving out attached files. */
function countText(value: unknown): number {
  if (typeof value === 'string') return value.length
  if (Array.isArray(value)) return value.reduce((sum: number, entry) => sum + countText(entry), 0)
  if (!isRecord(value) || value.type === 'file' || value.type === 'image-data' || value instanceof Uint8Array) return 0
  return Object.values(value).reduce((sum: number, entry) => sum + countText(entry), 0)
}

const CHARS_PER_TOKEN = 4

/** Share of the input that came from the cache last time, by model. */
const cachedShares = new WeakMap<UsageMeter, Map<string, number>>()

export function meterModel(model: LanguageModel, modelId: string, meter: UsageMeter): LanguageModel {
  const shares = cachedShares.get(meter) ?? new Map<string, number>()
  cachedShares.set(meter, shares)
  const save = (tokens: TokenUsage, billed: number | null) => {
    void priceTokens(modelId, tokens, billed).then((record) => meter.record(record)).catch((error: unknown) => {
      reportWarning('Could not record the cost of a request:', error)
    })
  }
  const finish = (usage: unknown, providerMetadata: unknown) => {
    const tokens = readTokens(usage)
    if (tokens.input > 0) shares.set(modelId, tokens.cacheRead / tokens.input)
    save(tokens, readBilledCost(usage, providerMetadata))
  }
  /** An interrupted request is charged for as well, but nobody says how much. */
  const estimateUnfinished = (prompt: unknown, outputChars: number) => {
    const input = Math.ceil(countText(prompt) / CHARS_PER_TOKEN)
    save({ input, cacheRead: Math.floor(input * (shares.get(modelId) ?? 0)), cacheWrite: 0, output: Math.ceil(outputChars / CHARS_PER_TOKEN) }, null)
  }

  return new Proxy(model as object, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if (typeof value !== 'function') return value
      if (property === 'doGenerate') {
        return async (options: CallOptions) => {
          await meter.beforeRequest(options.abortSignal)
          const result = await value.call(target, options) as { usage?: unknown; providerMetadata?: unknown }
          finish(result.usage, result.providerMetadata)
          return result
        }
      }
      if (property === 'doStream') {
        return async (options: CallOptions) => {
          await meter.beforeRequest(options.abortSignal)
          const result = await value.call(target, options) as StreamResult
          return { ...result, stream: watchStream(result.stream, finish, (chars) => estimateUnfinished(options.prompt, chars)) }
        }
      }
      return value
    },
  }) as LanguageModel
}

function watchStream(
  stream: ReadableStream<unknown>,
  onFinish: (usage: unknown, providerMetadata: unknown) => void,
  onUnfinished: (outputChars: number) => void,
): ReadableStream<unknown> {
  const reader = stream.getReader()
  let isCounted = false
  let outputChars = 0
  const end = () => {
    if (!isCounted) onUnfinished(outputChars)
    isCounted = true
  }
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read()
        if (done) {
          end()
          controller.close()
          return
        }
        if (isRecord(value)) {
          if (value.type === 'finish') {
            isCounted = true
            onFinish(value.usage, value.providerMetadata)
          } else if (typeof value.delta === 'string') outputChars += value.delta.length
        }
        controller.enqueue(value)
      } catch (error) {
        end()
        controller.error(error)
      }
    },
    async cancel(reason) {
      end()
      await reader.cancel(reason)
    },
  })
}
