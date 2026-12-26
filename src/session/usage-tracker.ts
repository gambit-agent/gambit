import path from 'node:path'

import { reportWarning } from '../lib/diagnostics'
import { createObservableStore } from '../lib/observable-store'
import { createSerialQueue } from '../lib/serial-queue'
import { formatUsd, NO_TOKENS, type TokenUsage, type UsageMeter, type UsageRecord, type UsageSource } from '../lib/usage-types'
import { getConversationDirectory } from './conversation-paths'
import { appendJsonlEntry, isRecord, readJsonlEntries } from './jsonl'
import { writeSpendingLimit } from './user-config'
import { getUserGambitDirectory } from './user-data-paths'

/** What conversations cost, and the limit on it. */

export interface UsageEntry extends UsageRecord {
  at: string
  source: UsageSource
  /** Task of the agent it was made for. */
  taskId?: string
}

export interface UsageTotals extends TokenUsage {
  requests: number
  costUsd: number
  /** Part of the cost is worked out from list prices. */
  isEstimated: boolean
  /** Requests without a known price. */
  unknown: number
}

interface ConversationUsage {
  entries: UsageEntry[]
  /** Undefined until the user sets one for this conversation; null for none. */
  limit?: number | null
  /** The user chose to stop at the limit. */
  isStopped: boolean
}

export interface LimitReached {
  spent: number
  limit: number
}

/** What to do at the limit: a new one, none, or stop. */
export type LimitAnswer = { limit: number | null } | 'stop'

export class SpendingLimitError extends Error {
  constructor({ spent, limit }: LimitReached) {
    super(`Stopped at the spending limit: ${formatUsd(spent)} of ${formatUsd(limit)} spent. /cost limit <amount> raises it, /cost limit off removes it.`)
    this.name = 'SpendingLimitError'
  }
}

export interface UsageScope {
  conversationId: string
  source: UsageSource
  taskId?: string
}

export function sumUsage(entries: readonly UsageEntry[]): UsageTotals {
  const totals: UsageTotals = { ...NO_TOKENS, requests: 0, costUsd: 0, isEstimated: false, unknown: 0 }
  for (const entry of entries) {
    totals.requests += 1
    for (const key of ['input', 'cacheRead', 'cacheWrite', 'output', 'costUsd'] as const) totals[key] += entry[key]
    if (entry.basis === 'estimated') totals.isEstimated = true
    if (entry.basis === 'unknown') totals.unknown += 1
  }
  // Adding up fractions leaves tiny errors.
  totals.costUsd = Math.round(totals.costUsd * 1e9) / 1e9
  return totals
}

function parseEntry(value: unknown): UsageEntry | null {
  if (!isRecord(value) || typeof value.modelId !== 'string' || typeof value.at !== 'string') return null
  const amount = (key: string) => (typeof value[key] === 'number' && Number.isFinite(value[key]) ? value[key] : 0)
  return {
    ...(value as unknown as UsageEntry),
    input: amount('input'), cacheRead: amount('cacheRead'), cacheWrite: amount('cacheWrite'), output: amount('output'), costUsd: amount('costUsd'),
  }
}

const NO_ENTRIES: readonly UsageEntry[] = []

function getDayPath(day: string): string {
  return path.join(getUserGambitDirectory(), 'usage', `${day}.jsonl`)
}

/** The user's day, not the one in Greenwich. */
function toDay(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

export class UsageTracker {
  private readonly conversations = new Map<string, ConversationUsage>()
  private readonly loading = new Map<string, Promise<ConversationUsage>>()
  private readonly version = createObservableStore(0)
  private readonly writes = createSerialQueue()
  private readonly questions = new Map<string, { answer: Promise<LimitAnswer>; waiting: number; controller: AbortController }>()
  /** Asks the user what to do at the limit. Without it, work stops there. */
  onLimit?: (reached: LimitReached, signal: AbortSignal) => Promise<LimitAnswer>

  constructor(
    private readonly root: string,
    /** Limit for every conversation that has none of its own. */
    private defaultLimit: number | null = null,
  ) {}

  subscribe = (listener: () => void): (() => void) => this.version.subscribe(listener)
  getVersion = (): number => this.version.getSnapshot()

  getEntries(conversationId: string): readonly UsageEntry[] {
    return this.conversations.get(conversationId)?.entries ?? NO_ENTRIES
  }

  getLimit(conversationId: string): number | null {
    const own = this.conversations.get(conversationId)?.limit
    return own === undefined ? this.defaultLimit : own
  }

  /** Read what a conversation has cost so far. */
  load(conversationId: string): Promise<ConversationUsage> {
    const known = this.loading.get(conversationId)
    if (known) return known
    const state: ConversationUsage = { entries: [], isStopped: false }
    this.conversations.set(conversationId, state)
    const loaded = readJsonlEntries(this.getPath(conversationId), (value) => (isRecord(value) ? value : null)).then((lines) => {
      const entries = lines.flatMap((line) => parseEntry(line) ?? [])
      const limits = lines.filter((line) => line.kind === 'limit')
      state.entries.unshift(...entries)
      const { value } = limits.at(-1) ?? {}
      if (limits.length > 0) state.limit ??= typeof value === 'number' ? value : null
      if (lines.length > 0) this.changed()
      return state
    }, (error: unknown) => {
      reportWarning('Could not read what this conversation has cost:', error)
      return state
    })
    this.loading.set(conversationId, loaded)
    return loaded
  }

  private getPath(conversationId: string): string {
    return path.join(getConversationDirectory(conversationId, this.root), 'usage.jsonl')
  }

  private changed(): void {
    this.version.setState((count) => count + 1)
  }

  private write(filePath: string, line: object): void {
    void this.writes.run(() => appendJsonlEntry(filePath, line)).catch((error: unknown) => {
      reportWarning('Could not save what a request cost:', error)
    })
  }

  /** Resolves once everything recorded so far is saved. */
  async flush(): Promise<void> {
    await this.writes.run(async () => undefined)
  }

  createMeter(scope: UsageScope): UsageMeter {
    return {
      beforeRequest: (signal) => this.beforeRequest(scope, signal),
      record: (record) => this.record(scope, record),
    }
  }

  private record({ conversationId, source, taskId }: UsageScope, record: UsageRecord): void {
    const now = new Date()
    const entry: UsageEntry = { at: now.toISOString(), source, ...(taskId ? { taskId } : {}), ...record }
    void this.load(conversationId)
    this.conversations.get(conversationId)!.entries.push(entry)
    this.write(this.getPath(conversationId), entry)
    this.write(getDayPath(toDay(now)), { ...entry, conversationId })
    this.changed()
  }

  /** Cost of the last days, today included, over all conversations. */
  async sumDays(days: number): Promise<UsageTotals> {
    await this.flush()
    const now = Date.now()
    const entries = await Promise.all(Array.from({ length: days }, (_, back) =>
      readJsonlEntries(getDayPath(toDay(new Date(now - back * 86_400_000))), parseEntry)))
    return sumUsage(entries.flat())
  }

  async setLimit(conversationId: string, limit: number | null): Promise<void> {
    const state = await this.load(conversationId)
    state.limit = limit
    state.isStopped = false
    this.write(this.getPath(conversationId), { kind: 'limit', value: limit })
    this.changed()
  }

  /** A limit for this process only. */
  limitRun(conversationId: string, limit: number): void {
    void this.load(conversationId)
    this.conversations.get(conversationId)!.limit = limit
    this.changed()
  }

  async setDefaultLimit(limit: number | null): Promise<void> {
    this.defaultLimit = limit
    await writeSpendingLimit(limit)
    this.changed()
  }

  /** The user sent something, so ask again instead of stopping right away. */
  resume(conversationId: string): void {
    const state = this.conversations.get(conversationId)
    if (state) state.isStopped = false
  }

  private getReached(conversationId: string): LimitReached | null {
    const limit = this.getLimit(conversationId)
    if (limit === null) return null
    const spent = sumUsage(this.getEntries(conversationId)).costUsd
    return spent >= limit ? { spent, limit } : null
  }

  private async beforeRequest({ conversationId, source }: UsageScope, signal?: AbortSignal): Promise<void> {
    const state = await this.load(conversationId)
    for (;;) {
      signal?.throwIfAborted()
      const reached = this.getReached(conversationId)
      if (!reached) return
      // A suggestion is not worth a question.
      if (state.isStopped || !this.onLimit || source === 'suggestion') throw new SpendingLimitError(reached)
      const answer = await this.askOnce(conversationId, reached, signal)
      if (answer === 'stop') {
        state.isStopped = true
        throw new SpendingLimitError(reached)
      }
      if (this.getReached(conversationId)) await this.setLimit(conversationId, answer.limit)
    }
  }

  /** Everything that waits at the limit shares one question. It goes away when nobody waits any more. */
  private async askOnce(conversationId: string, reached: LimitReached, signal?: AbortSignal): Promise<LimitAnswer> {
    let question = this.questions.get(conversationId)
    if (!question) {
      const controller = new AbortController()
      const answer = this.onLimit!(reached, controller.signal).catch((): LimitAnswer => 'stop').finally(() => this.questions.delete(conversationId))
      question = { answer, waiting: 0, controller }
      this.questions.set(conversationId, question)
    }
    question.waiting += 1
    let stopListening = () => {}
    const aborted = new Promise<never>((_resolve, reject) => {
      const onAbort = () => reject(signal?.reason)
      signal?.addEventListener('abort', onAbort, { once: true })
      stopListening = () => signal?.removeEventListener('abort', onAbort)
    })
    try {
      return await Promise.race([question.answer, aborted])
    } finally {
      stopListening()
      question.waiting -= 1
      if (question.waiting === 0) question.controller.abort()
    }
  }
}
