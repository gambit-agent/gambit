import type { ConversationMessage } from '../conversation/conversation-types'
import { isRecord } from '../session/jsonl'
import { canonicalToolId } from '../tools/tool-aliases'

export const TODO_STATUSES = ['pending', 'in_progress', 'completed'] as const
export type TodoStatus = (typeof TODO_STATUSES)[number]

export interface TodoItem {
  content: string
  status: TodoStatus
}

export const TODO_TOOL_ID = 'updateTodos'

export function parseTodos(value: unknown): TodoItem[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry): TodoItem[] => {
    if (!isRecord(entry) || typeof entry.content !== 'string' || !entry.content.trim()) return []
    const status = TODO_STATUSES.find((known) => known === entry.status) ?? 'pending'
    return [{ content: entry.content.trim(), status }]
  })
}

export function isTodoUpdate({ role, metadata }: Pick<ConversationMessage, 'role' | 'metadata'>): boolean {
  return role === 'tool' && canonicalToolId(metadata?.toolName ?? '') === TODO_TOOL_ID
}

/**
 * The current todo list. It lives in the conversation itself, so it follows
 * along when that is resumed, forked or rewound.
 */
export function getTodos(messages: readonly ConversationMessage[]): TodoItem[] {
  let hasNewRequest = false
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!
    const { metadata } = message
    if (message.role === 'user' && !message.hidden && !metadata?.steering) hasNewRequest = true
    const isUpdate = isTodoUpdate(message) && metadata?.toolStatus === 'completed'
    if (!isUpdate && !metadata?.todos) continue
    const todos = isUpdate ? parseTodos(isRecord(metadata?.toolArgs) ? metadata.toolArgs.todos : null) : metadata!.todos!
    // A finished list has served its purpose once the user asks for something else.
    return hasNewRequest && todos.every(({ status }) => status === 'completed') ? [] : todos
  }
  return []
}

export function countDone(todos: readonly TodoItem[]): number {
  return todos.filter(({ status }) => status === 'completed').length
}

/** What to show when there is room for one line. */
export function summarizeTodos(todos: readonly TodoItem[]): string {
  const current = todos.find(({ status }) => status === 'in_progress') ?? todos.find(({ status }) => status === 'pending')
  return [`${countDone(todos)}/${todos.length} done`, current?.content].filter(Boolean).join(' · ')
}

const MARKS: Record<TodoStatus, string> = { completed: '[x]', in_progress: '[~]', pending: '[ ]' }

export function formatTodos(todos: readonly TodoItem[]): string {
  return todos.map(({ content, status }) => `${MARKS[status]} ${content}`).join('\n')
}
