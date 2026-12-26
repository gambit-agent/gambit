import { expect, test } from 'bun:test'
import { act } from 'react'
import { testRender } from '@opentui/react/test-utils'

import { AgentMessageInput } from './AgentMessageInput'

async function mount(onSend: (message: string) => Promise<string>, draft = '') {
  const drafts: string[] = []
  const setup = await testRender(
    <AgentMessageInput
      working
      focused
      keyBindings={[{ name: 'return', action: 'submit' }]}
      draft={draft}
      onDraftChange={(value) => drafts.push(value)}
      onSend={onSend}
    />,
    { width: 60, height: 4 },
  )
  const frame = async () => {
    await act(async () => {
      await Bun.sleep(20)
      await setup.renderOnce()
    })
    return setup.captureCharFrame()
  }
  const type = async (value: string) => act(async () => { await setup.mockInput.typeText(value) })
  const enter = async () => act(async () => { setup.mockInput.pressEnter() })
  return { setup, drafts, frame, type, enter }
}

test('sends what was typed, says so, and ignores an empty line', async () => {
  const sent: string[] = []
  const { setup, drafts, frame, type, enter } = await mount(async (message) => {
    sent.push(message)
    return 'Sent. The agent reads it now.'
  })
  await enter()
  expect(sent).toEqual([])
  await type('use tabs')
  expect(drafts.at(-1)).toBe('use tabs')
  await enter()
  expect(await frame()).toContain('Sent. The agent reads it now.')
  expect(sent).toEqual(['use tabs'])
  expect(await frame()).toContain('Message this agent')
  setup.renderer.destroy()
})

test('a message that could not be sent is given back', async () => {
  const { setup, frame, enter } = await mount(async () => {
    throw new Error('running in another Gambit window')
  }, 'use tabs')
  await enter()
  const shown = await frame()
  expect(shown).toContain('running in another Gambit window')
  expect(shown).toContain('› use tabs')
  setup.renderer.destroy()
})
