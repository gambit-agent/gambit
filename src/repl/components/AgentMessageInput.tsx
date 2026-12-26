import type { TextareaRenderable } from '@opentui/core'
import { TextAttributes } from '@opentui/core'
import { useCallback, useRef, useState } from 'react'

import { describeError } from '../../lib/diagnostics'
import { theme } from '../../ui/theme'
import type { TextareaKeyBinding } from './ReplComposer'

export interface AgentMessageInputProps {
  /** Whether the agent is working, or has finished and would continue. */
  working: boolean
  focused: boolean
  keyBindings: TextareaKeyBinding[]
  /** Unsent text from an earlier visit. */
  draft: string
  onDraftChange: (value: string) => void
  /** Resolves to what to tell the user about it. */
  onSend: (message: string) => Promise<string>
}

/** Writes to one agent directly, without going through the main conversation. */
export function AgentMessageInput({ working, focused, keyBindings, draft, onDraftChange, onSend }: AgentMessageInputProps) {
  const textareaRef = useRef<TextareaRenderable | null>(null)
  /** Text given back after a failure; its notice has to stay. */
  const returned = useRef('')
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null)

  const submit = useCallback(async () => {
    const textarea = textareaRef.current
    const message = textarea?.plainText.trim()
    if (!textarea || !message) return
    returned.current = ''
    textarea.setText('')
    onDraftChange('')
    setNotice({ text: 'Sending…', failed: false })
    try {
      setNotice({ text: await onSend(message), failed: false })
    } catch (error) {
      setNotice({ text: describeError(error), failed: true })
      // Give the text back, unless the user has gone on typing.
      if (!textarea.isDestroyed && !textarea.plainText) {
        returned.current = message
        textarea.setText(message)
        textarea.cursorOffset = message.length
        onDraftChange(message)
      }
    }
  }, [onDraftChange, onSend])

  return (
    <box flexDirection="column" flexShrink={0}>
      {notice ? (
        <text
          fg={notice.failed ? theme.errorFg : theme.statusFg}
          attributes={notice.failed ? undefined : TextAttributes.DIM}
          content={notice.text}
        />
      ) : null}
      <box flexDirection="row">
        <text fg={theme.headerAccent} attributes={TextAttributes.BOLD} content="› " />
        <textarea
          ref={textareaRef}
          flexGrow={1}
          initialValue={draft}
          focused={focused}
          onContentChange={() => {
            const value = textareaRef.current?.plainText ?? ''
            onDraftChange(value)
            // The last notice is about an earlier message.
            if (value && value !== returned.current) setNotice(null)
          }}
          onSubmit={() => void submit()}
          keyBindings={keyBindings}
          wrapMode="word"
          backgroundColor={theme.background}
          focusedBackgroundColor={theme.background}
          textColor={theme.userFg}
          placeholderColor={theme.statusFg}
          placeholder={working ? 'Message this agent' : 'Message this agent to have it continue'}
          cursorColor={theme.headerAccent}
        />
      </box>
    </box>
  )
}
