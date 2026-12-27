import { TextAttributes } from '@opentui/core'

import type { TaskRecord } from '../../tasks/task-types'
import { layout, theme } from '../theme'

export interface TaskPanelProps {
  tasks: TaskRecord[]
  goalActive?: boolean
}

export function TaskPanel({ tasks, goalActive = false }: TaskPanelProps) {
  if (tasks.length === 0 && !goalActive) {
    return null
  }

  const waiting = tasks.filter(task => task.status === 'pending')
  const loops = waiting.filter(task => task.kind === 'loop').length
  const queued = waiting.length - loops
  const running = tasks.length - waiting.length
  const textContent = tasks.length === 0
    ? 'Goal (Ctrl+B)'
    : `${[
        (running > 0 || loops === 0 || queued > 0) && `${running} running`,
        queued > 0 && `${queued} queued`,
        loops > 0 && `${loops} loop${loops === 1 ? '' : 's'}`,
      ].filter(Boolean).join(' · ')} (Ctrl+B)`

  return (
    <box flexDirection="row" gap={layout.panelGap} paddingLeft={2}>
      <text wrapMode="none" fg={theme.statusFg} attributes={TextAttributes.DIM} content={textContent} />
    </box>
  )
}
