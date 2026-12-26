import type { TextareaRenderable } from '@opentui/core'
import { TextAttributes } from '@opentui/core'
import type { RefObject } from 'react'

import { theme } from '../../ui/theme'
import type { MentionMatch } from '../agent-mentions'
import { FileMentionOverlay } from '../../ui/overlays/FileMentionOverlay'
import { SlashCompletionOverlay } from '../../ui/overlays/SlashCompletionOverlay'
import type { SlashCompletionMatch, SlashCompletionMode } from '../slash-completions'
import type { ImageAttachment } from '../../lib/image-attachments'
import type { PastedText } from '../../lib/interactive/pasted-text'
import { ComposerAttachments } from './ComposerAttachments'

export interface TextareaKeyBinding {
  name: string
  action: 'submit' | 'newline'
  shift?: boolean
  ctrl?: boolean
  meta?: boolean
}

const DEFAULT_PLACEHOLDER = 'Ask anything or @ tag files/folders'

export function ReplComposer({
  inputValue,
  attachments,
  pastedTexts,
  terminalWidth,
  terminalHeight,
  onRemoveAttachment,
  onOpenAttachment,
  textareaRef,
  focused,
  keyBindings,
  onContentChange,
  onSubmit,
  suggestion,
  fileMention,
  slashCompletion,
}: {
  inputValue: string
  attachments: ImageAttachment[]
  pastedTexts: readonly PastedText[]
  terminalWidth: number
  terminalHeight: number
  onRemoveAttachment: (id: string) => void
  /** Index among the images, then the pasted texts. */
  onOpenAttachment: (index: number) => void
  textareaRef: RefObject<TextareaRenderable | null>
  focused: boolean
  keyBindings: TextareaKeyBinding[]
  onContentChange: () => void
  onSubmit: () => void
  /** Predicted next prompt shown as ghost text while the composer is empty. */
  suggestion?: string | null
  fileMention?: {
    isOpen: boolean
    query: string
    selectedIndex: number
    results: MentionMatch[]
  }
  slashCompletion?: {
    isOpen: boolean
    query: string
    mode: SlashCompletionMode
    selectedIndex: number
    results: SlashCompletionMatch[]
  }
}) {
  return (
    <box
      flexDirection="column"
      flexShrink={0}
      border={['top', 'bottom', 'left', 'right']}
      borderStyle="rounded"
      justifyContent="flex-start"
      style={{
        borderColor: theme.bodyBorder,
        backgroundColor: theme.background,
      }}
    >
      <box flexDirection="column">
        <ComposerAttachments
          images={attachments}
          pastedTexts={pastedTexts}
          terminalWidth={terminalWidth}
          terminalHeight={terminalHeight}
          onOpen={onOpenAttachment}
          onRemoveImage={onRemoveAttachment}
        />
        {slashCompletion ? (
          <SlashCompletionOverlay
            isOpen={slashCompletion.isOpen}
            query={slashCompletion.query}
            mode={slashCompletion.mode}
            selectedIndex={slashCompletion.selectedIndex}
            results={slashCompletion.results}
          />
        ) : null}
        {fileMention && !slashCompletion?.isOpen ? (
          <FileMentionOverlay
            isOpen={fileMention.isOpen}
            query={fileMention.query}
            selectedIndex={fileMention.selectedIndex}
            results={fileMention.results}
          />
        ) : null}
        <box
          flexDirection="row"
          paddingLeft={1}
        >
          <text fg={theme.headerAccent} attributes={TextAttributes.BOLD} content="› " />
          <box flexGrow={1} flexDirection="column">
            <textarea
              ref={textareaRef}
              initialValue={inputValue}
              onContentChange={onContentChange}
              onSubmit={onSubmit}
              focused={focused}
              backgroundColor={theme.background}
              focusedBackgroundColor={theme.background}
              textColor={theme.userFg}
              placeholderColor={theme.statusFg}
              placeholder={suggestion ?? DEFAULT_PLACEHOLDER}
              cursorColor={theme.headerAccent}
              wrapMode="word"
              keyBindings={keyBindings}
            />
          </box>
        </box>
        {suggestion && inputValue.length === 0 ? (
          <box flexDirection="row" paddingLeft={2}>
            <text
              fg={theme.statusFg}
              attributes={TextAttributes.DIM}
              content="Tab or → to accept suggestion"
            />
          </box>
        ) : null}
      </box>
    </box>
  )
}
