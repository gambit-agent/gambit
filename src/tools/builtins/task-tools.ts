import { readTaskOutputTailResult } from '../../tasks/task-output'
import type { AnyToolDefinition, ToolDefinition, ToolExecutionContext } from '../tool-types'
import { getInterruptNote } from './job-notes'
import {
  cancelTaskSchema,
  getTaskStatusSchema,
  listTasksSchema,
  readTaskOutputSchema,
  waitForTasksSchema,
} from './schemas'
import {
  summarizeBuiltInToolCompletion,
  summarizeTask,
} from './utils'

const DEFAULT_TASK_OUTPUT_READ_BYTES = 64 * 1024
const MAX_TASK_OUTPUT_READ_BYTES = 256 * 1024

async function inSession(context: ToolExecutionContext, id: string): Promise<boolean> {
  const { sessionId, taskRuntime } = context
  if (!sessionId) return true
  // An old task is archived: no longer listed, but still there.
  const task = taskRuntime?.getSnapshot().tasks.find((listed) => listed.id === id) ?? await taskRuntime?.getTask(id)
  return task?.sessionId === sessionId
}

export function createTaskTools(): AnyToolDefinition[] {
  const readTaskOutputTool: ToolDefinition<typeof readTaskOutputSchema, string> = {
    id: 'readTaskOutput',
    readOnly: true,
    displayName: 'Read Task Output',
    description:
      'Read the most recent persisted stdout or agent output for a runtime task by taskId. Use after background shell or agent tasks finish.',
    inputSchema: readTaskOutputSchema,
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('readTaskOutput', context.input, result, context.artifactPath),
    execute: async ({ taskId, maxBytes }, context) => {
      if (!await inSession(context, taskId)) throw new Error(`Task not found: ${taskId}`)
      const boundedMaxBytes = Math.min(maxBytes ?? DEFAULT_TASK_OUTPUT_READ_BYTES, MAX_TASK_OUTPUT_READ_BYTES)
      const result = await readTaskOutputTailResult(taskId, boundedMaxBytes)
      if (!result.truncated) {
        return result.text
      }
      return `[showing last ${boundedMaxBytes} bytes]\n${result.text}`
    },
  }

  const listTasksTool: ToolDefinition<typeof listTasksSchema, Record<string, unknown>[]> = {
    id: 'listTasks',
    readOnly: true,
    displayName: 'List Tasks',
    description: 'List runtime shell and agent tasks with status summaries. Use when you need to find a taskId.',
    inputSchema: listTasksSchema,
    requiredCapabilities: ['taskRuntime'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('listTasks', context.input, result, context.artifactPath),
    execute: async (_input, context) => {
      const tasks = context.taskRuntime?.getSnapshot().tasks ?? []
      return tasks.filter(task => !context.sessionId || task.sessionId === context.sessionId).map(summarizeTask)
    },
  }

  const getTaskStatusTool: ToolDefinition<typeof getTaskStatusSchema, Record<string, unknown> | string> = {
    id: 'getTaskStatus',
    readOnly: true,
    displayName: 'Get Task Status',
    description: 'Read status metadata for a runtime task. Use readTaskOutput for full output.',
    inputSchema: getTaskStatusSchema,
    requiredCapabilities: ['taskRuntime'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('getTaskStatus', context.input, result, context.artifactPath),
    execute: async ({ taskId }, context) => {
      if (!await inSession(context, taskId)) return `Task not found: ${taskId}`
      const task = await context.taskRuntime?.getTask(taskId)
      return task ? summarizeTask(task) : `Task not found: ${taskId}`
    },
  }

  const waitForTasksTool: ToolDefinition<
    typeof waitForTasksSchema,
    Record<string, unknown>[] | { note: string; tasks: Record<string, unknown>[] }
  > = {
    id: 'waitForTasks',
    readOnly: true,
    displayName: 'Wait For Tasks',
    description:
      'Wait until runtime shell or agent tasks finish. Use this instead of sleeping or polling; then call readTaskOutput when full output is needed.',
    inputSchema: waitForTasksSchema,
    requiredCapabilities: ['taskRuntime'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('waitForTasks', context.input, result, context.artifactPath),
    execute: async ({ taskIds, timeoutMs, mode }, context) => {
      if (!context.taskRuntime) {
        throw new Error('Task runtime is not configured.')
      }
      for (const id of taskIds) {
        if (!await inSession(context, id)) throw new Error(`Task not found: ${id}`)
      }
      const interrupted = new AbortController()
      const stopListening = context.onInterrupt?.(() => interrupted.abort())
      try {
        const tasks = await context.taskRuntime.waitForTasks(taskIds, {
          mode,
          signal: context.signal ? AbortSignal.any([context.signal, interrupted.signal]) : interrupted.signal,
          timeoutMs,
        })
        return tasks.map(summarizeTask)
      } catch (error) {
        if (!interrupted.signal.aborted || context.signal?.aborted) throw error
        await context.taskRuntime.waitForFinishing(taskIds)
        const { taskRuntime } = context
        const tasks = (await Promise.all([...new Set(taskIds)].map((id) => taskRuntime.getTask(id)))).filter((task) => task !== null)
        return {
          note: `${getInterruptNote(context)} What is still running is reported to you when it finishes.`,
          tasks: tasks.map(summarizeTask),
        }
      } finally {
        stopListening?.()
      }
    },
  }

  const cancelTaskTool: ToolDefinition<typeof cancelTaskSchema, Record<string, unknown> | string> = {
    id: 'cancelTask',
    displayName: 'Cancel Task',
    description: 'Cancel a pending or running runtime task by taskId.',
    inputSchema: cancelTaskSchema,
    requiredCapabilities: ['taskRuntime'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('cancelTask', context.input, result, context.artifactPath),
    execute: async ({ taskId }, context) => {
      if (!context.taskRuntime) {
        throw new Error('Task runtime is not configured.')
      }
      if (!await inSession(context, taskId)) return `Task not found: ${taskId}`
      const task = await context.taskRuntime.cancelTask(taskId)
      return task ? summarizeTask(task) : `Task not found: ${taskId}`
    },
    getPermissionRequest: ({ taskId }) => ({
      subject: `Cancel task: ${taskId}`,
      metadata: { taskId },
    }),
  }

  return [readTaskOutputTool, listTasksTool, getTaskStatusTool, waitForTasksTool, cancelTaskTool]
}
