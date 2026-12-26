import { countDone, TODO_TOOL_ID } from '../../lib/todos'
import type { AnyToolDefinition, ToolDefinition } from '../tool-types'
import { updateTodosSchema } from './schemas'
import { summarizeBuiltInToolCompletion } from './utils'

/** The list itself is read back from the call, see `getTodos`. */
export function createTodoTool(): AnyToolDefinition {
  const todoTool: ToolDefinition<typeof updateTodosSchema, string> = {
    id: TODO_TOOL_ID,
    displayName: 'Update Todos',
    readOnly: true,
    description:
      'Show the user a todo list of the current work and keep it up to date. Use it for work of three or more steps, not for small requests. Every call replaces the whole list. Mark a step in_progress before you start it and completed as soon as it is done, and add steps you discover.',
    inputSchema: updateTodosSchema,
    summarize: (result, { input, artifactPath }) => summarizeBuiltInToolCompletion(TODO_TOOL_ID, input, result, artifactPath),
    execute: async ({ todos }) => {
      if (todos.length === 0) return 'Cleared the todo list.'
      const done = countDone(todos)
      return done === todos.length ? `All ${done} done.` : `${done} of ${todos.length} done.`
    },
  }
  return todoTool
}
