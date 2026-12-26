import { existsSync } from 'node:fs'
import path from 'node:path'
import type { PasteEvent } from '@opentui/core'
import { useCallback, useEffect, useRef, type MutableRefObject, type SetStateAction } from 'react'

import { workspaceRoot } from '../../config'
import { detectImageMediaType, imageMediaTypeFromPath, normalizePastedImagePath } from '../image-attachments'
import { formatPastedPath, readPastedPaths } from '../pasted-paths'
import type { InteractiveHistory } from './history'
import { PastedTextDraft } from './pasted-text'

interface PasteKeyInput {
  on: (event: 'paste', handler: (event: PasteEvent) => void) => void
  off: (event: 'paste', handler: (event: PasteEvent) => void) => void
}

interface PasteRenderer {
  keyInput?: PasteKeyInput | null
}

const pasteDecoder = new TextDecoder()

function sanitizePastedText(raw: string): string {
  return raw.replace(/\u001b\[200~|\u001b\[201~/g, '').replace(/\r\n?/g, '\n')
}

export function usePasteDetection({
  renderer,
  setInputValueWithRef,
  historyRef,
  suppressNextInputRef,
  onImagePaste,
  insertText,
  enabled = true,
}: {
  renderer: PasteRenderer | null | undefined
  setInputValueWithRef: (next: SetStateAction<string>) => void
  historyRef: MutableRefObject<InteractiveHistory | null>
  suppressNextInputRef: MutableRefObject<boolean>
  onImagePaste?: (image: { bytes?: Uint8Array; mediaType?: string; path?: string }) => void
  /** Inserts at the cursor. Without it, pasted text goes to the end. */
  insertText?: (text: string) => void
  enabled?: boolean
}) {
  const pastedTextDraftRef = useRef<PastedTextDraft | null>(null)
  const enabledRef = useRef(enabled)
  if (pastedTextDraftRef.current === null) {
    pastedTextDraftRef.current = new PastedTextDraft()
  }

  useEffect(() => {
    enabledRef.current = enabled
  }, [enabled])

  /** Put text where the cursor is, a long one as its label. */
  const insertPastedText = useCallback((text: string) => {
    historyRef.current?.clearCursor()
    const displayText = pastedTextDraftRef.current!.collapse(text)
    if (insertText) {
      insertText(displayText)
      return
    }
    suppressNextInputRef.current = true
    setInputValueWithRef((previous) => `${previous}${displayText}`)
  }, [historyRef, insertText, setInputValueWithRef, suppressNextInputRef])

  useEffect(() => {
    const keyInput = renderer?.keyInput
    if (!keyInput) {
      return
    }

    const handlePaste = (event: PasteEvent) => {
      // When an overlay input owns focus (e.g. the connect-provider modal),
      // leave the event untouched so opentui routes it to that input.
      if (!enabledRef.current) {
        return
      }

      const detectedImageType = detectImageMediaType(event.bytes)
      const metadataImageType = event.metadata?.mimeType?.startsWith('image/')
        ? event.metadata.mimeType
        : undefined
      if (onImagePaste && (event.metadata?.kind === 'binary' || metadataImageType || detectedImageType)) {
        event.preventDefault()
        onImagePaste({
          bytes: event.bytes,
          mediaType: metadataImageType ?? detectedImageType ?? undefined,
        })
        return
      }

      const cleaned = sanitizePastedText(pasteDecoder.decode(event.bytes))
      if (!cleaned) {
        return
      }

      const pastedImagePath = normalizePastedImagePath(cleaned)
      if (onImagePaste && pastedImagePath && existsSync(path.resolve(pastedImagePath))) {
        event.preventDefault()
        onImagePaste({ path: pastedImagePath })
        return
      }

      event.preventDefault()
      const paths = readPastedPaths(cleaned)
      if (paths) {
        const isImage = (filePath: string) => Boolean(onImagePaste && imageMediaTypeFromPath(filePath))
        for (const filePath of paths.filter(isImage)) onImagePaste?.({ path: filePath })
        const others = paths.filter((filePath) => !isImage(filePath))
        if (others.length > 0) insertPastedText(`${others.map((filePath) => formatPastedPath(filePath, workspaceRoot)).join(' ')} `)
        return
      }
      insertPastedText(cleaned)
    }

    keyInput.on('paste', handlePaste)
    return () => {
      keyInput.off('paste', handlePaste)
    }
  }, [insertPastedText, onImagePaste, renderer])

  /**
   * Collapses a paste that arrived as a plain content change rather than a
   * bracketed paste event (terminals that do not support it, and the
   * multi-character bursts some do). Diffs the composer's previous and next
   * value down to the inserted run and, when it is large enough, swaps it for
   * a `[Pasted text …]` label. Returns the value to display.
   */
  const compactInferredPaste = useCallback((previousValue: string, value: string): string => {
    if (previousValue === value) {
      return value
    }

    const maxStart = Math.min(previousValue.length, value.length)
    let start = 0
    while (start < maxStart && previousValue[start] === value[start]) {
      start += 1
    }

    let previousEnd = previousValue.length
    let nextEnd = value.length
    while (
      previousEnd > start
      && nextEnd > start
      && previousValue[previousEnd - 1] === value[nextEnd - 1]
    ) {
      previousEnd -= 1
      nextEnd -= 1
    }

    // A single keystroke can never reach the collapse threshold, so skip the
    // draft entirely for ordinary typing.
    const inserted = value.slice(start, nextEnd)
    if (inserted.length <= 1) {
      return value
    }

    const displayText = pastedTextDraftRef.current!.collapse(inserted)
    if (displayText === inserted) {
      return value
    }

    return `${value.slice(0, start)}${displayText}${value.slice(nextEnd)}`
  }, [])

  const materializePastedText = useCallback(
    (displayValue: string) => pastedTextDraftRef.current!.materialize(displayValue),
    [],
  )
  const collapsePastedText = useCallback(
    (value: string) => pastedTextDraftRef.current!.collapse(value),
    [],
  )
  const syncPastedText = useCallback((displayValue: string) => {
    pastedTextDraftRef.current!.sync(displayValue)
  }, [])
  const resetPastedText = useCallback(() => {
    pastedTextDraftRef.current!.reset()
  }, [])

  const listPastedTexts = useCallback(
    (displayValue: string) => pastedTextDraftRef.current!.list(displayValue),
    [],
  )

  return {
    insertPastedText,
    listPastedTexts,
    compactInferredPaste,
    materializePastedText,
    collapsePastedText,
    syncPastedText,
    resetPastedText,
  }
}
