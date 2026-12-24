import { RGBA } from '@opentui/core'
import { useTerminalDimensions } from '@opentui/react'
import type { ReactNode } from 'react'

import { theme } from '../theme'

export type PopupOverlaySize = 'medium' | 'large' | 'xlarge' | 'xxlarge'

export interface PopupOverlayProps {
  children: ReactNode
  size?: PopupOverlaySize
  zIndex?: number
  /** Draws a frame around the popup so it reads as a panel rather than a slab of text over the transcript. */
  bordered?: boolean
  onClose?: () => void
}

const popupWidths: Record<PopupOverlaySize, number> = {
  medium: 60,
  large: 88,
  xlarge: 116,
  xxlarge: 152,
}

/**
 * The width a popup of this size actually gets. Panels that lay out their own
 * columns need the same number the overlay uses, or their internal widths
 * over-run the container and the content wraps.
 */
export function getPopupWidth(size: PopupOverlaySize, terminalWidth: number): number {
  return Math.min(popupWidths[size], Math.max(1, terminalWidth - 2))
}

export function PopupOverlay({
  children,
  size = 'medium',
  zIndex = 100,
  bordered = false,
  onClose,
}: PopupOverlayProps) {
  const { width, height } = useTerminalDimensions()
  const maxWidth = Math.max(1, width - 2)
  const panelWidth = Math.min(popupWidths[size], maxWidth)

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={Math.max(1, Math.floor(height / 4))}
      zIndex={zIndex}
      backgroundColor={RGBA.fromInts(0, 0, 0, 150)}
      onMouseUp={onClose ? () => onClose() : undefined}
    >
      <box
        flexDirection="column"
        width={panelWidth}
        maxWidth={maxWidth}
        paddingTop={bordered ? 0 : 1}
        backgroundColor={theme.panel}
        border={bordered ? true : undefined}
        borderStyle={bordered ? 'rounded' : undefined}
        borderColor={bordered ? theme.bodyBorder : undefined}
        onMouseUp={(event: { stopPropagation(): void }) => {
          event.stopPropagation()
        }}
      >
        {children}
      </box>
    </box>
  )
}
