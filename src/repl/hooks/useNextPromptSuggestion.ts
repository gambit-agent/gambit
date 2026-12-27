import { useCallback, useEffect, useRef, useState } from 'react'

import {
  collectNextPromptContext,
  generateNextPromptSuggestion,
  type NextPromptGenerator,
} from '../../conversation/next-prompt'
import type { ConversationMessage } from '../../conversation/conversation-types'
import type { UsageMeter } from '../../lib/usage-types'
import type { TaskRecord } from '../../tasks/task-types'

/** Give the side call a bounded lifetime so it cannot linger in the background. */
export const NEXT_PROMPT_SUGGESTION_TIMEOUT_MS = 15_000

export interface NextPromptSuggestionControls {
  suggestion: string | null
  acceptSuggestion: () => boolean
}

export interface NextPromptTriggerInput {
  previousStatus: string | null
  status: string
  error: string | null
  conversationId: string
  previousConversationId: string | null
  inputValue: string
  hasContext: boolean
  hasRunningBackgroundWork: boolean
}

/**
 * Agents, teams and workflows hold suggestions back while they are at work.
 * What stays all day, such as a dev server, a file watcher or a loop, does not.
 */
export function hasRunningBackgroundWork(
  tasks: readonly TaskRecord[],
  hasTeam: boolean,
): boolean {
  return hasTeam || tasks.some(
    ({ kind, status }) => kind !== 'shell' && kind !== 'loop' && (status === 'running' || status === 'pending'),
  )
}

/**
 * Pure lifecycle decision: a suggestion is only requested on a clean
 * running -> idle transition, for the same conversation, with an empty
 * composer and an assistant reply available as context.
 */
export function shouldRequestNextPromptSuggestion({
  previousStatus,
  status,
  error,
  conversationId,
  previousConversationId,
  inputValue,
  hasContext,
  hasRunningBackgroundWork,
}: NextPromptTriggerInput): boolean {
  return (
    previousStatus === 'running' &&
    status === 'idle' &&
    !error &&
    previousConversationId !== null &&
    conversationId === previousConversationId &&
    inputValue === '' &&
    hasContext &&
    !hasRunningBackgroundWork
  )
}

export function useNextPromptSuggestion({
  messages,
  status,
  error,
  conversationId,
  modelId,
  apiKey,
  providerSlug,
  inputValue,
  setInputValue,
  hasRunningBackgroundWork,
  meter,
  generate,
}: {
  messages: ConversationMessage[]
  status: string
  error: string | null
  conversationId: string
  modelId: string | null
  apiKey: string
  providerSlug: string | null
  inputValue: string
  setInputValue: (value: string) => void
  /** Background agents, teams or workflows of the conversation are still running. */
  hasRunningBackgroundWork: boolean
  /** Counts what suggestions cost. */
  meter?: UsageMeter
  /** Test seam forwarded to the generator. */
  generate?: NextPromptGenerator
}): NextPromptSuggestionControls {
  const [suggestion, setSuggestion] = useState<string | null>(null)
  const suggestionRef = useRef<string | null>(null)
  const requestIdRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const previousStatusRef = useRef<string | null>(null)
  const previousConversationIdRef = useRef<string | null>(conversationId)
  const inputValueRef = useRef(inputValue)

  useEffect(() => {
    inputValueRef.current = inputValue
  }, [inputValue])

  const updateSuggestion = useCallback((next: string | null) => {
    suggestionRef.current = next
    setSuggestion(next)
  }, [])

  const cancelPending = useCallback(() => {
    requestIdRef.current += 1
    abortRef.current?.abort()
    abortRef.current = null
  }, [])

  const clearSuggestion = useCallback(() => {
    cancelPending()
    updateSuggestion(null)
  }, [cancelPending, updateSuggestion])

  useEffect(() => {
    const previousStatus = previousStatusRef.current
    const previousConversationId = previousConversationIdRef.current
    previousStatusRef.current = status
    previousConversationIdRef.current = conversationId

    if (previousConversationId !== null && previousConversationId !== conversationId) {
      clearSuggestion()
      return
    }

    if (status === 'running') {
      if (suggestionRef.current !== null || abortRef.current !== null) {
        clearSuggestion()
      }
      return
    }

    if (hasRunningBackgroundWork) {
      if (suggestionRef.current !== null || abortRef.current !== null) {
        clearSuggestion()
      }
      return
    }

    if (inputValue !== '') {
      if (suggestionRef.current !== null || abortRef.current !== null) {
        clearSuggestion()
      }
      return
    }

    const context = collectNextPromptContext(messages)
    if (
      !shouldRequestNextPromptSuggestion({
        previousStatus,
        status,
        error,
        conversationId,
        previousConversationId,
        inputValue,
        hasContext: context !== null,
        hasRunningBackgroundWork,
      })
    ) {
      return
    }

    const trimmedModelId = modelId?.trim()
    if (!context || !trimmedModelId) {
      return
    }

    cancelPending()
    requestIdRef.current += 1
    const requestId = requestIdRef.current
    const controller = new AbortController()
    abortRef.current = controller
    const timeout = setTimeout(() => controller.abort(), NEXT_PROMPT_SUGGESTION_TIMEOUT_MS)

    void (async () => {
      try {
        const next = await generateNextPromptSuggestion({
          messages,
          apiKey,
          modelId: trimmedModelId,
          providerSlug,
          signal: controller.signal,
          meter,
          hasRunningBackgroundWork,
          generate,
        })
        if (requestIdRef.current !== requestId) {
          return
        }
        abortRef.current = null
        if (next && inputValueRef.current === '') {
          updateSuggestion(next)
        }
      } finally {
        clearTimeout(timeout)
      }
    })()
  }, [
    apiKey,
    cancelPending,
    clearSuggestion,
    conversationId,
    error,
    generate,
    hasRunningBackgroundWork,
    inputValue,
    messages,
    meter,
    modelId,
    providerSlug,
    status,
    updateSuggestion,
  ])

  useEffect(() => {
    return () => {
      requestIdRef.current += 1
      abortRef.current?.abort()
      abortRef.current = null
    }
  }, [])

  const acceptSuggestion = useCallback(() => {
    const current = suggestionRef.current
    if (!current || inputValueRef.current !== '') {
      return false
    }
    cancelPending()
    updateSuggestion(null)
    inputValueRef.current = current
    setInputValue(current)
    return true
  }, [cancelPending, setInputValue, updateSuggestion])

  // Writing the value through React state (rather than touching the textarea
  // directly) lets `useComposerTextarea` apply it like any other external
  // edit, keeping the textarea's last-value bookkeeping in sync.
  return { suggestion, acceptSuggestion }
}
