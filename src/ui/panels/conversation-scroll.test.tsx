import { afterEach, expect, test } from 'bun:test'
import type { Renderable, ScrollBoxRenderable } from '@opentui/core'
import { testRender } from '@opentui/react/test-utils'
import { act, createRef, useState } from 'react'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { ConversationPanel } from './ConversationPanel'

const WIDTH = 80
const HEIGHT = 24
const views: Array<{ renderer: { destroy: () => void } }> = []

afterEach(() => {
  for (const view of views.splice(0)) view.renderer.destroy()
})

/** Of many shapes, because a table or a code block takes other rows than its text suggests. */
function createMessage(index: number, lines = 1 + (index * 7) % 9): ConversationMessage {
  const labels = Array.from({ length: lines }, (_, line) => `m${index}.${line}`)
  const content = [
    () => labels.map((label, line) => `${label} ${line % 3 === 0 ? 'word '.repeat(25) : ''}`).join('\n'),
    () => ['| Label | Text |', '|---|---|', ...labels.map((label) => `| ${label} | ${'cell '.repeat(3)} |`)].join('\n'),
    () => labels.map((label) => `${label} text`).join('\n\n'),
    () => ['```ts', ...labels.map((label) => `call('${label}')`), '```'].join('\n'),
  ][index % 4]!()
  return { id: `m${index}`, role: 'assistant', timestamp: '2026-04-01T12:00:00.000Z', content }
}

async function open(initial: ConversationMessage[]) {
  const ref = createRef<ScrollBoxRenderable>()
  let setMessages!: (update: (current: ConversationMessage[]) => ConversationMessage[]) => void
  function Harness() {
    const [messages, set] = useState(initial)
    setMessages = set
    return <ConversationPanel messages={messages} scrollboxRef={ref} />
  }
  const view = await testRender(<Harness />, { width: WIDTH, height: HEIGHT })
  views.push(view)
  const settle = async () => {
    for (let frame = 0; frame < 4; frame += 1) await act(async () => { await view.renderOnce() })
  }
  await settle()
  const box = ref.current!
  return {
    view,
    box,
    settle,
    update: async (change: (current: ConversationMessage[]) => ConversationMessage[]) => {
      await act(async () => setMessages(change))
      await settle()
    },
    scroll: async (rows: number) => {
      await act(async () => box.scrollTo(Math.max(0, box.scrollTop + rows)))
      await settle()
    },
    /** Rows on screen, without the scrollbar. */
    frame: () => view.captureCharFrame().split('\n').slice(0, HEIGHT).map((line) => line.slice(0, WIDTH - 2).trimEnd()),
  }
}

/** Labels of the lines on screen, from top to bottom. */
const labels = (frame: readonly string[]) => frame.flatMap((line) => line.match(/m\d+\.\d+/) ?? [])

const expectedLabels = (messages: readonly ConversationMessage[]) =>
  messages.flatMap(({ content }) => content.match(/m\d+\.\d+/g) ?? [])

test('builds only a small part of a long conversation', async () => {
  const { box, frame } = await open(Array.from({ length: 600 }, (_, index) => createMessage(index)))
  expect(box.getChildrenCount()).toBeLessThan(40)
  expect(labels(frame()).at(-1)).toBe(expectedLabels([createMessage(599)]).at(-1)!)
})

test('scrolling up and down shows every line once, and moves exactly as far as asked', async () => {
  const messages = Array.from({ length: 120 }, (_, index) => createMessage(index))
  const { box, frame, scroll } = await open(messages)
  const step = 17
  const seen = new Set(labels(frame()))
  let previous = frame()
  for (let count = 0; box.scrollTop > 0 && count < 400; count += 1) {
    const before = box.scrollTop
    await scroll(-step)
    const next = frame()
    if (before >= step) expect(next.slice(step)).toEqual(previous.slice(0, HEIGHT - step))
    for (const label of labels(next)) seen.add(label)
    previous = next
  }
  expect(box.scrollTop).toBe(0)
  expect([...seen].sort()).toEqual(expectedLabels(messages).sort())

  const down: string[] = [...labels(previous)]
  for (let count = 0; box.scrollTop < box.scrollHeight - box.viewport.height && count < 400; count += 1) {
    const room = box.scrollHeight - box.viewport.height - box.scrollTop
    await scroll(step)
    const next = frame()
    if (room >= step * 4) expect(next.slice(0, HEIGHT - step)).toEqual(previous.slice(step))
    down.push(...labels(next).filter((label) => !down.includes(label)))
    previous = next
  }
  expect(down).toEqual(expectedLabels(messages))
})

test('a jump far away shows messages, not an empty screen', async () => {
  const { box, frame, settle } = await open(Array.from({ length: 400 }, (_, index) => createMessage(index)))
  for (const share of [0, 0.5, 0.2, 0.9, 0.05]) {
    await act(async () => box.scrollTo(Math.round((box.scrollHeight - box.viewport.height) * share)))
    await settle()
    expect(labels(frame()).length).toBeGreaterThan(5)
  }
  await act(async () => box.scrollTo(0))
  await settle()
  expect(labels(frame())[0]).toBe('m0.0')
  await act(async () => box.scrollTo(box.scrollHeight))
  await settle()
  expect(labels(frame()).at(-1)).toBe(expectedLabels([createMessage(399)]).at(-1)!)
})

test('what is being read stays in place while new messages arrive', async () => {
  const { frame, scroll, update, box } = await open(Array.from({ length: 200 }, (_, index) => createMessage(index)))
  await scroll(-300)
  const reading = frame()
  for (let index = 200; index < 240; index += 1) await update((current) => [...current, createMessage(index)])
  expect(frame()).toEqual(reading)
  expect(box.getChildrenCount()).toBeLessThan(60)
})

test('follows the end while an answer grows', async () => {
  const { frame, update, box } = await open(Array.from({ length: 200 }, (_, index) => createMessage(index)))
  for (let lines = 1; lines <= 60; lines += 3) {
    await update((current) => [...current.filter(({ id }) => id !== 'm900'), createMessage(900, lines)])
    expect(labels(frame()).at(-1)).toBe(`m900.${lines - 1}`)
  }
  for (let index = 901; index < 960; index += 1) {
    await update((current) => [...current, createMessage(index)])
    expect(labels(frame()).at(-1)).toBe(expectedLabels([createMessage(index)]).at(-1)!)
  }
  expect(box.getChildrenCount()).toBeLessThan(60)
})

test('a new width and a compacted conversation leave no gaps', async () => {
  const { view, frame, scroll, settle, update, box } = await open(Array.from({ length: 200 }, (_, index) => createMessage(index)))
  await scroll(-200)
  await act(async () => view.resize(50, HEIGHT))
  await settle()
  expect(labels(frame()).length).toBeGreaterThan(3)
  await act(async () => view.resize(WIDTH, HEIGHT))
  await settle()
  await scroll(-200)
  await update((current) => current.slice(-20))
  expect(labels(frame()).length).toBeGreaterThan(3)
  await act(async () => box.scrollTo(0))
  await settle()
  expect(labels(frame())[0]).toBe('m180.0')
})

test('a message that was opened is still open after it was out of view', async () => {
  const long: ConversationMessage = {
    id: 'long', role: 'user', timestamp: '2026-04-01T12:00:00.000Z',
    content: Array.from({ length: 20 }, (_, line) => `log ${line}`).join('\n'),
  }
  const { view, frame, settle, box } = await open([long, ...Array.from({ length: 100 }, (_, index) => createMessage(index))])
  await act(async () => box.scrollTo(0))
  await settle()
  const row = frame().findIndex((line) => line.includes('more lines'))
  expect(row).toBeGreaterThan(0)
  await act(async () => { await view.mockMouse.click(8, row) })
  await settle()
  expect(frame().join('\n')).toContain('log 15')
  await act(async () => box.scrollTo(box.scrollHeight))
  await settle()
  await act(async () => box.scrollTo(0))
  await settle()
  expect(frame().join('\n')).toContain('log 15')
})

test('selected text stays complete while scrolling away from it', async () => {
  const { view, settle, scroll, update, box } = await open(Array.from({ length: 200 }, (_, index) => createMessage(index)))
  await act(async () => { await view.mockMouse.drag(4, 2, 30, HEIGHT - 3) })
  await settle()
  const selected = view.renderer.getSelection()?.getSelectedText()
  expect(selected).toContain('m19')
  for (let count = 0; count < 8; count += 1) await scroll(-40)
  expect(view.renderer.getSelection()?.getSelectedText()).toBe(selected)

  // But a selection someone forgot about does not keep everything that comes after it.
  await act(async () => box.scrollTo(box.scrollHeight))
  await settle()
  for (let batch = 1; batch <= 20; batch += 1) {
    await update((current) => [...current, ...Array.from({ length: 25 }, (_, index) => createMessage(batch * 1_000 + index))])
  }
  expect(box.getChildrenCount()).toBeLessThan(320)
})

test('releases what it no longer shows', async () => {
  const { view, box, scroll } = await open(Array.from({ length: 300 }, (_, index) => createMessage(index)))
  const count = (node: Renderable): number => node.getChildren().reduce((sum, child) => sum + count(child), 1)
  const before = count(view.renderer.root)
  for (let page = 0; page < 60; page += 1) await scroll(-20)
  expect(box.getChildrenCount()).toBeLessThan(60)
  expect(count(view.renderer.root)).toBeLessThan(before * 3)
})
