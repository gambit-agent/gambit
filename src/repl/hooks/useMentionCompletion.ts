import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { TextareaRenderable } from '@opentui/core'

import { getMentionMatches, type MentionMatch } from '../agent-mentions'
import {
  findActiveFileMention,
  replaceActiveFileMention,
  type ActiveFileMention,
} from '../file-mentions'
import {
  findActiveSlashCompletion,
  getSlashCompletionMatches,
  replaceActiveSlashCompletion,
  type ActiveSlashCompletion,
  type SlashCompletionMatch,
} from '../slash-completions'

export interface FileMentionCompletion {
  isOpen: boolean
  query: string
  selectedIndex: number
  results: MentionMatch[]
}

const closedFileMentionState: FileMentionCompletion & { mention: ActiveFileMention | null } = {
  isOpen: false,
  mention: null,
  query: '',
  selectedIndex: 0,
  results: [],
}

export interface SlashCompletion {
  isOpen: boolean
  query: string
  mode: ActiveSlashCompletion['mode']
  selectedIndex: number
  results: SlashCompletionMatch[]
}

const closedSlashCompletionState: SlashCompletion & { completion: ActiveSlashCompletion | null } = {
  isOpen: false,
  completion: null,
  query: '',
  mode: 'command',
  selectedIndex: 0,
  results: [],
}

type FileMentionInternalState = typeof closedFileMentionState
type SlashCompletionInternalState = typeof closedSlashCompletionState

export interface MentionCompletionControls {
  fileMention: FileMentionCompletion
  slashCompletion: SlashCompletion
  closeFileMention: () => void
  closeSlashCompletion: () => void
  moveFileMentionSelection: (delta: number) => void
  moveSlashCompletionSelection: (delta: number) => void
  selectFileMention: () => void
  selectSlashCompletion: () => void
}

/**
 * Owns the file-mention + slash-completion request/response state. Listens to
 * `inputValue` (with the textarea cursor when available) and fans out async
 * lookups, guarded by request ids so a stale response can never overwrite a
 * newer one. Selection/accept callbacks write the replacement back through
 * the textarea so the cursor lands after the inserted token.
 */
export function useMentionCompletion({
  inputValue,
  setInputValue,
  textareaRef,
}: {
  inputValue: string
  setInputValue: (value: string) => void
  textareaRef: RefObject<TextareaRenderable | null>
}): MentionCompletionControls {
  const fileMentionRequestIdRef = useRef(0)
  const slashCompletionRequestIdRef = useRef(0)
  const [fileMentionState, setFileMentionState] = useState<FileMentionInternalState>(closedFileMentionState)
  const [slashCompletionState, setSlashCompletionState] = useState<SlashCompletionInternalState>(closedSlashCompletionState)

  useEffect(() => {
    const cursorOffset = textareaRef.current?.cursorOffset ?? inputValue.length
    const mention = findActiveFileMention(inputValue, cursorOffset)
    const requestId = fileMentionRequestIdRef.current + 1
    fileMentionRequestIdRef.current = requestId

    if (!mention) {
      setFileMentionState(closedFileMentionState)
      return
    }

    void getMentionMatches(mention.query).then((matches) => {
      if (fileMentionRequestIdRef.current !== requestId) {
        return
      }

      setFileMentionState({
        isOpen: matches.length > 0,
        mention,
        query: mention.query,
        selectedIndex: 0,
        results: matches,
      })
    }).catch(() => {
      if (fileMentionRequestIdRef.current === requestId) {
        setFileMentionState(closedFileMentionState)
      }
    })
  }, [inputValue, textareaRef])

  useEffect(() => {
    const cursorOffset = textareaRef.current?.cursorOffset ?? inputValue.length
    const completion = findActiveSlashCompletion(inputValue, cursorOffset)
    const requestId = slashCompletionRequestIdRef.current + 1
    slashCompletionRequestIdRef.current = requestId

    if (!completion) {
      setSlashCompletionState(closedSlashCompletionState)
      return
    }

    void getSlashCompletionMatches(completion.query, completion.mode).then((matches) => {
      if (slashCompletionRequestIdRef.current !== requestId) {
        return
      }

      setSlashCompletionState({
        isOpen: matches.length > 0,
        completion,
        query: completion.query,
        mode: completion.mode,
        selectedIndex: 0,
        results: matches,
      })
    }).catch(() => {
      if (slashCompletionRequestIdRef.current === requestId) {
        setSlashCompletionState(closedSlashCompletionState)
      }
    })
  }, [inputValue, textareaRef])

  const closeFileMention = useCallback(() => {
    fileMentionRequestIdRef.current += 1
    setFileMentionState(closedFileMentionState)
  }, [])

  const closeSlashCompletion = useCallback(() => {
    slashCompletionRequestIdRef.current += 1
    setSlashCompletionState(closedSlashCompletionState)
  }, [])

  const moveFileMentionSelection = useCallback((delta: number) => {
    setFileMentionState((current) => {
      if (!current.isOpen || current.results.length === 0) {
        return current
      }
      const nextIndex = (current.selectedIndex + delta + current.results.length) % current.results.length
      return { ...current, selectedIndex: nextIndex }
    })
  }, [])

  const moveSlashCompletionSelection = useCallback((delta: number) => {
    setSlashCompletionState((current) => {
      if (!current.isOpen || current.results.length === 0) {
        return current
      }
      const nextIndex = (current.selectedIndex + delta + current.results.length) % current.results.length
      return { ...current, selectedIndex: nextIndex }
    })
  }, [])

  const selectFileMention = useCallback(() => {
    const mention = fileMentionState.mention
    const match = fileMentionState.results[fileMentionState.selectedIndex]
    if (!mention || !match) {
      closeFileMention()
      return
    }

    const next = replaceActiveFileMention(inputValue, mention, match.insertText)
    setInputValue(next.value)
    const textarea = textareaRef.current
    if (textarea) {
      textarea.setText(next.value)
      textarea.cursorOffset = next.cursorOffset
    }
    closeFileMention()
  }, [closeFileMention, fileMentionState, inputValue, setInputValue, textareaRef])

  const selectSlashCompletion = useCallback(() => {
    const completion = slashCompletionState.completion
    const match = slashCompletionState.results[slashCompletionState.selectedIndex]
    if (!completion || !match) {
      closeSlashCompletion()
      return
    }

    const next = replaceActiveSlashCompletion(inputValue, completion, match)
    setInputValue(next.value)
    const textarea = textareaRef.current
    if (textarea) {
      textarea.setText(next.value)
      textarea.cursorOffset = next.cursorOffset
    }
    closeSlashCompletion()
  }, [closeSlashCompletion, inputValue, setInputValue, slashCompletionState, textareaRef])

  return {
    fileMention: {
      isOpen: fileMentionState.isOpen,
      query: fileMentionState.query,
      selectedIndex: fileMentionState.selectedIndex,
      results: fileMentionState.results,
    },
    slashCompletion: {
      isOpen: slashCompletionState.isOpen,
      query: slashCompletionState.query,
      mode: slashCompletionState.mode,
      selectedIndex: slashCompletionState.selectedIndex,
      results: slashCompletionState.results,
    },
    closeFileMention,
    closeSlashCompletion,
    moveFileMentionSelection,
    moveSlashCompletionSelection,
    selectFileMention,
    selectSlashCompletion,
  }
}
