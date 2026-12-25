import { expect, test } from 'bun:test'
import type { ScrollBoxRenderable } from '@opentui/core'
import { testRender } from '@opentui/react/test-utils'
import { act, createRef, useState } from 'react'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { ConversationPanel } from './ConversationPanel'

test('long conversations share resize handling, reflow diagrams and release listeners on unmount', async () => {
  const messages: ConversationMessage[] = Array.from({ length: 32 }, (_, index) => ({
    id: String(index),
    role: 'assistant',
    timestamp: '2026-04-01T12:00:00.000Z',
    content: ['```mermaid', 'flowchart LR', '  A[Composer] --> B[Runner]', '```'].join('\n'),
  }))
  const scrollboxRef = createRef<ScrollBoxRenderable>()
  let show: (count: number) => void
  function Harness() {
    const [count, setCount] = useState(0)
    show = setCount
    return count ? (
      <ConversationPanel messages={messages.slice(0, count)} scrollboxRef={scrollboxRef} />
    ) : null
  }
  const view = await testRender(<Harness />, { width: 90, height: 22 })
  const countListeners = () => view.renderer.listenerCount('resize')
  const renderMessages = async (count: number) => {
    await act(async () => {
      show(count)
    })
    await act(async () => {
      await view.renderOnce()
    })
  }
  try {
    const baseline = countListeners()
    await renderMessages(1)
    const oneMessage = countListeners()
    await renderMessages(messages.length)
    expect(countListeners()).toBe(oneMessage)
    expect(oneMessage).toBeLessThanOrEqual(baseline + 1)
    expect(view.captureCharFrame()).toContain('▶')

    await act(async () => {
      view.resize(23, 22)
    })
    await act(async () => {
      await view.renderOnce()
    })
    expect(view.captureCharFrame()).toContain('flowchart')
    await renderMessages(1)
    expect(countListeners()).toBe(oneMessage)
    await act(async () => {
      view.resize(90, 22)
    })
    await act(async () => {
      await view.renderOnce()
    })
    expect(view.captureCharFrame()).toContain('▶')

    await renderMessages(0)
    expect(countListeners()).toBe(baseline)
    await renderMessages(messages.length)
    expect(countListeners()).toBe(oneMessage)
    await renderMessages(0)
    expect(countListeners()).toBe(baseline)
  } finally {
    view.renderer.destroy()
  }
})
