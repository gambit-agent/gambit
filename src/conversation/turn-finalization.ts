import { maxAgentSteps } from '../config'
import { generateId } from '../lib/id'
import type { ConversationMessage } from './conversation-types'

/**
 * Minimal store surface the turn-finalization helpers need. Kept explicit
 * (instead of taking the concrete `ConversationStore`) so these helpers stay
 * unit-testable without a transcript directory on disk.
 */
export interface TurnFinalizationStore {
  getSnapshot(): { messages: ConversationMessage[] }
  updateMessage(id: string, patch: Partial<ConversationMessage>): void
  persistMessages(messages: readonly ConversationMessage[]): Promise<void>
}

export type InFlightToolStatus = 'cancelled' | 'failed'

/**
 * Record a runtime event in the transcript, visible to the user and replayed
 * to the model on later turns. Notices are written to disk immediately because
 * they can arrive at any time, including outside a turn; end-of-turn
 * persistence must therefore skip them.
 */
export async function appendRuntimeNotice(
  store: { pushMessage(message: ConversationMessage): Promise<void> },
  content: string,
  report: Pick<NonNullable<ConversationMessage['metadata']>, 'agentReport' | 'reportTitle'> = {},
): Promise<void> {
  try {
    await store.pushMessage({
      id: generateId(),
      role: 'system',
      content,
      timestamp: new Date().toISOString(),
      metadata: { runtimeNotice: true, ...report },
    })
  } catch {
    // Failing to persist a notice must never mask the failure it reports.
  }
}

/** Mark this turn's in-flight ('started') tool messages as cancelled. */
export function cancelInFlightToolMessages(
  store: TurnFinalizationStore,
  initialMessageCount: number,
): void {
  finalizeInFlightToolMessages(store, initialMessageCount, 'cancelled', '[cancelled by user]')
}

/**
 * Rewrite this turn's in-flight ('started') tool messages to a terminal
 * status. A tool persisted frozen at 'started' renders as a forever-spinner
 * when the conversation is resumed.
 */
export function finalizeInFlightToolMessages(
  store: TurnFinalizationStore,
  initialMessageCount: number,
  status: InFlightToolStatus,
  note: string,
): void {
  const turnMessages = store.getSnapshot().messages.slice(initialMessageCount)
  for (const message of turnMessages) {
    if (message.role !== 'tool' || message.metadata?.toolStatus !== 'started') {
      continue
    }
    store.updateMessage(message.id, {
      content: `${message.content}\n${note}`,
      metadata: {
        ...message.metadata,
        toolResult: note,
        toolStatus: status,
      },
    })
  }
}

/** Note appended when the model stopped early: output limit, lost connection, or step exhaustion. */
export function buildTruncationNote(
  finishReason: string | undefined,
  stepCount: number,
  maxSteps: number = maxAgentSteps,
): string | null {
  if (finishReason === 'length') {
    return '[Note: response truncated — the model hit its maximum output length.]'
  }
  if (finishReason === 'interrupted') {
    return '[Note: response may be incomplete — the provider closed the connection before finishing.]'
  }
  // Only note the step limit when the run was actually cut short: a model
  // that finished cleanly ('stop') on exactly the last step was not truncated.
  if (stepCount >= maxSteps && finishReason !== 'stop') {
    return `[Note: response stopped after reaching the ${maxSteps}-step limit.]`
  }
  return null
}

/** Append a visible note to the turn's final assistant message (or add one). */
export function appendTurnNote(
  store: TurnFinalizationStore,
  initialMessageCount: number,
  finalContent: string,
  note: string,
): string {
  const turnMessages = store.getSnapshot().messages.slice(initialMessageCount)
  const lastAssistant = [...turnMessages].reverse().find((message) => message.role === 'assistant')
  if (lastAssistant) {
    store.updateMessage(lastAssistant.id, {
      content: `${lastAssistant.content}\n\n${note}`,
    })
  }
  return finalContent ? `${finalContent}\n\n${note}` : note
}

/**
 * On a mid-turn error, persist the parts of the turn that really happened:
 * tool messages recording executed side effects, and steering the user typed
 * mid-turn (dropping that would silently discard their input).
 */
export async function persistExecutedToolMessages(
  store: TurnFinalizationStore,
  initialMessageCount: number,
): Promise<void> {
  try {
    const turnMessages = store.getSnapshot().messages.slice(initialMessageCount)
    const durableMessages = turnMessages.filter(
      (message) => message.role === 'tool' || message.metadata?.steering === true,
    )
    await store.persistMessages(durableMessages)
  } catch {
    // Persisting the error-path transcript must never mask the original error.
  }
}
