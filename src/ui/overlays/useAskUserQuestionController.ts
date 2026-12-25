import type { ParsedKey, ScrollBoxRenderable, TextareaRenderable } from '@opentui/core'
import { useEffect, useRef, useState } from 'react'

import type {
  Question,
  QuestionAnnotation,
  QuestionAnswerBundle,
  QuestionRequestRecord,
} from '../../questions/question-types'

interface UseAskUserQuestionControllerOptions {
  record: QuestionRequestRecord | null
  onResolve: (id: string, bundle: QuestionAnswerBundle) => void
  onReject: (id: string, reason: string) => void
}

interface Draft {
  focus: number
  selected: number[]
  otherText: string
  notes: Record<number, string>
}

interface FormState {
  requestId?: string
  index: number
  page: 'question' | 'review' | 'edit'
  drafts: Draft[]
  beforeEdit?: Draft
  editorRevision: number
  showHelp: boolean
  error: string | null
}

function initialState(record: QuestionRequestRecord | null): FormState {
  return {
    requestId: record?.id,
    index: 0,
    page: 'question',
    drafts: record?.questions.map(() => ({ focus: 0, selected: [], otherText: '', notes: {} })) ?? [],
    editorRevision: 0,
    showHelp: false,
    error: null,
  }
}

function editorId(form: FormState): string {
  return `answer-${form.requestId}-${form.index}-${form.drafts[form.index]?.focus}-${form.editorRevision}`
}

// Review and submission read the same drafts. Moving back never needs to
// reconstruct a choice from its label (which may even match a custom answer).
function readAnswer(question: Question, draft: Draft) {
  const editedDescription = (i: number) => {
    const text = draft.notes[i]?.trim()
    return text && text !== question.options[i]?.description.trim() ? text : undefined
  }
  const option = question.options[draft.focus]
  const other = draft.otherText.trim()
  if (!question.multiSelect) {
    return {
      value: option?.label ?? other,
      notes: editedDescription(draft.focus),
      preview: option?.preview,
    }
  }

  const values: string[] = []
  const notes: string[] = []
  for (const [i, item] of question.options.entries()) {
    if (!draft.selected.includes(i)) continue
    values.push(item.label)
    const note = editedDescription(i)
    if (note) notes.push(draft.selected.length > 1 || other ? `${item.label} — ${note}` : note)
  }
  if (other) values.push(other)
  return { value: values.join(', '), notes: notes.join('\n') }
}

function buildBundle(questions: Question[], drafts: Draft[]): QuestionAnswerBundle {
  const answers: Record<string, string> = {}
  const annotations: Record<string, QuestionAnnotation> = {}
  for (const [index, question] of questions.entries()) {
    const { value, notes, preview } = readAnswer(question, drafts[index]!)
    answers[question.question] = value
    if (preview || notes) {
      annotations[question.question] = {
        ...(preview ? { preview } : {}),
        ...(notes ? { notes } : {}),
      }
    }
  }
  return Object.keys(annotations).length ? { answers, annotations } : { answers }
}

export type AskUserQuestionController = ReturnType<typeof useAskUserQuestionController>

export function useAskUserQuestionController({
  record,
  onResolve,
  onReject,
}: UseAskUserQuestionControllerOptions) {
  const [form, setForm] = useState(() => initialState(record))
  // Key bursts and input events can arrive between React renders. In particular,
  // Enter must see the last character typed in Other or in the note field.
  const latest = useRef(form)
  const scrollRef = useRef<ScrollBoxRenderable | null>(null)
  const editorRef = useRef<TextareaRenderable | null>(null)

  function update(patch: Partial<FormState>, draftPatch?: Partial<Draft>) {
    const current = latest.current
    const next = { ...current, ...patch }
    if (draftPatch) {
      next.drafts = current.drafts.map((draft, i) =>
        i === current.index ? { ...draft, ...draftPatch } : draft,
      )
    }
    latest.current = next
    setForm(next)
  }

  useEffect(() => {
    const next = initialState(record)
    latest.current = next
    setForm(next)
  }, [record?.id])

  function focusOption(focus: number) {
    syncEditor()
    const current = latest.current
    if (current.drafts[current.index]?.focus !== focus) update({ error: null }, { focus })
  }

  // Once the user places the caret, digits and punctuation belong to the
  // sentence even when they haven't changed the text yet.
  function beginEditing(focus: number) {
    syncEditor()
    const { index, drafts } = latest.current
    const draft = drafts[index]
    const option = record?.questions[index]?.options[focus]
    if (!draft || !option || (draft.focus === focus && draft.notes[focus] !== undefined)) return
    update(
      { error: null },
      {
        focus,
        notes: { ...draft.notes, [focus]: draft.notes[focus] ?? option.description },
      },
    )
  }

  // Textarea change notifications can arrive after Enter or a mouse click.
  // Read the live buffer before navigating, ignoring a previous row's editor.
  function syncEditor() {
    const editor = editorRef.current
    const state = latest.current
    if (!editor || editor.id !== editorId(state) || state.page === 'review') return
    const { index, drafts } = state
    const question = record?.questions[index]
    const draft = drafts[index]
    if (!question || !draft) return
    const optionIndex = draft.focus
    const value = editor.plainText
    // OpenTUI also reports the initial content when mounting the editor.
    const original = question.options[optionIndex]?.description
    if (value === (original === undefined ? draft.otherText : (draft.notes[optionIndex] ?? original))) return
    if (optionIndex === question.options.length) {
      update({ error: null }, { otherText: value })
      return
    }
    // Typing adds the annotated option to a multi-selection. Moving to
    // another option keeps this text with its original choice.
    const select =
      question.multiSelect &&
      value.trim() &&
      value.trim() !== original?.trim() &&
      !draft.selected.includes(optionIndex)
    update(
      { error: null },
      {
        notes: { ...draft.notes, [optionIndex]: value },
        selected: select ? [...draft.selected, optionIndex] : draft.selected,
      },
    )
  }

  function editAnswer(index: number) {
    const state = latest.current
    if (state.page !== 'review' || !state.drafts[index]) return
    update({ index, page: 'edit', beforeEdit: state.drafts[index] })
  }

  function advance(optionIndex?: number) {
    syncEditor()
    const { index, drafts, page } = latest.current
    const question = record?.questions[index]
    const draft = drafts[index]
    if (!record || !question || !draft) return
    if (page === 'review') {
      onResolve(record.id, buildBundle(record.questions, drafts))
      return
    }
    const focus = optionIndex ?? draft.focus
    if (!readAnswer(question, { ...draft, focus }).value) {
      update({
        error: question.multiSelect ? 'Choose at least one answer.' : 'Type an answer or choose an option.',
      })
      return
    }
    const review = page === 'edit' || index === drafts.length - 1
    update(
      {
        page: review ? 'review' : 'question',
        beforeEdit: undefined,
        index: review ? index : index + 1,
        error: null,
      },
      { focus },
    )
  }

  function pickOption(focus: number) {
    syncEditor()
    const { index, drafts, page } = latest.current
    const question = record?.questions[index]
    const draft = drafts[index]
    if (!question || !draft || page === 'review') return
    if (focus === question.options.length) {
      focusOption(focus)
    } else if (question.multiSelect) {
      const selected = draft.selected.includes(focus)
        ? draft.selected.filter((i) => i !== focus)
        : [...draft.selected, focus]
      update({ error: null }, { focus, selected })
    } else {
      advance(focus)
    }
  }

  function handleKey(key: ParsedKey): boolean {
    syncEditor()
    const state = latest.current
    const { index, drafts, page } = state
    const question = record?.questions[index]
    const draft = drafts[index]
    if (!record || record.id !== state.requestId || !question || !draft) return false
    const enter = key.name === 'return' || key.name === 'enter'
    const back = key.name === 'tab' && key.shift
    const other = draft.focus === question.options.length
    const typing = other || draft.notes[draft.focus] !== undefined
    const digit = /^[1-9]$/.test(key.raw) ? Number(key.raw) - 1 : -1

    if (key.name === 'pageup' || key.name === 'pagedown') {
      scrollRef.current?.scrollBy(key.name === 'pageup' ? -1 : 1, 'viewport')
      return true
    }

    if (state.showHelp) {
      update({ showHelp: false })
      return true
    }

    if ((page === 'review' || !typing) && !key.ctrl && !key.meta) {
      if (key.name === '?' || key.raw === '?') {
        update({ showHelp: true })
        return true
      }
    }

    if (page === 'review') {
      if (enter) {
        advance()
      } else if (digit >= 0 && digit < drafts.length) {
        editAnswer(digit)
      } else if (key.name === 'up' || key.name === 'down') {
        const delta = key.name === 'up' ? -1 : 1
        update({ index: (index + delta + drafts.length) % drafts.length })
      } else if (key.name === 'e' || key.name === 'left' || back || key.name === 'escape') {
        editAnswer(index)
      } else return false
      return true
    }

    if (key.name === 'escape') {
      if (page === 'edit') {
        update({ page: 'review', beforeEdit: undefined, error: null }, state.beforeEdit)
      } else if (other && draft.otherText) {
        update({ error: null, editorRevision: state.editorRevision + 1 }, { otherText: '' })
      } else if (!other && typing) {
        const notes = { ...draft.notes }
        delete notes[draft.focus]
        update({ error: null, editorRevision: state.editorRevision + 1 }, { notes })
      } else onReject(record.id, 'User cancelled the question.')
      return true
    }
    if (key.name === 'up' || key.name === 'down') {
      const delta = key.name === 'up' ? -1 : 1
      const focus = Math.max(0, Math.min(question.options.length, draft.focus + delta))
      focusOption(focus)
      return true
    }
    if (back) {
      if (index > 0) update({ index: index - 1, page: 'question', beforeEdit: undefined, error: null })
      return true
    }

    if (
      key.name === 'left' ||
      key.name === 'right' ||
      key.name === 'home' ||
      key.name === 'end' ||
      (key.ctrl && key.name === 'a')
    ) {
      beginEditing(draft.focus)
      return false
    }
    const numbered = !typing && digit >= 0 && digit <= question.options.length
    if (numbered || (question.multiSelect && !other && key.ctrl && key.name === 'space')) {
      pickOption(numbered ? digit : draft.focus)
      return true
    }
    if (enter || key.name === 'tab') {
      advance()
      return true
    }
    return false
  }

  const question = form.requestId === record?.id ? record?.questions[form.index] : undefined
  const draft = form.drafts[form.index]
  const reviews =
    form.page === 'review' && record && question
      ? record.questions.map((item, i) => readAnswer(item, form.drafts[i]!))
      : []

  return {
    record,
    form,
    question,
    draft,
    reviews,
    scrollRef,
    handleKey,
    focusOption,
    beginEditing,
    pickOption,
    editAnswer,
    advance,
    editorRef,
    editorId: editorId(form),
    syncEditor,
  }
}
