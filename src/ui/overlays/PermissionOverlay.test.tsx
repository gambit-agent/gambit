import { expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'

import { PermissionOverlay } from './PermissionOverlay'

async function render(metadata: Record<string, unknown>) {
  const setup = await testRender(
    <PermissionOverlay request={{ id: 'r', subject: 'Execute shell command: npm test', decision: 'ask', state: 'dequeued', createdAt: '', metadata }} />,
    { width: 100, height: 16 },
  )
  await setup.renderOnce()
  const frame = setup.captureCharFrame()
  setup.renderer.destroy()
  return frame
}

test('shows the exact rule that "always" would add, and only when there is one', async () => {
  expect(await render({ suggestedRule: 'Bash(npm test:*)' })).toContain('A always allow in this project: Bash(npm test:*)')
  const asked = await render({ askedBecause: 'Bash(npm:*)' })
  expect(asked).toContain('Asked because of your rules: Bash(npm:*)')
  expect(asked).not.toContain('always allow')
})
