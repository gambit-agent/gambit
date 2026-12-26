import { expect, test } from 'bun:test'
import { createRef } from 'react'
import type { ScrollBoxRenderable } from '@opentui/core'
import { testRender } from '@opentui/react/test-utils'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { ConversationPanel } from '../../ui/panels/ConversationPanel'
import { describeNotice, ReplNotices, type ReplNoticesProps } from './ReplNotices'

async function renderBelowConversation(messageCount: number, notices: Partial<ReplNoticesProps>): Promise<string> {
  const messages = Array.from({ length: messageCount }, (_, index): ConversationMessage => ({
    id: String(index),
    role: 'user',
    content: `message ${index}`,
    timestamp: '2026-12-25T18:16:07.000Z',
  }))
  const setup = await testRender(
    <box flexDirection="column" flexGrow={1}>
      <ConversationPanel
        messages={messages}
        scrollboxRef={createRef<ScrollBoxRenderable>()}
        isLightTheme={false}
        activeThemeId="default"
        transcriptMode={false}
        showThinking={false}
      />
      <ReplNotices
        error={null}
        historySearch={{ active: false, query: '', match: null }}
        exitPending={false}
        transcriptMode={false}
        sessionInitializing={false}
        {...notices}
      />
      <box height={3} flexShrink={0}><text>composer</text></box>
    </box>,
    { width: 80, height: 24 },
  )
  try {
    await setup.renderOnce()
    await setup.renderOnce()
    return setup.captureCharFrame()
  } finally {
    setup.renderer.destroy()
  }
}

// The conversation outgrows the screen in any real session. The notice used to
// absorb the overflow and collapse to its padding, hiding the error text.
test.each([1, 60])('errors stay readable below %i message(s)', async (messageCount) => {
  const frame = await renderBelowConversation(messageCount, { error: 'ChatGPT usage limit reached.' })
  expect(frame).toContain('Error: ChatGPT usage limit reached.')
  expect(frame).toContain('Press Esc to dismiss')
  expect(frame).toContain('composer')
})

test('not everything reported is an error', () => {
  expect(describeNotice('Boom')).toEqual({ level: 'error', text: 'Boom' })
  expect(describeNotice('GambitWarning: Skipping x')).toEqual({ level: 'warning', text: 'Skipping x' })
  expect(describeNotice('Generation cancelled.').level).toBe('info')
})

test('one-line notices stay readable below a long conversation', async () => {
  const frame = await renderBelowConversation(60, { exitPending: true, transcriptMode: true })
  expect(frame).toContain('Press again to exit.')
  expect(frame).toContain('Transcript mode')
})

test('quitting says which work it stops', async () => {
  expect(await renderBelowConversation(1, { exitPending: true, runningJobs: 2 })).toContain('This stops 2 background jobs.')
  expect(await renderBelowConversation(1, { exitPending: true, runningJobs: 0 })).not.toContain('stops')
})
