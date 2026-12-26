import {
  dequeuePermissionRequest,
  enqueuePermissionRequest,
  listPermissionRequests,
  resolvePermissionRequest,
} from './permission-store'
import type { PermissionDecision, PermissionRequestRecord } from './permission-types'
import {
  cyclePermissionMode,
  evaluatePermissionMode,
  type PermissionEvaluationInput,
  type PermissionMode,
} from './permission-rules'
import { createReadFilter, evaluateRules, type PermissionRuleStore, type RuleDecision, suggestRule } from './user-rules'
import { describeError } from '../lib/diagnostics'
import { generateId } from '../lib/id'
import { createObservableStore } from '../lib/observable-store'

export interface PermissionEngineSnapshot {
  mode: PermissionMode
  prePlanMode: PermissionMode | null
  requests: PermissionRequestRecord[]
  activeRequest: PermissionRequestRecord | null
}

export type PermissionRequestHandler = (
  input: PermissionEvaluationInput,
) => Promise<Exclude<PermissionDecision, 'ask'> | 'always'>

export class PermissionEngine {
  /**
   * The request store is shared by every Gambit process and keeps records from
   * past runs. Only requests raised here may be shown or answered here.
   */
  private readonly ownerId = generateId()
  private mode: PermissionMode = 'Normal'
  private prePlanMode: PermissionMode | null = null
  private requests: PermissionRequestRecord[] = []
  private activeRequest: PermissionRequestRecord | null = null
  private readonly store = createObservableStore<PermissionEngineSnapshot>({
    mode: this.mode,
    prePlanMode: this.prePlanMode,
    requests: this.requests,
    activeRequest: this.activeRequest,
  })
  private readonly pendingResolvers = new Map<string, (decision: Exclude<PermissionDecision, 'ask'>) => void>()

  constructor(
    private readonly requestHandler?: PermissionRequestHandler,
    readonly rules?: PermissionRuleStore,
  ) {}

  async initialize(): Promise<void> {
    if (this.requestHandler) {
      return
    }
    await this.refresh()
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener)
  }

  getSnapshot(): PermissionEngineSnapshot {
    return this.store.getSnapshot()
  }

  setMode(mode: PermissionMode): void {
    this.mode = mode
    this.refreshSnapshot()
  }

  cycleMode(): PermissionMode {
    this.mode = cyclePermissionMode(this.mode)
    this.refreshSnapshot()
    return this.mode
  }

  setPrePlanMode(mode: PermissionMode | null): void {
    this.prePlanMode = mode
    this.refreshSnapshot()
  }

  getPrePlanMode(): PermissionMode {
    return this.prePlanMode ?? 'Normal'
  }

  async refresh(): Promise<void> {
    const requests = (await listPermissionRequests()).filter((request) => request.ownerId === this.ownerId)
    requests.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
    this.requests = requests
    this.activeRequest = requests.find((request) => request.state === 'dequeued') ?? null
    this.refreshSnapshot()
  }

  /** What the user's and the project's rules say about a call. Null when they say nothing. */
  async checkRules(toolId: string, input: unknown): Promise<RuleDecision | null> {
    if (!this.rules) return null
    try {
      return evaluateRules(await this.rules.load(), toolId, input)
    } catch (error) {
      // Whatever the rules forbid must not happen because they cannot be read.
      return { action: 'ask', rule: describeError(error) }
    }
  }

  /** For searches: which files a rule keeps from being read. Null when there is none. */
  async getReadFilter(): Promise<((target: string) => boolean) | null> {
    return this.rules ? createReadFilter(await this.rules.load()) : null
  }

  async request(call: PermissionEvaluationInput, ruling: RuleDecision | null = null): Promise<PermissionDecision> {
    const evaluated = evaluatePermissionMode(this.mode, call)
    // Rules never widen what Plan mode allows.
    if (evaluated === 'deny') return 'deny'
    if (ruling?.action !== 'ask') {
      if (evaluated === 'allow' || ruling?.action === 'allow') return 'allow'
    }

    // "Always allow" would not stop a rule that asks from asking.
    const suggestedRule = this.rules && !ruling ? suggestRule(call.toolId, call.metadata?.input) : null
    const input = {
      ...call,
      metadata: {
        ...call.metadata,
        ...(suggestedRule ? { suggestedRule } : {}),
        ...(ruling ? { askedBecause: ruling.rule } : {}),
      },
    }

    if (this.requestHandler) {
      const answer = await this.requestHandler(input)
      if (answer !== 'always') return answer
      if (suggestedRule) await this.rules?.add('allow', suggestedRule)
      return 'allow'
    }

    const record = await enqueuePermissionRequest({
      subject: input.subject,
      decision: 'ask',
      ownerId: this.ownerId,
      metadata: {
        toolId: input.toolId,
        ...input.metadata,
      },
    })

    await dequeuePermissionRequest(this.ownerId)
    await this.refresh()

    // Key by this caller's own request id so decisions map 1:1 to waiters,
    // even if a concurrent caller's request was dequeued instead.
    return new Promise<Exclude<PermissionDecision, 'ask'>>((resolve) => {
      this.pendingResolvers.set(record.id, resolve)
    })
  }

  /** Allow a request and everything like it in this project from now on. */
  async resolveAlways(id: string): Promise<void> {
    const rule = this.requests.find((request) => request.id === id)?.metadata?.suggestedRule
    if (typeof rule !== 'string' || !this.rules) return
    await this.rules.add('allow', rule)
    await this.resolve(id, 'allow')
    // Others may be waiting for the same answer.
    for (const request of [...this.requests]) {
      if (request.state === 'resolved' || !this.pendingResolvers.has(request.id) || request.metadata?.askedBecause) continue
      const ruling = await this.checkRules(String(request.metadata?.toolId), request.metadata?.input)
      if (ruling?.action === 'allow') await this.resolve(request.id, 'allow')
    }
  }

  async resolve(
    id: string,
    decision: Exclude<PermissionDecision, 'ask'>,
  ): Promise<PermissionRequestRecord | null> {
    const resolved = await resolvePermissionRequest(id, { decision })
    const resolver = this.pendingResolvers.get(id)
    if (resolver) {
      this.pendingResolvers.delete(id)
      resolver(decision)
    }

    await dequeuePermissionRequest(this.ownerId)

    await this.refresh()
    return resolved
  }

  private refreshSnapshot(): void {
    this.store.setState({
      mode: this.mode,
      prePlanMode: this.prePlanMode,
      requests: this.requests,
      activeRequest: this.activeRequest,
    })
  }
}
