import type { AgentReports } from '../conversation/agent-reports'
import type { ConversationRunner } from '../conversation/conversation-runner'
import type { ConversationStore } from '../conversation/conversation-store'
import type { ConversationMessage } from '../conversation/conversation-types'
import { appendRuntimeNotice } from '../conversation/turn-finalization'
import type { TurnContext } from '../lib/turn-context'
import { relativeWorkspacePath } from '../lib/workspace'
import type { FileHistory, RedoEntry, SkipReason, UndoResult } from '../session/file-history'
import { getJobStart, withoutNestedWork } from '../tasks/running-tasks'
import { isTerminalTaskStatus, type TaskRuntime } from '../tasks/task-runtime'

/** The conversation as it was before the user sent a message. */
export interface RewindPoint {
  conversationId: string
  messages: readonly ConversationMessage[]
  time: number
}

interface RewindDependencies {
  store: ConversationStore
  runner: Pick<ConversationRunner, 'waitForTurn'>
  tasks: TaskRuntime
  files: FileHistory
  reports: AgentReports
  turnContext: TurnContext
}

const SKIP_REASONS: Record<SkipReason, string> = {
  'changed-since': 'changed since by you, a command or another program',
  'other-job': 'also changed by a job that is not undone',
  failed: 'could not be written',
}

const MAX_LISTED_FILES = 10

/** Takes the conversation back, and the files Gambit changed with it. */
export class Rewinder {
  private undone: { messages: readonly ConversationMessage[]; files: RedoEntry[]; after: readonly ConversationMessage[] } | null = null

  constructor(private readonly dependencies: RewindDependencies) {}

  createPoint = (): RewindPoint => {
    const { conversationId, messages } = this.dependencies.store.getSnapshot()
    return { conversationId, messages, time: Date.now() }
  }

  /** Call after the running turn has been told to stop. */
  async rewind(point: RewindPoint): Promise<void> {
    const { store, runner, tasks, files, reports, turnContext } = this.dependencies
    if (store.conversationId !== point.conversationId) return
    reports.pause()
    // A turn that is winding down would still save messages and finish an edit.
    await runner.waitForTurn()
    const jobs = tasks.getSnapshot().tasks.filter((task) =>
      task.sessionId === point.conversationId
      && !isTerminalTaskStatus(task.status)
      && getJobStart(tasks.getSnapshot().tasks, task.id) >= point.time)
    await tasks.stop(jobs.map(({ id }) => id))

    const { messages } = store.getSnapshot()
    const undo = await files.undoSince(point.time)
    await store.replaceMessages([...point.messages])
    // Reports still on their way belong to what was just undone.
    reports.startTurn()
    reports.pause()
    await turnContext.remember(point.conversationId)

    const notice = describeUndo(undo, withoutNestedWork(jobs).length)
    if (notice) await appendRuntimeNotice(store, notice)
    this.undone = { messages, files: undo.redo, after: store.getSnapshot().messages }
  }

  /** Bring back what the last rewind removed. Resolves to what to tell the user. */
  async redo(): Promise<string> {
    const { store, files, turnContext } = this.dependencies
    const { undone } = this
    // Anything said since would be lost.
    if (!undone || store.getSnapshot().messages !== undone.after) {
      return 'Nothing to redo. /redo works right after Esc Esc, before the next message.'
    }
    this.undone = null
    const { restored, skipped } = await files.redo(undone.files)
    await store.replaceMessages([...undone.messages])
    await turnContext.remember(store.conversationId)
    return ['Brought the conversation back.', ...describeFiles('Files changed again', restored), ...describeSkipped(skipped)].join('\n')
  }
}

function describeUndo({ restored, skipped, incomplete }: UndoResult, stoppedJobs: number): string {
  if (restored.length === 0 && skipped.length === 0 && stoppedJobs === 0 && !incomplete) return ''
  return [
    'Rewound the conversation. /redo brings it back.',
    ...(stoppedJobs > 0 ? [`Stopped ${stoppedJobs} background job${stoppedJobs === 1 ? '' : 's'} started since.`] : []),
    ...describeFiles('Restored', restored),
    ...describeSkipped(skipped),
    ...(incomplete ? ['Some older changes were too large to remember and are still in place.'] : []),
  ].join('\n')
}

function describeFiles(label: string, files: readonly string[]): string[] {
  if (files.length === 0) return []
  const hidden = files.length - MAX_LISTED_FILES
  const names = files.slice(0, MAX_LISTED_FILES).map((file) => relativeWorkspacePath(file).replaceAll('\\', '/'))
  return [`${label}: ${names.join(', ')}${hidden > 0 ? ` and ${hidden} more` : ''}`]
}

function describeSkipped(skipped: UndoResult['skipped']): string[] {
  return (Object.keys(SKIP_REASONS) as SkipReason[]).flatMap((reason) =>
    describeFiles(`Left as they are, ${SKIP_REASONS[reason]}`, skipped.filter((file) => file.reason === reason).map(({ path }) => path)))
}
