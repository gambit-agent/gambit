import { TextAttributes } from '@opentui/core'

import { countDone, type TodoItem, summarizeTodos } from '../../lib/todos'
import { theme } from '../theme'

/** With more steps than this, the ones that are done are summed up. */
const MAX_ROWS = 14

export function TodoList({ todos, maxRows = MAX_ROWS }: { todos: readonly TodoItem[]; maxRows?: number }) {
  const done = countDone(todos)
  const isLong = todos.length > maxRows
  const open = isLong ? todos.filter(({ status }) => status !== 'completed') : todos
  const shown = open.slice(0, maxRows)
  return (
    <box flexDirection="column">
      {isLong && done > 0 ? <text fg={theme.mutedFg} content={`✓ ${done} done`} /> : null}
      {shown.map(({ content, status }, index) => {
        const isDone = status === 'completed'
        const isActive = status === 'in_progress'
        return (
          <box key={index} flexDirection="row" gap={1}>
            <text flexShrink={0} fg={isDone ? theme.successFg : isActive ? theme.headerAccent : theme.mutedFg} content={isDone ? '✓' : isActive ? '▸' : '○'} />
            <text
              flexShrink={1}
              fg={isDone ? theme.mutedFg : isActive ? theme.headingFg : theme.assistantFg}
              attributes={isActive ? TextAttributes.BOLD : isDone ? TextAttributes.STRIKETHROUGH : undefined}
              content={content}
            />
          </box>
        )
      })}
      {open.length > shown.length ? <text fg={theme.mutedFg} content={`  ${open.length - shown.length} more`} /> : null}
    </box>
  )
}

/** The list in one line, for when there is no sidebar. */
export function TodoStrip({ todos, title = 'Todos' }: { todos: readonly TodoItem[]; title?: string }) {
  if (todos.length === 0) return null
  return (
    <box flexDirection="row" flexShrink={0} height={1} paddingX={2} gap={1}>
      <text flexShrink={0} fg={theme.headerAccent} content={title} />
      <text flexShrink={1} wrapMode="none" truncate fg={theme.mutedFg} content={summarizeTodos(todos)} />
    </box>
  )
}
