import type { QueuedPrompt } from '../../lib/interactive/controller'
import { layout, theme } from '../../ui/theme'
import { formatSingleLine } from '../repl-format'

interface PendingPromptsProps {
  prompts: readonly QueuedPrompt[]
  steeringCount: number
  terminalHeight: number
  terminalWidth: number
  canEdit: boolean
}

function preview({ value, attachments }: QueuedPrompt): string {
  // Bound work for large pastes. OpenTUI handles the final fit in terminal cells.
  const text = formatSingleLine(value.length > 2048 ? `${value.slice(0, 1024)}…${value.slice(-1024)}` : value)
  const images = attachments.filter((image) => !image.marker || !text.includes(image.marker))
  if (!images.length) return text

  const label = images.length === 1 ? images[0]?.name : `${images.length} images`
  return `[${formatSingleLine(label ?? 'Image')}] ${text}`.trimEnd()
}

export function PendingPrompts({
  prompts,
  steeringCount,
  terminalHeight,
  terminalWidth,
  canEdit,
}: PendingPromptsProps) {
  if (!prompts.length) return null

  const limit = Math.max(1, Math.min(3, Math.floor(terminalHeight / 8)))
  const start = Math.max(0, prompts.length - limit)
  return (
    <box flexDirection="column" flexShrink={0} paddingX={layout.panelPaddingX}>
      {prompts.slice(start).map((prompt, offset) => {
        const index = start + offset
        const showEdit = canEdit && index === prompts.length - 1 && terminalWidth >= 48
        return (
          <box key={index} flexDirection="row" height={1} gap={1}>
            <text
              flexShrink={0}
              fg={theme.headerAccent}
              content={index < steeringCount ? 'Next step ·' : 'Queued    ·'}
            />
            <text
              flexGrow={1}
              flexShrink={1}
              wrapMode="none"
              truncate
              fg={theme.userFg}
              content={preview(prompt)}
            />
            {showEdit ? <text flexShrink={0} fg={theme.mutedFg} content="↑ edit" /> : null}
          </box>
        )
      })}
    </box>
  )
}
