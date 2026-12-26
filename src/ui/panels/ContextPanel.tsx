import { TextAttributes } from '@opentui/core'

import { CONTEXT_PART_NAMES, formatContextDetails, formatShare } from '../../app/context-report'
import { formatTokens } from '../../app/cost-report'
import { CONTEXT_PARTS, type ContextBreakdown, type ContextPart } from '../../conversation/context-breakdown'
import { Markdown } from '../Markdown'
import { mixColors, theme } from '../theme'

const BAR_WIDTH = 64
const NAME_WIDTH = 30

/** A theme has few colours, so parts next to each other also differ in brightness. */
const dim = (color: string) => mixColors(color, theme.background, 0.45)
const bright = (color: string) => mixColors(color, theme.userFg, 0.5)

const PART_COLORS: Record<ContextPart, () => string> = {
  instructions: () => theme.mutedFg,
  docs: () => bright(theme.mutedFg),
  memory: () => dim(theme.codeBlockAccent),
  tools: () => theme.codeBlockAccent,
  mcp: () => bright(theme.codeBlockAccent),
  summary: () => dim(theme.headerAccent),
  messages: () => theme.headerAccent,
  files: () => dim(theme.headerAccent),
  images: () => bright(theme.headerAccent),
  replies: () => dim(theme.successFg),
  reasoning: () => bright(theme.successFg),
  results: () => theme.successFg,
}

/** Cells for each part, at least one for whatever is there at all. */
export function layoutBar(parts: Record<ContextPart, number>, max: number, width = BAR_WIDTH): Array<{ part: ContextPart; cells: number }> {
  const shown = CONTEXT_PARTS.filter((part) => parts[part] > 0).map((part) => ({ part, cells: Math.max(1, Math.round((parts[part] / max) * width)) }))
  // Rounding up small parts must not push the bar over its end.
  while (shown.reduce((sum, { cells }) => sum + cells, 0) > width) {
    const largest = shown.reduce((best, entry) => (entry.cells > best.cells ? entry : best))
    if (largest.cells <= 1) break
    largest.cells -= 1
  }
  return shown
}

/** The context window as a bar, with what fills it. */
export function ContextPanel({ breakdown }: { breakdown: ContextBreakdown }) {
  const { parts, used, max, compactAt } = breakdown
  const bar = layoutBar(parts, max)
  const free = Math.max(0, BAR_WIDTH - bar.reduce((sum, { cells }) => sum + cells, 0))
  const marker = Math.min(BAR_WIDTH - 1, Math.round((compactAt / max) * BAR_WIDTH))
  return (
    <box flexDirection="column" gap={1}>
      <box flexDirection="column">
        <text>
          <span fg={theme.headingFg} attributes={TextAttributes.BOLD}>{`Context ${formatTokens(used)} of ${formatTokens(max)}`}</span>
          <span fg={theme.mutedFg}>{`  ${formatShare(used, max)}`}</span>
        </text>
        <text wrapMode="none">
          {bar.map(({ part, cells }) => <span key={part} fg={PART_COLORS[part]()}>{'█'.repeat(cells)}</span>)}
          <span fg={theme.bodyBorder}>{'█'.repeat(free)}</span>
        </text>
        <text wrapMode="none" fg={theme.mutedFg} content={`${' '.repeat(marker)}↑ summarized from ${formatTokens(compactAt)}`} />
      </box>
      <box flexDirection="column">
        {CONTEXT_PARTS.filter((part) => parts[part] > 0).map((part) => (
          <text key={part} wrapMode="none">
            <span fg={PART_COLORS[part]()}>■ </span>
            <span fg={theme.assistantFg}>{CONTEXT_PART_NAMES[part].padEnd(NAME_WIDTH)}</span>
            <span fg={theme.assistantFg}>{formatTokens(parts[part]).padStart(7)}</span>
            <span fg={theme.mutedFg}>{formatShare(parts[part], max).padStart(8)}</span>
          </text>
        ))}
        <text wrapMode="none">
          <span fg={theme.bodyBorder}>■ </span>
          <span fg={theme.mutedFg}>{`${'Free'.padEnd(NAME_WIDTH)}${formatTokens(Math.max(0, max - used)).padStart(7)}${formatShare(Math.max(0, max - used), max).padStart(8)}`}</span>
        </text>
      </box>
      <Markdown content={formatContextDetails(breakdown)} textColor={theme.mutedFg} />
    </box>
  )
}
