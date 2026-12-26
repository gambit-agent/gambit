import type { TextareaRenderable } from '@opentui/core'

/**
 * The text field counts its cursor in terminal cells, where an emoji or a
 * Chinese character takes two. These convert from and to positions in the text.
 */

export function getCursorIndex(textarea: TextareaRenderable | null, value: string): number {
  if (!textarea) return value.length
  // During a render the field may still hold an older text.
  return Math.min(value.length, textarea.editBuffer.cellOffsetToStringIndex(textarea.cursorOffset))
}

export function setTextAndCursor(textarea: TextareaRenderable | null, value: string, cursorIndex = value.length): void {
  if (!textarea) return
  textarea.setText(value)
  textarea.cursorOffset = textarea.editBuffer.stringIndexToCellOffset(cursorIndex)
}
