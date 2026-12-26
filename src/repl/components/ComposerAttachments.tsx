import { TextAttributes } from '@opentui/core'

import type { ImageAttachment } from '../../lib/image-attachments'
import type { PastedText } from '../../lib/interactive/pasted-text'
import { describeImage, ImagePreview } from '../../ui/components/ImagePreview'
import { theme } from '../../ui/theme'
import { truncateTaskLine } from '../repl-format'

const THUMBNAIL_WIDTH = 24
const THUMBNAIL_HEIGHT = 6
/** Below this, thumbnails would leave too little of the conversation. */
const MIN_ROWS_FOR_THUMBNAILS = 28
const MAX_THUMBNAILS = 4

/** What goes along with the message being written, seen before it is sent. */
export function ComposerAttachments({ images, pastedTexts, terminalWidth, terminalHeight, onOpen, onRemoveImage }: {
  images: readonly ImageAttachment[]
  pastedTexts: readonly PastedText[]
  terminalWidth: number
  terminalHeight: number
  onOpen: (index: number) => void
  onRemoveImage: (id: string) => void
}) {
  if (images.length === 0 && pastedTexts.length === 0) return null
  const showThumbnails = terminalHeight >= MIN_ROWS_FOR_THUMBNAILS && images.length <= MAX_THUMBNAILS
    && images.length * (THUMBNAIL_WIDTH + 2) <= terminalWidth - 4
  return (
    <box flexDirection="column" paddingX={1} paddingTop={1} gap={0}>
      {images.length > 0 ? (
        <box flexDirection="row" flexWrap="wrap" gap={2}>
          {images.map((image, index) => (
            <box key={image.id} flexDirection="column">
              {showThumbnails ? (
                <ImagePreview image={image} maxWidth={THUMBNAIL_WIDTH} maxHeight={THUMBNAIL_HEIGHT} onPress={() => onOpen(index)} />
              ) : null}
              <box flexDirection="row" gap={1}>
                <box onMouseDown={(event) => { event.preventDefault(); onOpen(index) }}>
                  <text wrapMode="none">
                    <span fg={theme.headerAccent}>{image.marker ?? image.name}</span>
                    <span fg={theme.mutedFg}>{` ${describeImage(image)}`}</span>
                  </text>
                </box>
                <box onMouseDown={(event) => { event.preventDefault(); onRemoveImage(image.id) }}>
                  <text fg={theme.mutedFg} content="×" />
                </box>
              </box>
            </box>
          ))}
        </box>
      ) : null}
      {pastedTexts.map(({ label, text }, index) => (
        <box key={label} flexDirection="row" gap={1} height={1} onMouseDown={(event) => { event.preventDefault(); onOpen(images.length + index) }}>
          <text flexShrink={0} wrapMode="none" fg={theme.headerAccent} content={label} />
          <text flexShrink={1} wrapMode="none" fg={theme.mutedFg} content={truncateTaskLine(text.trimStart().split('\n', 1)[0]!, Math.max(8, terminalWidth - label.length - 8))} />
        </box>
      ))}
      <text fg={theme.mutedFg} attributes={TextAttributes.DIM} content="Ctrl+Y or click to view" />
    </box>
  )
}
