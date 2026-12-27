import { createObservableStore } from '../lib/observable-store'
import type { TaskKind, TaskRecord } from '../tasks/task-types'

interface AgentReportState {
  /** Reports the model has not been shown yet, oldest first. */
  pending: readonly string[]
  /** Why the last turn did not finish: wait for the user. */
  paused: false | 'interrupted' | 'failed'
}

/**
 * Results of background jobs on their way to the main conversation. Each one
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

  pause(reason: 'interrupted' | 'failed' = 'interrupted'): void {
    this.store.setState((state) => ({ ...state, paused: reason }))
  }
}

const MAX_REPORT_CHARS = 4_000

const JOB_NAMES: Record<TaskKind, string> = { agent: 'agent', shell: 'command', workflow: 'workflow', loop: 'loop' }

/** Name of a job without the kind, which the task title of a command starts with. */
export function getJobTitle({ title }: Pick<TaskRecord, 'title'>): string {
  const name = title.replace(/^(?:Shell · |Workflow - )/, '').replace(/\s+/g, ' ').trim()
  return name.length > 100 ? `${name.slice(0, 100)}…` : name
}

/** What whoever started a background job is told when it ends. */
export function formatJobReport(
  task: Pick<TaskRecord, 'id' | 'kind' | 'title' | 'status' | 'error' | 'metadata'>,
  output: string,
  /** Other work that is still going on, so the model can tell the user where things stand. */
  stillRunning: readonly Pick<TaskRecord, 'id' | 'title'>[] = [],
): string {
  const text = output.trim()
  const isCommand = task.kind === 'shell'
  // A command says what went wrong at the end, an agent what matters at the start.
  const shown = text.length <= MAX_REPORT_CHARS
    ? text
    : isCommand
      ? `[shortened; readTaskOutput has all ${text.length} characters]\n${text.slice(-MAX_REPORT_CHARS)}`
      : `${text.slice(0, MAX_REPORT_CHARS)}\n[shortened; readTaskOutput has all ${text.length} characters]`
  const userMessages = Array.isArray(task.metadata?.userMessages) ? task.metadata.userMessages : []
  const name = `Background ${JOB_NAMES[task.kind]} "${getJobTitle(task)}"`
  return [
    userMessages.length > 0
      && `The user wrote to this agent directly:\n${userMessages.map((message) => `> ${message}`).join('\n')}`,
    task.error
      ? `${name} failed: ${task.error}${isCommand ? ` (task ${task.id})` : `\nIts work may be incomplete (task ${task.id}).`}`
      : `${name} finished (task ${task.id}).`,
    task.error ? isCommand && shown && `Its output:\n\n${shown}` : `Its result:\n\n${shown || '(no output)'}`,
    stillRunning.length > 0
      && `Still working: ${stillRunning.map((other) => `"${getJobTitle(other)}" (task ${other.id})`).join(', ')}`,
  ].filter(Boolean).join('\n\n')
}
