import { Fragment } from 'react'
import { TextAttributes } from '@opentui/core'

import type { TaskRecord } from '../../tasks/task-types'
import { TaskPanel } from '../../ui/panels/TaskPanel'
import { theme } from '../../ui/theme'
import { formatUsd } from '../../lib/usage-types'
import type { ConversationCost } from '../hooks/useUsage'
import { formatTokenCount } from '../repl-format'

export interface FooterSegment {
  key: string
  content: string
  fg: string
  attributes?: number
}

/** Share of the spending limit from which on it stands out. */
const NEAR_LIMIT = 0.8

export function getCostColor({ total, limit }: ConversationCost): string {
  if (limit === null || total.costUsd < limit * NEAR_LIMIT) return theme.statusFg
  return total.costUsd >= limit ? theme.errorFg : theme.warningFg
}

export function ReplFooter({
  segments,
  contextUsage,
  shortModelDisplay,
  activeTasks,
  goalActive,
  cost,
}: {
  segments: FooterSegment[]
  contextUsage: { used: number; max: number } | null
  shortModelDisplay: string
  activeTasks: TaskRecord[]
  goalActive: boolean
  cost?: ConversationCost
}) {
  return (
    <box flexDirection="row" flexShrink={0} justifyContent="space-between" paddingX={1} paddingTop={1}>
      <box flexDirection="row" flexShrink={1}>
        {segments.map((segment, index) => (
          <Fragment key={segment.key}>
            {index > 0 ? (
              <text wrapMode="none" fg={theme.statusFg} attributes={TextAttributes.DIM} content=" · " />
            ) : null}
            <text wrapMode="none" fg={segment.fg} attributes={segment.attributes} content={segment.content} />
          </Fragment>
        ))}
      </box>
      <box flexDirection="row" flexShrink={0} gap={2}>
        {contextUsage ? (
          <text
            wrapMode="none"
            fg={
              contextUsage.used / contextUsage.max > 0.85
                ? theme.errorFg
                : contextUsage.used / contextUsage.max > 0.6
                  ? theme.warningFg
                  : theme.statusFg
            }
            attributes={TextAttributes.DIM}
          >
            <span fg={theme.headerAccent}>{shortModelDisplay}</span>
            {` ${formatTokenCount(contextUsage.used)}/${formatTokenCount(contextUsage.max)}`}
          </text>
        ) : null}
        {cost && cost.total.costUsd > 0 ? (
          <text wrapMode="none" fg={getCostColor(cost)} content={formatUsd(cost.total.costUsd, cost.total.isEstimated)} />
        ) : null}
        <TaskPanel tasks={activeTasks} goalActive={goalActive} />
      </box>
    </box>
  )
}
