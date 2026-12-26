import type { ToolExecutionContext } from '../tool-types'

/** Ends a result that is incomplete because a message interrupted the wait. */
export function getInterruptNote(context: Pick<ToolExecutionContext, 'agentExecutionOptions'>): string {
  return context.agentExecutionOptions?.agentTaskId
    ? 'A message for you arrived, so you are not waiting any longer. Act on it now. Your job is not done while work you still need is running: wait for it with waitForTasks before you give your final answer.'
    : 'The user sent a message, so you are not waiting any longer. Act on their message now. If you do not see one, finish your turn and it will reach you.'
}

/** What starting a command in the background means for the caller. */
export function getBackgroundCommandNote(
  context: Pick<ToolExecutionContext, 'agentExecutionOptions' | 'endsWithTurn'>,
): string {
  // A one-off run ends with the turn, and an agent with its answer.
  return context.endsWithTurn || context.agentExecutionOptions?.agentTaskId
    ? 'If you need its result, wait for it with waitForTasks before you finish.'
    : 'Its result is reported to you when it ends, so there is no need to wait or check.'
}
