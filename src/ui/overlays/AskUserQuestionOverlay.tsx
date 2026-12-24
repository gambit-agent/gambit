import { MouseButton, TextAttributes, type MouseEvent } from '@opentui/core'
import { useTerminalDimensions } from '@opentui/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { theme } from '../theme'
import type { AskUserQuestionController } from './useAskUserQuestionController'

export { useAskUserQuestionController, type AskUserQuestionController } from './useAskUserQuestionController'

export interface AskUserQuestionOverlayProps {
  controller: AskUserQuestionController
  hasFocus: boolean
}

function onClick(enabled: boolean, action: () => void) {
  return (event: MouseEvent) => {
    if (!enabled || event.button !== MouseButton.LEFT || event.isDragging) return
    event.preventDefault()
    event.stopPropagation()
    action()
  }
}

export function AskUserQuestionOverlay({ controller, hasFocus }: AskUserQuestionOverlayProps) {
  const { record, form, question, draft, scrollRef } = controller
  const { width, height } = useTerminalDimensions()
  const [bodyHeight, setBodyHeight] = useState(6)
  const reviewing = form.page === 'review'
  const row = reviewing ? form.index : draft?.focus
  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll || form.showHelp) return
    if (row === 0) scroll.scrollTo(0)
    else scroll.scrollChildIntoView(`answer-row-${row}`)
  }, [scrollRef, record?.id, form.index, form.page, form.showHelp, row, width, height, bodyHeight])

  if (!record || !question || !draft) return null

  const other = !reviewing && draft.focus === question.options.length
  // Keep the panel height stable when the pointer moves onto Other.
  const emptyOtherRow = !form.showHelp && !reviewing && !draft.otherText
  const editing = draft.notes[draft.focus] !== undefined
  const preview = !reviewing && !question.multiSelect && question.options[draft.focus]?.preview
  const wide = width >= 100
  const compact = width < 74
  const previewPane =
    !reviewing && !question.multiSelect && wide && question.options.some((option) => option.preview)
  const panelWidth = Math.max(1, Math.min(width - 2, previewPane ? 112 : 80))
  const next = form.page === 'edit' || form.index === record.questions.length - 1 ? 'review' : 'next'
  const escape =
    form.page === 'edit'
      ? 'Esc undo edit'
      : editing
        ? 'Esc reset'
        : other && draft.otherText
          ? 'Esc clear'
          : 'Esc cancel'
  const back = form.index > 0 ? 'Shift+Tab back · ' : ''
  const hint = form.showHelp
    ? 'Press any key to return'
    : reviewing
      ? `${record.questions.length > 1 ? '↑↓ move · 1–' + record.questions.length : 'E'} edit · Esc back`
      : other || editing
        ? `${back}↑↓ move · ${escape}`
        : [
            ...(compact ? [] : ['↑↓ move']),
            `1–${question.options.length + 1} ${question.multiSelect ? 'toggle' : 'pick'}`,
            ...(compact ? [] : ['Ctrl+A rewrite']),
            ...(form.index > 0 ? ['Shift+Tab back'] : []),
            escape,
            '? help',
          ].join(' · ')

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width="100%"
      height="100%"
      justifyContent="center"
      alignItems="center"
      zIndex={92}
    >
      <box
        width={panelWidth}
        flexDirection="column"
        border={['left']}
        borderStyle="heavy"
        borderColor={theme.headerAccent}
        paddingX={compact ? 1 : 2}
        paddingY={1}
        backgroundColor={theme.header}
      >
        <box flexDirection="row" alignItems="center" justifyContent="space-between" marginBottom={1}>
          <box backgroundColor={theme.toolBg} paddingX={1}>
            <text fg={theme.toolFg} attributes={TextAttributes.BOLD}>
              {form.showHelp ? 'Shortcuts' : reviewing ? 'Review answers' : question.header}
            </text>
          </box>
          <text fg={theme.assistantFg}>
            {form.showHelp
              ? ''
              : reviewing
                ? `${record.questions.length} of ${record.questions.length} answered`
                : `${form.index + 1} of ${record.questions.length} · ${question.multiSelect ? 'Choose any' : 'Choose one'}`}
          </text>
        </box>
        <scrollbox
          ref={scrollRef}
          key={`${record.id}-${form.page}-${reviewing ? 'all' : form.index}-${form.showHelp}`}
          height={Math.min(bodyHeight, Math.max(3, height - (compact ? 7 : 6) - (form.error ? 1 : 0)))}
          flexGrow={0}
          scrollY
          contentOptions={{ flexDirection: 'column' }}
        >
          <box
            flexShrink={0}
            onSizeChange={function () {
              setBodyHeight(this.height)
            }}
          >
            {form.showHelp ? (
              <HelpPanel />
            ) : reviewing ? (
              <ReviewRows controller={controller} hasFocus={hasFocus} />
            ) : (
              <box flexDirection="column">
                <text fg={theme.headingFg} attributes={TextAttributes.BOLD}>
                  {question.question}
                </text>
                <box flexDirection={wide ? 'row' : 'column'} gap={1} marginTop={height > 14 ? 1 : 0}>
                  <box flexDirection="column" width={previewPane ? '45%' : '100%'}>
                    {[...question.options, { label: 'Other', description: '' }].map((option, i) => {
                      const focused = draft.focus === i
                      const custom = i === question.options.length
                      const selected = custom ? Boolean(draft.otherText.trim()) : draft.selected.includes(i)
                      const value = custom ? draft.otherText : (draft.notes[i] ?? option.description)
                      const check = question.multiSelect ? (selected ? '[✓] ' : '[ ] ') : ''
                      const focus = () => {
                        if (hasFocus && !focused) controller.focusOption(i)
                      }
                      return (
                        <box
                          key={i}
                          id={`answer-row-${i}`}
                          onMouseMove={focus}
                          onMouseDown={onClick(hasFocus, () => controller.pickOption(i))}
                          backgroundColor={focused ? theme.selectedBg : theme.header}
                        >
                          <text fg={focused ? theme.selectedFg : theme.userFg}>
                            <span fg={focused ? theme.headerAccent : theme.mutedFg}>
                              {`${focused ? '›' : ' '} ${i + 1}. ${check}`}
                            </span>
                            <span attributes={focused ? TextAttributes.BOLD : undefined}>{option.label}</span>
                          </text>
                          <box
                            paddingLeft={question.multiSelect ? 9 : 5}
                            minHeight={1}
                            onMouseDown={(event) => {
                              event.stopPropagation()
                              if (hasFocus && event.button === MouseButton.LEFT) {
                                if (custom) controller.focusOption(i)
                                else controller.beginEditing(i)
                              }
                            }}
                          >
                            {focused ? (
                              <AnswerInput
                                key={form.editorRevision}
                                value={value}
                                controller={controller}
                                placeholder={custom ? 'Type your answer…' : ''}
                                focused={hasFocus}
                              />
                            ) : (
                              <text
                                fg={draft.notes[i] !== undefined || custom ? theme.infoFg : theme.mutedFg}
                              >
                                {value || ' '}
                              </text>
                            )}
                          </box>
                        </box>
                      )
                    })}
                  </box>
                  {preview ? (
                    <box width={wide ? '52%' : '100%'} paddingX={1} backgroundColor={theme.codeBlockBg}>
                      <text fg={theme.headerAccent}>Preview</text>
                      <text fg={theme.codeBlockFg}>{preview}</text>
                    </box>
                  ) : null}
                </box>
              </box>
            )}
          </box>
        </scrollbox>
        {form.error ? <text fg={theme.errorFg}>{form.error}</text> : null}
        <box
          flexDirection="row"
          marginTop={height > 14 && !emptyOtherRow ? 1 : 0}
          gap={2}
          justifyContent="space-between"
        >
          <text fg={theme.assistantFg} flexShrink={1}>
            {hint}
          </text>
          {!form.showHelp ? (
            <box
              backgroundColor={theme.toolBg}
              paddingX={1}
              flexShrink={0}
              onMouseDown={onClick(hasFocus, () => controller.advance())}
            >
              <text
                fg={theme.toolFg}
                attributes={TextAttributes.BOLD}
              >{`Enter ${reviewing ? 'send' : next}`}</text>
            </box>
          ) : null}
        </box>
      </box>
    </box>
  )
}

function ReviewRows({ controller, hasFocus }: AskUserQuestionOverlayProps) {
  const { record, form, reviews } = controller
  return (
    <box flexDirection="column">
      {record?.questions.map((question, i) => {
        const focused = form.index === i
        const answer = reviews[i]!
        return (
          <box
            key={i}
            id={`answer-row-${i}`}
            backgroundColor={focused ? theme.selectedBg : theme.header}
            onMouseDown={onClick(hasFocus, () => controller.editAnswer(i))}
          >
            <text fg={focused ? theme.headerAccent : theme.assistantFg}>
              {`${focused ? '›' : ' '} ${i + 1}. ${question.question}`}
            </text>
            <box paddingLeft={5}>
              <text fg={theme.userFg} attributes={TextAttributes.BOLD}>
                {answer.value}
              </text>
              {answer.notes ? <text fg={theme.infoFg}>{`Note · ${answer.notes}`}</text> : null}
            </box>
          </box>
        )
      })}
    </box>
  )
}

function AnswerInput({
  value,
  controller: { editorRef, editorId, syncEditor },
  focused,
  placeholder,
}: {
  value: string
  controller: AskUserQuestionController
  focused: boolean
  placeholder: string
}) {
  const initialValue = useRef(value)
  useLayoutEffect(() => {
    editorRef.current?.gotoBufferEnd()
  }, [editorRef])
  return (
    <textarea
      id={editorId}
      ref={editorRef}
      initialValue={initialValue.current}
      wrapMode="word"
      keyBindings={[{ name: 'a', ctrl: true, action: 'select-all' }]}
      onContentChange={syncEditor}
      focused={focused}
      backgroundColor={theme.selectedBg}
      focusedBackgroundColor={theme.selectedBg}
      textColor={theme.assistantFg}
      placeholderColor={theme.mutedFg}
      placeholder={placeholder}
      cursorColor={theme.headerAccent}
    />
  )
}

function HelpPanel() {
  return (
    <box flexDirection="column">
      {[
        '↑↓ move · Number keys pick or toggle · Ctrl+Space toggles a choice',
        'Click an option to pick or toggle it. Click a reviewed answer to edit it.',
        'Enter or Tab advances · Shift+Tab goes back · ← → move the cursor',
        'Other lets you type a custom answer. Use Shift+Tab to go back while typing.',
        'Type to extend a description or press Ctrl+A to rewrite it. Only changed text is sent as context.',
        'On review, use a question number or E to edit and Enter to send.',
        'Esc undoes an edit, goes back from review or cancels from the original questions.',
        'PgUp / PgDn scroll long questions and previews.',
      ].map((line) => (
        <text key={line} fg={theme.assistantFg}>
          {line}
        </text>
      ))}
    </box>
  )
}
