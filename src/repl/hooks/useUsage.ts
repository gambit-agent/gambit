import { useEffect, useMemo, useSyncExternalStore } from 'react'

import { sumUsage, type UsageTotals, type UsageTracker } from '../../session/usage-tracker'

export interface ConversationCost {
  total: UsageTotals
  limit: number | null
  /** Cost by the task of the agent it was made for. */
  byTask: ReadonlyMap<string, UsageTotals>
}

/** What the open conversation has cost, kept up to date. */
export function useUsage(usage: UsageTracker, conversationId: string): ConversationCost {
  const version = useSyncExternalStore(usage.subscribe, usage.getVersion)
  useEffect(() => {
    void usage.load(conversationId)
  }, [conversationId, usage])
  // Entries are added in place, which the version tells.
  return useMemo(() => {
    void version
    const entries = usage.getEntries(conversationId)
    const agents = entries.filter(({ taskId }) => taskId)
    return {
      total: sumUsage(entries),
      limit: usage.getLimit(conversationId),
      byTask: new Map([...Map.groupBy(agents, ({ taskId }) => taskId!)].map(([taskId, own]) => [taskId, sumUsage(own)])),
    }
  }, [conversationId, usage, version])
}
