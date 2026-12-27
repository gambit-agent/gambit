import { expect, test } from 'bun:test'

import { countSteerableEntries, isSteerable, SteeringBridge } from './steering'

test('entries with attachments are not steerable', () => {
  expect(isSteerable({ value: 'check the other file too' })).toBe(true)
  expect(isSteerable({ value: 'look at this', attachments: [] })).toBe(true)
  // Injection appends plain text, so steering this one would drop the image.
  expect(
    isSteerable({
      value: 'look at this',
      attachments: [{ mediaType: 'image/png', data: 'abc' } as never],
    }),
  ).toBe(false)
  expect(isSteerable({ value: '   ' })).toBe(false)
})

test('commands wait for the turn to end instead of reaching the model as words', () => {
  for (const value of ['/goal ship it', '/swarm find the bug', '/review fix', '!npm test', '# always use tabs', '  /model']) {
    expect(isSteerable({ value })).toBe(false)
  }
  for (const value of ['use and/or here', 'what about item #3?', 'wait!', '@reviewer check it', '@src/a.ts is wrong']) {
    expect(isSteerable({ value })).toBe(true)
  }
  // Nothing overtakes a command typed before it.
  expect(countSteerableEntries([{ value: 'one' }, { value: '/goal x' }, { value: 'two' }])).toBe(1)
})

test('counting stops at the first entry that cannot be steered', () => {
  const withImage = { value: 'and this', attachments: [{ mediaType: 'image/png', data: 'x' } as never] }

  expect(countSteerableEntries([{ value: 'one' }, { value: 'two' }])).toBe(2)
  // 'three' must not jump ahead of the image entry the user typed before it.
  expect(countSteerableEntries([{ value: 'one' }, withImage, { value: 'three' }])).toBe(1)
  expect(countSteerableEntries([withImage, { value: 'one' }])).toBe(0)
  expect(countSteerableEntries([])).toBe(0)
})

test('an unconnected bridge pulls nothing', () => {
  const bridge = new SteeringBridge()

  expect(bridge.isConnected).toBe(false)
  expect(bridge.pull()).toEqual([])
})

test('a connected bridge pulls trimmed, non-empty text', () => {
  const bridge = new SteeringBridge()
  bridge.setSource(() => ['  actually use grep  ', '', '   ', 'and skip the tests'])

  expect(bridge.isConnected).toBe(true)
  expect(bridge.pull()).toEqual(['actually use grep', 'and skip the tests'])

  bridge.setSource(null)
  expect(bridge.pull()).toEqual([])
})

test('a throwing source never takes down the running turn', () => {
  const bridge = new SteeringBridge()
  bridge.setSource(() => {
    throw new Error('composer unmounted mid-turn')
  })

  expect(bridge.pull()).toEqual([])
})

test('a queued message interrupts once, whether it came before or during the wait', async () => {
  const bridge = new SteeringBridge()
  let heard = 0
  const listen = () => bridge.onInterrupt(() => { heard += 1 })

  const stop = listen()
  await Bun.sleep(0)
  expect(heard).toBe(0)
  bridge.notifyQueued()
  expect(heard).toBe(1)
  stop()

  // Typed while the model was still writing its next call: every wait of that step hears it.
  listen()()
  const stops = [listen(), listen()]
  await Bun.sleep(0)
  expect(heard).toBe(3)
  for (const stopOne of stops) stopOne()

  // The turn has looked. A message it could not take must not end every later wait.
  bridge.pull()
  listen()
  await Bun.sleep(0)
  expect(heard).toBe(3)
})
