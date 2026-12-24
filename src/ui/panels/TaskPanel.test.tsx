import { expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import { act } from 'react'

import { fakeTask } from '../../tools/test-fixtures'
import { TaskPanel } from './TaskPanel'

test('the activity shortcut and queued count fit the reserved footer width', async () => {
  const tasks = Array.from({ length: 20 }, (_, index) =>
    fakeTask({ id: String(index), status: index < 4 ? 'running' : 'pending' }),
  )
  const view = await testRender(<TaskPanel tasks={tasks} />, {
    width: 36,
    height: 1,
  })
  try {
    await act(async () => {
      await view.renderOnce()
    })
    expect(view.captureCharFrame()).toContain('4 running · 16 queued (Ctrl+B)')
  } finally {
    view.renderer.destroy()
  }
})
