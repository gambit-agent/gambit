import { type KeyEvent, type ScrollBoxRenderable, TextAttributes } from '@opentui/core'
import { useKeyboard, useTerminalDimensions } from '@opentui/react'
import { useRef } from 'react'

import type { ImageAttachment } from '../../lib/image-attachments'
import { describeImage, ImagePreview } from '../components/ImagePreview'
import { KeyHints } from '../components/KeyHints'
import { stripControls } from '../../lib/text'
import { theme } from '../theme'

export type ViewedAttachment =
  | { kind: 'image'; image: ImageAttachment }
  | { kind: 'text'; label: string; text: string }

const CHROME_ROWS = 6

/** Shows what is attached to a message, one at a time and as large as possible. */
export function AttachmentViewer({ items, index, isDraft, onSelect, onRemove, onEdit, onClose }: {
  items: readonly ViewedAttachment[]
  index: number
  /** Attached to the message being written, so it can still be changed. */
  isDraft: boolean
  onSelect: (index: number) => void
  onRemove: (item: ViewedAttachment) => void
  /** Put a pasted text into the message as it is. */
  onEdit: (label: string) => void
  onClose: () => void
}) {
  const { width, height } = useTerminalDimensions()
  const scrollboxRef = useRef<ScrollBoxRenderable | null>(null)
  const item = items[index]

  useKeyboard((key: KeyEvent) => {
    const isPlain = !key.ctrl && !key.meta && !key.option
    if (key.name === 'escape' || (key.name === 'q' && isPlain) || (key.ctrl && (key.name === 'c' || key.name === 'y'))) onClose()
    else if (!isPlain || !item) return
    else if (key.name === 'left') onSelect((index - 1 + items.length) % items.length)
    else if (key.name === 'right' || key.name === 'tab') onSelect((index + 1) % items.length)
    else if (key.name === 'x' && isDraft) onRemove(item)
    else if (key.name === 'e' && isDraft && item.kind === 'text') onEdit(item.label)
    else {
      const box = scrollboxRef.current
      const page = box?.viewport.height ?? 0
      const step = { up: -1, down: 1, pageup: -page, pagedown: page, space: page, home: -Infinity, end: Infinity }[key.name]
      if (!box || step === undefined) return
      box.scrollTo(Math.min(Math.max(0, box.scrollHeight - page), Math.max(0, box.scrollTop + step)))
    }
    key.preventDefault()
  })
  if (!item) return null
  const title = item.kind === 'image' ? item.image.marker ?? item.image.name : item.label
  const detail = item.kind === 'image'
    ? describeImage(item.image)
    : `${item.text.split('\n').length.toLocaleString()} lines · ${item.text.length.toLocaleString()} characters`
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      zIndex={95}
      flexDirection="column"
      paddingX={2}
      paddingY={1}
      backgroundColor={theme.background}
    >
      <box flexDirection="row" justifyContent="space-between" flexShrink={0}>
        <text wrapMode="none">
          <span fg={theme.headerAccent} attributes={TextAttributes.BOLD}>{title}</span>
          <span fg={theme.mutedFg}>{`  ${detail}`}</span>
        </text>
        {items.length > 1 ? <text fg={theme.mutedFg} content={`${index + 1} of ${items.length}`} /> : null}
      </box>
      <box flexGrow={1} minHeight={0} marginY={1}>
        {item.kind === 'image' ? (
          <box flexGrow={1} alignItems="center" justifyContent="center">
            <ImagePreview key={item.image.id} image={item.image} maxWidth={width - 4} maxHeight={Math.max(1, height - CHROME_ROWS)} />
          </box>
        ) : (
          <scrollbox key={item.label} ref={scrollboxRef} scrollY flexGrow={1}>
            <text selectable fg={theme.assistantFg} content={stripControls(item.text)} />
          </scrollbox>
        )}
      </box>
      <KeyHints
        hints={[
          items.length > 1 && ['← →', 'switch'],
          item.kind === 'text' && ['↑ ↓', 'scroll'],
          isDraft && item.kind === 'text' && ['E', 'edit in the message'],
          isDraft && ['X', 'remove'],
          ['Esc', 'close'],
        ]}
      />
    </box>
  )
}
