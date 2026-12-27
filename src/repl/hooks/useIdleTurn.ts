import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import type { AgentReports } from '../../conversation/agent-reports'
import type { LoopRunner } from '../../loops/loop-runner'

const RETRY_DELAY_MS = 500

/**
 * Let an idle conversation go on by itself: when a background agent reports
 * back, or when a loop is due. Anything the user queued goes first, and that
 * turn sees the reports as well.
 */
export function useIdleTurn({
  reports,
  loops,
  conversationId,
  ready,
  continueConversation,
}: {
  reports: AgentReports
  loops: LoopRunner
  conversationId: string
  /** Idle, with nothing queued and no session being opened. */
  ready: boolean
  /** Resolves to false when something else is still running. */
  continueConversation: (dueLoop?: string) => Promise<boolean>
}): void {
  const { pending, paused } = useSyncExternalStore(reports.subscribe, reports.getSnapshot)
  const due = useSyncExternalStore(loops.subscribe, loops.getDue)
  // A turn that cannot start (no model, say) leaves the reports pending; try
  // again when there is something new, not in a loop.
  const attempted = useRef<readonly string[] | null>(null)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (conversationId) void loops.open(conversationId)
  }, [conversationId, loops])
  useEffect(() => () => void loops.close(), [loops])

  useEffect(() => {
    if (!ready) return
    const hasReports = !paused && pending.length > 0 && attempted.current !== pending
    // After an interruption the user has the floor. A failed turn, a lost connection say, must not end a loop.
    const dueLoop = paused === 'interrupted' ? undefined : due[0]
    if (!hasReports && !dueLoop) return

    if (hasReports) attempted.current = pending
    let timer: ReturnType<typeof setTimeout> | undefined
    void continueConversation(hasReports ? undefined : dueLoop).then((started) => {
      if (started) return
      // A local command such as `!make` runs without changing the status.
      if (hasReports) attempted.current = null
      timer = setTimeout(() => setRetry((count) => count + 1), RETRY_DELAY_MS)
    })
    return () => clearTimeout(timer)
  }, [continueConversation, due, paused, pending, ready, retry])
}
