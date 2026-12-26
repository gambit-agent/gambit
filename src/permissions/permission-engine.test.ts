import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'

import { PermissionEngine } from './permission-engine'

let dataHome = ''
beforeEach(async () => {
  dataHome = await mkdtemp(path.join(os.tmpdir(), 'gambit-permission-engine-'))
  setUserGambitDirectoryForTesting(dataHome)
})
afterEach(async () => {
  setUserGambitDirectoryForTesting(null)
  await rm(dataHome, { recursive: true, force: true })
})

async function untilActive(engine: PermissionEngine) {
  while (!engine.getSnapshot().activeRequest) await Bun.sleep(1)
  return engine.getSnapshot().activeRequest!
}

test('approvals raised in one window never surface in another', async () => {
  const first = new PermissionEngine()
  const second = new PermissionEngine()
  const firstAnswer = first.request({ toolId: 'bash', subject: 'first' })
  const firstRequest = await untilActive(first)

  await second.initialize()
  expect(second.getSnapshot().requests).toEqual([])

  const secondAnswer = second.request({ toolId: 'bash', subject: 'second' })
  const secondRequest = await untilActive(second)
  expect(secondRequest.subject).toBe('second')
  await second.resolve(secondRequest.id, 'deny')
  await first.resolve(firstRequest.id, 'allow')
  expect(await secondAnswer).toBe('deny')
  expect(await firstAnswer).toBe('allow')
})

test('returns a stable snapshot object until state changes', () => {
  const engine = new PermissionEngine()

  const initialSnapshot = engine.getSnapshot()
  expect(engine.getSnapshot()).toBe(initialSnapshot)

  engine.setMode('Plan')

  const updatedSnapshot = engine.getSnapshot()
  expect(updatedSnapshot).not.toBe(initialSnapshot)
  expect(engine.getSnapshot()).toBe(updatedSnapshot)
})

test('delegates interactive decisions to an external permission handler', async () => {
  const requests: string[] = []
  const engine = new PermissionEngine(async (input) => {
    requests.push(input.toolId)
    return 'allow'
  })
  await engine.initialize()

  await expect(engine.request({ toolId: 'bash', subject: 'Run tests' })).resolves.toBe('allow')
  expect(requests).toEqual(['bash'])

  await expect(engine.request({ toolId: 'read', subject: 'Read a file' })).resolves.toBe('allow')
  expect(requests).toEqual(['bash'])
})
