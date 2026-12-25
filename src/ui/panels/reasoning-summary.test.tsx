import { expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import { act, createRef } from 'react'
import type { ScrollBoxRenderable } from '@opentui/core'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { ConversationPanel } from './ConversationPanel'

async function renderSummary(summary: string, width = 92, reasoningTokens?: number) {
  const message: ConversationMessage = {
    id: 'summary',
    role: 'assistant',
    timestamp: '2026-04-01T12:00:00.000Z',
    content: `Reasoning:\n${summary}\n\nFinal answer.`,
    metadata: { reasoningText: summary, reasoningDurationMs: 2, reasoningTokens },
  }
  const view = await testRender(
    <ConversationPanel showThinking messages={[message]} scrollboxRef={createRef<ScrollBoxRenderable>()} />,
    { width, height: 18 },
  )
  await act(async () => {
    await view.renderOnce()
  })
  return view
}

test('short summaries are immediately readable in one row without a border or a misleading timer', async () => {
  const view = await renderSummary('**Checking default branch**')
  try {
    const frame = view.captureCharFrame()
    const rows = frame
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    expect(rows).toEqual(['Reasoning summary · Checking default branch', 'Final answer.'])
  } finally {
    view.renderer.destroy()
  }
})

test('shows the provider count separately from a short summary', async () => {
  const view = await renderSummary('**Checking default branch**', 92, 235)
  try {
    expect(view.captureCharFrame()).toContain('Summary · Checking default branch · 235 reasoning tokens')
  } finally {
    view.renderer.destroy()
  }
})

test('multi-paragraph summaries expand independently of the answer on narrow terminals', async () => {
  const view = await renderSummary('**Branch check**\n\nThe default is main.\n\nOne pending commit.', 48)
  try {
    const rows = view.captureCharFrame().split('\n')
    const y = rows.findIndex((line) => line.includes('Reasoning summary'))
    expect(y).toBeGreaterThanOrEqual(0)
    const x = rows[y]!.indexOf('Reasoning summary')
    const toggle = async () => {
      await act(async () => {
        await view.mockMouse.click(x, y)
      })
      await act(async () => {
        await view.renderOnce()
      })
      return view.captureCharFrame()
    }
    expect(rows[y]).toContain('Branch check')
    expect(view.captureCharFrame()).not.toContain('The default is main.')
    expect(view.captureCharFrame()).toContain('Final answer.')
    const expanded = await toggle()
    expect(expanded).toContain('The default is main.')
    expect(expanded).toContain('One pending commit.')
    expect(expanded).toContain('Final answer.')
    expect(expanded).not.toContain('▌')
    expect(await toggle()).not.toContain('One pending commit.')
  } finally {
    view.renderer.destroy()
  }
})
