import { expect, test } from 'bun:test'
import { createMockKeys } from '@opentui/core/testing'
import { testRender } from '@opentui/react/test-utils'
import { act, useState } from 'react'

import { countSteerableEntries } from '../../conversation/steering'
import {
  useInteractiveController,
  type UseInteractiveControllerResult,
} from '../../lib/interactive/controller'
import { PendingPrompts } from './PendingPrompts'

test('a message is visible during a running tool, editable, and removed when the next step takes it', async () => {
  let controller!: UseInteractiveControllerResult
  function Harness() {
    const [draft, setDraft] = useState('')
    controller = useInteractiveController({
      inputValue: draft,
      setInputValue: setDraft,
      messages: [],
      setMessages: () => {},
      isRunning: true,
      performSubmit: async () => {
        throw new Error('Unexpected second turn')
      },
    })
    return (
      <box flexDirection="column">
        <text content="Running sleep 120" />
        <PendingPrompts
          prompts={controller.followUpQueue}
          steeringCount={countSteerableEntries(controller.followUpQueue)}
          terminalHeight={24}
          terminalWidth={72}
          canEdit={!draft}
        />
        <text content={`› ${draft}`} />
      </box>
    )
  }

  const view = await testRender(<Harness />, { width: 72, height: 24 })
  const frame = async () => {
    await act(async () => {
      await view.renderOnce()
    })
    return view.captureCharFrame().trim()
  }
  try {
    await act(async () => {
      expect(await controller.handleSubmit('Check the logs too')).toBe('queued')
    })
    expect(await frame()).toMatch(/Running sleep 120\s+Next step · Check the logs too +↑ edit\s+›$/)

    await act(async () => {
      await createMockKeys(view.renderer).pressKeys(['ARROW_UP'], 0)
    })
    expect(await frame()).toMatch(/Running sleep 120\s+› Check the logs too$/)

    const image = { id: '1', data: 'private', name: 'log.png', size: 7, mediaType: 'image/png' }
    await act(async () => {
      await controller.handleSubmit('Check the build logs')
      await controller.handleSubmit('', { attachments: [image] })
      await controller.handleSubmit('Compare the errors')
    })
    expect(await frame()).toMatch(
      /Next step · Check the build logs\s+Queued +· \[log.png\]\s+Queued +· Compare the errors/,
    )
    await act(async () => {
      expect(controller.drainSteerable()).toEqual(['Check the build logs'])
    })
    const remaining = await frame()
    expect(remaining).not.toContain('Check the build logs')
    expect(remaining).toContain('Compare the errors')
    await act(async () => {
      expect(controller.drainFollowUp()?.attachments).toEqual([image])
      expect(controller.drainFollowUp()?.value).toBe('Compare the errors')
    })
    expect(await frame()).toMatch(/Running sleep 120\s+›$/)
  } finally {
    view.renderer.destroy()
  }
})

test('a short terminal keeps the latest message to one row even for a large multiline paste', async () => {
  const prompts = ['older', 'new\ntext ' + '界'.repeat(3000)].map((value) => ({ value, attachments: [] }))
  const view = await testRender(
    <box flexDirection="column">
      <PendingPrompts prompts={prompts} steeringCount={1} terminalHeight={10} terminalWidth={36} canEdit />
      <text content="Composer" />
    </box>,
    { width: 36, height: 10 },
  )
  try {
    await act(async () => {
      await view.renderOnce()
    })
    const lines = view.captureCharFrame().trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/^Queued +· new text/)
    expect(lines[1]?.trim()).toBe('Composer')
  } finally {
    view.renderer.destroy()
  }
})
