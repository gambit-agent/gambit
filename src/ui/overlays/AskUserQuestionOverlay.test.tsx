import { afterEach, expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import { act, useEffect, type MutableRefObject } from 'react'
import { useKeyboard } from '@opentui/react'
import type { ParsedKey } from '@opentui/core'

import { AskUserQuestionOverlay, useAskUserQuestionController } from './AskUserQuestionOverlay'
import type { Question, QuestionAnswerBundle, QuestionRequestRecord } from '../../questions/question-types'

let setup: Awaited<ReturnType<typeof testRender>> | null = null

afterEach(async () => {
  await act(async () => {
    setup?.renderer.destroy()
  })
  setup = null
})

function makeRecord(question: Question): QuestionRequestRecord {
  return {
    id: 'req-1',
    questions: [question],
    state: 'pending',
    createdAt: '2026-08-26T19:00:00.000Z',
  }
}

const SINGLE: Question = {
  question: 'Which approach?',
  header: 'Approach',
  multiSelect: false,
  options: [
    { label: 'Rewrite it', description: 'Start over' },
    { label: 'Patch it', description: 'Minimal change' },
  ],
}

const MULTI: Question = {
  question: 'Which features?',
  header: 'Features',
  multiSelect: true,
  options: [
    { label: 'Tables', description: 'Grid rendering' },
    { label: 'Diagrams', description: 'Mermaid' },
  ],
}

interface HarnessResult {
  resolved: QuestionAnswerBundle | null
  rejected: string | null
}

/**
 * The test renderer never dispatches a lone ESC byte as a key event — it is
 * ambiguous with the start of a CSI sequence — so keys the harness cannot
 * deliver are pushed straight into the controller instead.
 */
function pressSynthetic(controller: { handleKey: (key: ParsedKey) => boolean }, name: string): void {
  controller.handleKey({ name } as unknown as ParsedKey)
}

async function mountOverlay(
  question: Question,
  { more = [] as Question[], startOnOther = true, width = 90, height = 26 } = {},
) {
  const result: HarnessResult = { resolved: null, rejected: null }
  const record = makeRecord(question)
  record.questions.push(...more)
  const controllerRef: MutableRefObject<{ handleKey: (key: ParsedKey) => boolean } | null> = { current: null }

  function Harness() {
    const controller = useAskUserQuestionController({
      record,
      onResolve: (_id, bundle) => {
        result.resolved = bundle
      },
      onReject: (_id, reason) => {
        result.rejected = reason
      },
    })

    controllerRef.current = controller

    // Mirrors how the REPL routes keys into the overlay.
    useKeyboard((key) => {
      if (controller.handleKey(key)) {
        key.preventDefault()
        key.stopPropagation()
      }
    })

    useEffect(() => {
      if (!startOnOther) return
      for (let index = 0; index < question.options.length; index += 1) {
        controller.handleKey({ name: 'down' } as never)
      }
    }, [])

    return <AskUserQuestionOverlay controller={controller} hasFocus />
  }

  setup = await testRender(<Harness />, { width, height })
  await frame()
  return { result, controllerRef }
}

async function frame() {
  await act(async () => {
    await setup!.renderOnce()
  })
  await act(async () => {
    await setup!.renderOnce()
  })
  return setup!.captureCharFrame()
}

async function press(key: string) {
  await act(async () => {
    const input = setup!.mockInput
    if (key === 'enter') input.pressEnter()
    else if (key === 'shift-tab') input.pressTab({ shift: true })
    else if (key === 'tab') input.pressTab()
    else if (key === 'left' || key === 'right' || key === 'up' || key === 'down') input.pressArrow(key)
    else input.pressKey(key)
  })
  return frame()
}

async function sendReviewed(result: HarnessResult) {
  expect(result.resolved).toBeNull()
  expect(await frame()).toContain('Review answers')
  await press('enter')
}

test('focusing Other reveals its input without an extra keypress', async () => {
  await mountOverlay(SINGLE)

  const frame = setup!.captureCharFrame()
  expect(frame).toContain('Other')
  // The field is live as soon as the row has focus.
  expect(frame).toContain('Type your answer')
  expect(frame).toContain('Enter review')
})

test('typing on the Other row goes into the field, digits included', async () => {
  const { result } = await mountOverlay(SINGLE)

  // '1' is the quick-pick shortcut on every other row; here it must be text.
  await act(async () => {
    await setup!.mockInput.typeText('plan 1 first')
  })
  await frame()

  expect(setup!.captureCharFrame()).toContain('plan 1 first')
  expect(result.resolved).toBeNull()

  await act(async () => {
    setup!.mockInput.pressEnter()
  })

  await sendReviewed(result)
  expect(result.resolved?.answers['Which approach?']).toBe('plan 1 first')
})

test('arrow keys still leave the Other row while its input is live', async () => {
  const { result } = await mountOverlay(SINGLE)

  await act(async () => {
    await setup!.mockInput.typeText('typed')
    setup!.mockInput.pressArrow('up')
  })
  await frame()

  // Focus moved to the last real option, so Enter picks that option.
  await act(async () => {
    setup!.mockInput.pressEnter()
  })

  await sendReviewed(result)
  expect(result.resolved?.answers['Which approach?']).toBe('Patch it')
})

test('escape clears a typed answer before it cancels the request', async () => {
  const { result, controllerRef } = await mountOverlay(SINGLE)

  await act(async () => {
    await setup!.mockInput.typeText('draft')
  })
  await frame()
  expect(setup!.captureCharFrame()).toContain('draft')

  // First escape clears the draft rather than discarding the whole request.
  await act(async () => {
    pressSynthetic(controllerRef.current!, 'escape')
  })
  await frame()
  expect(setup!.captureCharFrame()).not.toContain('draft')
  expect(result.rejected).toBeNull()

  await act(async () => {
    pressSynthetic(controllerRef.current!, 'escape')
  })
  expect(result.rejected).toBe('User cancelled the question.')
})

test('multi-select counts typed Other text as a selection', async () => {
  const { result } = await mountOverlay(MULTI)

  await act(async () => {
    await setup!.mockInput.typeText('a custom one')
  })
  await frame()

  // The marker follows the field, so there is no separate box to tick.
  expect(setup!.captureCharFrame()).toContain('[✓]')

  await act(async () => {
    setup!.mockInput.pressEnter()
  })

  await sendReviewed(result)
  expect(result.resolved?.answers['Which features?']).toBe('a custom one')
})

test('space types into Other instead of toggling in multi-select', async () => {
  const { result } = await mountOverlay(MULTI)

  await act(async () => {
    await setup!.mockInput.typeText('two words')
  })
  await frame()
  await act(async () => {
    setup!.mockInput.pressEnter()
  })

  await sendReviewed(result)
  expect(result.resolved?.answers['Which features?']).toBe('two words')
})

test('question and review panels leave one row above the header and below the controls', async () => {
  await mountOverlay(SINGLE, { startOnOther: false })
  for (const [screen, header, action] of [
    [await frame(), 'Approach', 'Enter review'],
    [await press('enter'), 'Review answers', 'Enter send'],
  ] as const) {
    const rows = screen
      .split('\n')
      .filter((line) => line.includes('┃'))
      .map((line) => line.replace('┃', '').trim())
    expect(rows[0]).toBe('')
    expect(rows[1]).toContain(header)
    expect(rows.at(-2)).toContain(action)
    expect(rows.at(-1)).toBe('')
  }
})

test('the dialog keeps shortcuts visible on narrow terminals', async () => {
  await mountOverlay(SINGLE, { startOnOther: false, width: 53, height: 14 })
  const rows = (await frame()).split('\n').filter((line) => line.includes('┃'))
  expect(rows[1]).toContain('Approach')
  expect(rows[2]?.replace('┃', '').trim()).toBe('')
  expect(rows[3]).toContain('Which approach?')
  expect(rows.at(-2)).toContain('? help')
  expect(rows.length).toBeLessThanOrEqual(12)
  expect(rows[5]).toContain('Start over')
  expect(rows.join(' ')).not.toContain('Type to add context')
})

test('back and forward preserve picks, then review can replace an earlier answer', async () => {
  const { result } = await mountOverlay(SINGLE, { startOnOther: false, more: [MULTI] })
  expect(await press('2')).toContain('Which features?')
  expect(await press('1')).toContain('[✓] Tables')
  expect(await press('shift-tab')).toContain('› 2. Patch it')
  expect(await press('tab')).toContain('[✓] Tables')
  await press('2')
  const review = await press('enter')
  expect(review).toContain('Patch it')
  expect(review).toContain('Tables, Diagrams')
  expect(await press('1')).toContain('› 2. Patch it')
  expect(await press('1')).toContain('Rewrite it')
  await sendReviewed(result)
  expect(result.resolved).toEqual({
    answers: {
      'Which approach?': 'Rewrite it',
      'Which features?': 'Tables, Diagrams',
    },
  })
})

test('a note accompanies the chosen option and its preview, and can be edited from review', async () => {
  const { result } = await mountOverlay(
    {
      ...SINGLE,
      options: [{ ...SINGLE.options[0]!, preview: 'new API' }, SINGLE.options[1]!],
    },
    { startOnOther: false },
  )
  await act(async () => {
    await setup!.mockInput.typeText(' but keep v1')
    setup!.mockInput.pressEnter()
  })
  expect(await frame()).toContain('Note · Start over but keep v1')
  expect(await press('1')).toContain('Start over but keep v1')
  await act(async () => {
    await setup!.mockInput.typeText(' please')
  })
  expect(await press('enter')).toContain('Start over but keep v1 please')
  await sendReviewed(result)
  expect(result.resolved).toEqual({
    answers: { 'Which approach?': 'Rewrite it' },
    annotations: { 'Which approach?': { notes: 'Start over but keep v1 please', preview: 'new API' } },
  })
})

test('review keeps a custom answer and a multi-select note separate across edits', async () => {
  const { result, controllerRef } = await mountOverlay(SINGLE, { more: [MULTI] })
  await act(async () => {
    await setup!.mockInput.typeText('Try both')
  })
  await press('enter')
  expect(await press('enter')).toContain('Choose at least one')
  await act(async () => {
    setup!.mockInput.pressKey('a', { ctrl: true })
    await setup!.mockInput.typeText('Only CSV')
  })
  expect(await frame()).toContain('[✓] Tables')
  await press('enter')
  expect(await press('1')).toContain('Try both')
  expect(await press('enter')).toContain('Only CSV')
  await press('down')
  await press('e')
  await act(async () => {
    await setup!.mockInput.typeText(' discarded')
    pressSynthetic(controllerRef.current!, 'escape')
  })
  await sendReviewed(result)
  expect(result.resolved).toEqual({
    answers: { 'Which approach?': 'Try both', 'Which features?': 'Tables' },
    annotations: { 'Which features?': { notes: 'Only CSV' } },
  })
})

test('Esc can undo an edit without losing the reviewed answer', async () => {
  const { result, controllerRef } = await mountOverlay(SINGLE, { startOnOther: false })
  await press('2')
  await press('shift-tab')
  expect(await press('up')).toContain('› 1. Rewrite it')
  await act(async () => {
    pressSynthetic(controllerRef.current!, 'escape')
  })
  expect(result.rejected).toBeNull()
  await sendReviewed(result)
  expect(result.resolved?.answers[SINGLE.question]).toBe('Patch it')
})

test('long content scrolls to the custom field and leaves the footer accessible', async () => {
  await mountOverlay(
    {
      ...SINGLE,
      question: 'Choose a migration strategy. '.repeat(18),
    },
    { startOnOther: false, width: 55, height: 13 },
  )
  const custom = await press('3')
  expect(custom).toContain('Type your answer')
  expect(custom).toContain('Enter review')
  expect(await press('up')).toContain('Patch it')
})

test('hovering a row lets the user type immediately and only sends context for the final choice', async () => {
  const { result } = await mountOverlay(SINGLE, { startOnOther: false })
  const rows = (await frame()).split('\n')
  const y = rows.findIndex((line) => line.includes('Patch it'))
  const x = rows[y]!.indexOf('Patch it')
  await act(async () => {
    await setup!.mockMouse.moveTo(x, y)
  })
  expect(await frame()).toContain('› 2. Patch it')
  await act(async () => {
    await setup!.mockInput.typeText(', no API changes')
  })
  const edited = await frame()
  expect(edited).toContain('no API changes')
  expect(edited.indexOf('no API changes')).toBeLessThan(edited.indexOf('Other'))
  await press('up')
  await act(async () => {
    await setup!.mockInput.typeText('experimental')
  })
  expect(await press('down')).toContain('no API changes')
  expect(await press('enter')).not.toContain('experimental')
  await sendReviewed(result)
  expect(result.resolved).toEqual({
    answers: { 'Which approach?': 'Patch it' },
    annotations: { 'Which approach?': { notes: 'Minimal change, no API changes' } },
  })
})

test('typed details stay attached to each selected option', async () => {
  const { result } = await mountOverlay(MULTI, { startOnOther: false })
  await act(async () => {
    await setup!.mockInput.typeText(' for CSV only')
  })
  await press('down')
  await act(async () => {
    await setup!.mockInput.typeText(' diagrams')
  })
  const review = await press('enter')
  expect(review).toContain('Tables — Grid rendering for CSV only')
  expect(review).toContain('Diagrams — Mermaid diagrams')
  await sendReviewed(result)
  expect(result.resolved?.answers[MULTI.question]).toBe('Tables, Diagrams')
  expect(result.resolved?.annotations?.[MULTI.question]?.notes).toBe(
    'Tables — Grid rendering for CSV only\nDiagrams — Mermaid diagrams',
  )
})

async function clickText(target: string, button: 0 | 2 = 0) {
  const rows = (await frame()).split('\n')
  const y = rows.findIndex((line) => line.includes(target))
  expect(y).toBeGreaterThanOrEqual(0)
  const x = rows[y]!.indexOf(target)
  await act(async () => {
    await setup!.mockMouse.moveTo(x, y)
  })
  // Hovering must leave the target under the pointer.
  expect((await frame()).split('\n')[y]?.slice(x)).toStartWith(target)
  await act(async () => {
    await setup!.mockMouse.click(x, y, button)
  })
  return frame()
}

test('mouse picks, toggles, reviews, edits and sends answers without a keyboard', async () => {
  const { result } = await mountOverlay(SINGLE, { startOnOther: false, more: [MULTI] })
  expect(await clickText('Patch it')).toContain('Which features?')
  expect(await clickText('Tables')).toContain('[✓] Tables')
  expect(await clickText('Diagrams')).toContain('[✓] Diagrams')
  expect(await clickText('Tables')).toContain('[ ] Tables')
  expect(await clickText('Enter review')).toContain('Review answers')
  expect(await clickText('Patch it')).toContain('Which approach?')
  expect(await clickText('Rewrite it')).toContain('Review answers')
  expect(result.resolved).toBeNull()
  await clickText('Enter send')
  expect(result.resolved?.answers).toEqual({ 'Which approach?': 'Rewrite it', 'Which features?': 'Diagrams' })
})

test('clicking a text field or right-clicking a choice never advances the question', async () => {
  const { result } = await mountOverlay(SINGLE, { startOnOther: false })
  expect(await clickText('Patch it', 2)).toContain('Which approach?')
  expect(await clickText('Minimal change')).toContain('Which approach?')
  await act(async () => {
    setup!.mockInput.pressKey('a', { ctrl: true })
    await setup!.mockInput.typeText('keep API')
  })
  expect(await clickText('Patch it')).toContain('Note · keep API')
  await clickText('Enter send')
  expect(result.resolved?.annotations?.[SINGLE.question]?.notes).toBe('keep API')
})

test('clicking Other focuses its input for a custom answer', async () => {
  const { result } = await mountOverlay(SINGLE, { startOnOther: false })
  expect(await clickText('Other')).toContain('Type your answer')
  await act(async () => {
    await setup!.mockInput.typeText('Third way')
  })
  expect(await clickText('Enter review')).toContain('Third way')
  await clickText('Enter send')
  expect(result.resolved?.answers[SINGLE.question]).toBe('Third way')
})

test('the second line is editable from the end and Esc restores the original description', async () => {
  const { result, controllerRef } = await mountOverlay(SINGLE, { startOnOther: false })
  await press('left')
  await press('left')
  await act(async () => {
    await setup!.mockInput.typeText('12')
  })
  expect(await frame()).toContain('Start ov12er')
  await act(async () => {
    pressSynthetic(controllerRef.current!, 'escape')
  })
  expect(await frame()).toContain('Start over')
  await press('enter')
  await sendReviewed(result)
  expect(result.resolved).toEqual({ answers: { 'Which approach?': 'Rewrite it' } })
})

test('Ctrl+A replaces the original description even with a numeric first character', async () => {
  const { result } = await mountOverlay(SINGLE, { startOnOther: false })
  await act(async () => {
    setup!.mockInput.pressKey('a', { ctrl: true })
    await setup!.mockInput.typeText('2 phases')
    setup!.mockInput.pressEnter()
  })
  expect(await frame()).toContain('Note · 2 phases')
  await sendReviewed(result)
  expect(result.resolved?.annotations?.[SINGLE.question]?.notes).toBe('2 phases')
})

test('Ctrl+Space toggles multi-select independently of description text', async () => {
  const { result } = await mountOverlay(MULTI, { startOnOther: false })
  await act(async () => {
    setup!.mockInput.pressKey(' ', { ctrl: true })
  })
  expect(await frame()).toContain('[✓] Tables')
  await press('enter')
  await sendReviewed(result)
  expect(result.resolved).toEqual({ answers: { 'Which features?': 'Tables' } })
})
