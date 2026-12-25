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

  const queued = tasks.filter(task => task.status === 'pending').length
  const running = tasks.length - queued
  const textContent = tasks.length === 0
    ? 'Goal (Ctrl+B)'
    : `${running} running${queued ? ` · ${queued} queued` : ''} (Ctrl+B)`

  return (
    <box flexDirection="row" gap={layout.panelGap} paddingLeft={2}>
      <text wrapMode="none" fg={theme.statusFg} attributes={TextAttributes.DIM} content={textContent} />
    </box>
  )
}
