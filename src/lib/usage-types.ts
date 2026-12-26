/** Who a model request or search was made for. */
export type UsageSource = 'conversation' | 'agent' | 'search' | 'summary' | 'suggestion'

export interface TokenUsage {
  /** All input, cached or not. */
  input: number
  cacheRead: number
  cacheWrite: number
  /** All output, reasoning included. */
  output: number
}

/**
 * How a cost is known: charged by OpenRouter, worked out from list prices,
 * covered by a subscription or free because it ran locally, or not at all.
 */
export type CostBasis = 'billed' | 'estimated' | 'included' | 'unknown'

export interface UsageRecord extends TokenUsage {
  modelId: string
  /** US dollars. Zero for `included` and `unknown`. */
  costUsd: number
  basis: CostBasis
}

/** Watches the requests made for one purpose. */
export interface UsageMeter {
  /** Waits while the spending limit is reached, and throws when the user wants to stop. */
  beforeRequest(signal?: AbortSignal): Promise<void>
  record(record: UsageRecord): void
}

export const NO_TOKENS: TokenUsage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }

export function formatUsd(amount: number, isEstimated = false): string {
  const digits = amount > 0 && amount < 0.01 ? 4 : 2
  return `${isEstimated && amount > 0 ? '~' : ''}$${amount.toFixed(digits)}`
}

/** Read an amount as people write it: `5`, `$2.50`, `2,50`. Null when it is not one. */
export function parseAmount(text: string): number | null {
  const [, digits] = /^\$?\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*(?:\$|usd|dollars?)?$/i.exec(text.trim()) ?? []
  const amount = Number(digits?.replace(',', '.'))
  return digits && Number.isFinite(amount) && amount > 0 ? amount : null
}
