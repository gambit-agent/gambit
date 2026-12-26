import type { ConversationMessage, SessionRunTag } from '../conversation/conversation-types'
import type { TaskStatus } from '../tasks/task-types'

export interface SessionRun extends SessionRunTag {
  id: string
  messages: ConversationMessage[]
  running: boolean
  /** Set when the run's slice contains a runtime failure notice. */
  failed: boolean
}

/** Status a run reports to the drawer, filters and zoom header. */
export function getSessionRunStatus(run: Pick<SessionRun, 'failed' | 'running'>): TaskStatus {
  if (run.failed) return 'failed'
  return run.running ? 'running' : 'completed'
}

export function getSessionRuns(messages: readonly ConversationMessage[], isRunning: boolean): SessionRun[] {
  const runs: SessionRun[] = []
  let current: SessionRun | undefined

  for (const message of messages) {
    const { metadata } = message
    if (message.role === 'system') {
      // A runtime notice inside a run's slice means that run's turn failed.
      if (current && metadata?.runtimeNotice && (!metadata.agentReport || metadata.agentReport === 'failed')) current.failed = true
      continue
    }
    if (message.hidden || metadata?.memoryContext || metadata?.compactionSummary) {
      continue
    }

    if (message.role === 'user' && !metadata?.steering) {
      current = undefined
      const tag = metadata?.sessionRun
      if (!tag) continue

      current = {
        id: message.id,
        kind: tag.kind,
        title: tag.title,
        messages: [],
        running: false,
        failed: false,
      }
      runs.push(current)
    }
    current?.messages.push(message)
  }

  if (current) current.running = isRunning
  return runs.reverse()
}
