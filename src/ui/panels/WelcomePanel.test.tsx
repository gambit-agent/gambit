import { afterEach, expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import { act } from 'react'

import { WelcomePanel } from './WelcomePanel'

let view: Awaited<ReturnType<typeof testRender>>

afterEach(async () => {
  await act(async () => {
    view.renderer.destroy()
  })
})

const start = async (isAnimated: boolean) => {
  view = await testRender(<WelcomePanel model="x/model" isAnimated={isAnimated} />, { width: 150, height: 40 })
  await act(async () => {
    await view.renderOnce()
  })
}
/** Frames drawn without anything asking for them. */
const countFrames = async () => {
  const before = view.renderer.frameId
  await Bun.sleep(450)
  while (view.renderer.getSchedulerState().isRendering) await Bun.sleep(1)
  return view.renderer.frameId - before
}

test('the picture moves while the terminal has the focus', async () => {
  await start(true)
  expect(await countFrames()).toBeGreaterThanOrEqual(2)
  view.renderer.emit('blur')
  await countFrames()
  expect(await countFrames()).toBe(0)
  view.renderer.emit('focus')
  expect(await countFrames()).toBeGreaterThanOrEqual(2)
  expect(view.captureCharFrame()).toContain('attach a file, or delegate to an agent')
})

test('without animations it is there, but stands still', async () => {
  await start(false)
  await countFrames()
  const frame = view.captureCharFrame()
  expect(frame).toMatch(/[\u2801-\u28ff]{8}/)
  view.renderer.emit('blur')
  view.renderer.emit('focus')
  await countFrames()
  expect(await countFrames()).toBe(0)
  expect(view.captureCharFrame()).toBe(frame)
})
