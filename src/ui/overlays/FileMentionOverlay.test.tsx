import { expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'

import { FileMentionOverlay } from './FileMentionOverlay'

test('agents are told apart from files, and long descriptions stay on one line', async () => {
  const setup = await testRender(
    <FileMentionOverlay
      isOpen
      query="re"
      selectedIndex={0}
      results={[
        { kind: 'agent', label: 'reviewer', insertText: 'reviewer', description: `Reviews diffs ${'and more '.repeat(30)}` },
        { kind: 'file', label: 'README.md', insertText: 'README.md' },
      ]}
    />,
    { width: 60, height: 8 },
  )
  await setup.renderOnce()
  const lines = setup.captureCharFrame().split('\n').map((line) => line.trim())
  expect(lines.slice(0, 3)).toEqual([
    '@re — 1 agent, 1 file',
    expect.stringMatching(/^reviewer {2}agent · Reviews diffs and more/),
    'README.md',
  ])
  setup.renderer.destroy()
})
