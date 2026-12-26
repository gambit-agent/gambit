import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import type { AgentReports } from '../../conversation/agent-reports'

const RETRY_DELAY_MS = 500

/**
 * Let an idle conversation continue when a background agent reports back.
 * Anything the user queued goes first: that turn sees the report as well.
 */
export function useAgentReportTurn({
  reports,
  ready,
  continueConversation,
}: {
  reports: AgentReports
  /** Idle, with nothing queued and no session being opened. */
  ready: boolean
  /** Resolves to false when something else is still running. */
  continueConversation: () => Promise<boolean>
}): void {
  const { pending, paused } = useSyncExternalStore(reports.subscribe, reports.getSnapshot)
  // A turn that cannot start (no model, say) leaves the reports pending; try
  // again when there is something new, not in a loop.
  const attempted = useRef<readonly string[] | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!ready || paused || pending.length === 0 || attempted.current === pending) return
    attempted.current = pending
    let timer: ReturnType<typeof setTimeout> | undefined
    void continueConversation().then((started) => {
      if (started) return
      // A local command such as `!make` runs without changing the status.
      attempted.current = null
      timer = setTimeout(() => setRetry((count) => count + 1), RETRY_DELAY_MS)
    })
    return () => clearTimeout(timer)
  }, [continueConversation, paused, pending, ready, retry])
}
