import { expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import path from 'node:path'
import { act } from 'react'

import { WorkspaceTrustPrompt, type WorkspaceTrustAnswer } from './WorkspaceTrustPrompt'

test('names the plugins that would run and takes only a deliberate answer', async () => {
  const root = path.resolve('/work/repo')
  const answers: WorkspaceTrustAnswer[] = []
  const setup = await testRender(
    <WorkspaceTrustPrompt
      root={root}
      plugins={[path.join(root, '.gambit', 'plugins', 'guard.ts')]}
      onAnswer={(answer) => answers.push(answer)}
    />,
    { width: 100, height: 30 },
  )
  try {
    await act(async () => {
      await setup.renderOnce()
    })
    const frame = setup.captureCharFrame()
    expect(frame).toContain('Do you trust this folder?')
    expect(frame).toContain('guard.ts')

    await act(async () => {
      setup.mockInput.pressEnter()
      setup.mockInput.pressKey('n')
      setup.mockInput.pressKey('y')
    })
    expect(answers).toEqual(['restricted', 'trust'])
  } finally {
    await act(async () => {
      setup.renderer.destroy()
    })
  }
})
