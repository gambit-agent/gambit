import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { TextareaRenderable } from '@opentui/core'

import type { AppRuntime } from '../../app/bootstrap'
import {
  createImageAttachment,
  loadImageAttachment,
  type ImageAttachment,
} from '../../lib/image-attachments'
import { insertImageMarker } from '../../lib/image-markers'
import { getCursorIndex, setTextAndCursor } from '../composer-cursor'

export interface ReplComposerState {
  inputValue: string
  setInputValue: Dispatch<SetStateAction<string>>
  attachments: ImageAttachment[]
  setAttachments: Dispatch<SetStateAction<ImageAttachment[]>>
  textareaRef: RefObject<TextareaRenderable | null>
  clearComposer: () => void
  handleImagePaste: (image: { bytes?: Uint8Array; mediaType?: string; path?: string }) => void
  /** Insert at the cursor, replacing the selection. */
  insertText: (text: string) => void
}

/**
 * Owns the composer draft cluster: input text, image attachments, and the
 * textarea ref. Extracted from ReplScreen so the screen stays a thin
 * composition root; paste handling keeps its cursor-marker behavior.
 */
export function useReplComposer({ runtime }: { runtime: AppRuntime }): ReplComposerState {
  const [inputValue, setInputValue] = useState('')
  const [attachments, setAttachments] = useState<ImageAttachment[]>([])
  const textareaRef = useRef<TextareaRenderable | null>(null)
  /** Several images dropped at once are attached one after the other, in order. */
  const attaching = useRef<Promise<void>>(Promise.resolve())

  const clearComposer = useCallback(() => {
    setInputValue('')
    setAttachments([])
    textareaRef.current?.setText('')
  }, [])

  const handleImagePaste = useCallback((image: {
    bytes?: Uint8Array
    mediaType?: string
    path?: string
  }) => {
    attaching.current = attaching.current.then(async () => {
      try {
        const attachment = image.path
          ? await loadImageAttachment(image.path)
          : createImageAttachment(image.bytes ?? new Uint8Array(), { mediaType: image.mediaType })
        // Drop an `[Image #N]` marker at the cursor so the prompt can refer to
        // this image by position rather than by attachment order alone.
        const textarea = textareaRef.current
        const source = textarea?.plainText ?? ''
        const insertion = insertImageMarker(source, getCursorIndex(textarea, source))
        setInputValue(insertion.value)
        setTextAndCursor(textarea, insertion.value, insertion.cursorOffset)
        setAttachments((current) => [...current, { ...attachment, marker: insertion.marker }])
      } catch (error) {
        runtime.conversationStore.setError(error instanceof Error ? error.message : String(error))
      }
    })
  }, [runtime.conversationStore])

  const insertText = useCallback((text: string) => textareaRef.current?.insertText(text), [])

  return {
    inputValue,
    setInputValue,
    attachments,
    setAttachments,
    textareaRef,
    clearComposer,
    handleImagePaste,
    insertText,
  }
}
