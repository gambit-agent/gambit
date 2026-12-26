import { createObservableStore } from '../lib/observable-store'

interface AgentReportState {
  /** Reports the model has not been shown yet, oldest first. */
  pending: readonly string[]
  /** Set when the last turn was interrupted or failed: wait for the user. */
  paused: boolean
}

/**
 * Results of background agents on their way to the main conversation. Each one
 * is also in the transcript; this tracks which of them the model still has to
 * see, and whether an idle conversation should continue because of them.
 */
export class AgentReports {
  private readonly store = createObservableStore<AgentReportState>({ pending: [], paused: false })

  getSnapshot = (): AgentReportState => this.store.getSnapshot()

  subscribe = (listener: () => void): (() => void) => this.store.subscribe(listener)

  add(report: string): void {
    this.store.setState((state) => ({ ...state, pending: [...state.pending, report] }))
  }

  /** Hand the pending reports to a turn that is running. */
  take(): readonly string[] {
    const { pending } = this.store.getSnapshot()
    if (pending.length > 0) this.store.setState((state) => ({ ...state, pending: [] }))
    return pending
  }

  /** A turn is starting; its history already contains every report so far. */
  startTurn(): void {
    this.store.setState({ pending: [], paused: false })
  }

  pause(): void {
    this.store.setState((state) => ({ ...state, paused: true }))
  }
}

const MAX_REPORT_CHARS = 4_000

/** What the agent that started a background agent is told when it ends. */
export function formatAgentReport(
  task: { id: string; title: string; status: string; error?: string },
  output: string,
  /** Other work that is still going on, so the model can tell the user where things stand. */
  stillRunning: readonly { id: string; title: string }[] = [],
): string {
  const others = stillRunning.length > 0
    ? `\n\nStill working: ${stillRunning.map(({ id, title }) => `"${title}" (task ${id})`).join(', ')}`
    : ''
  if (task.status === 'failed') {
    return `Background agent "${task.title}" failed: ${task.error ?? 'unknown error'}\nIts work may be incomplete (task ${task.id}).${others}`
  }
  const text = output.trim()
  const shown = text.length > MAX_REPORT_CHARS
    ? `${text.slice(0, MAX_REPORT_CHARS)}\n[shortened; readTaskOutput has all ${text.length} characters]`
    : text || '(no output)'
  return `Background agent "${task.title}" finished (task ${task.id}). Its result:\n\n${shown}${others}`
}
