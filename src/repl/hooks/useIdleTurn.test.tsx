import { expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import { act, useState } from 'react'

import { AgentReports } from '../../conversation/agent-reports'
import { createObservableStore } from '../../lib/observable-store'
import type { LoopRunner } from '../../loops/loop-runner'
import { useIdleTurn } from './useIdleTurn'

async function mount(continueConversation: (dueLoop?: string) => Promise<boolean>) {
  const reports = new AgentReports()
  const due = createObservableStore<readonly string[]>([])
  const opened: (string | null)[] = []
  const loops = {
    getDue: due.getSnapshot, subscribe: due.subscribe,
    open: async (id: string) => void opened.push(id), close: async () => void opened.push(null),
  } as unknown as LoopRunner
  let setReady: (ready: boolean) => void = () => {}
  function Harness({ initial }: { initial: boolean }) {
    const [ready, update] = useState(initial)
    setReady = update
    useIdleTurn({ reports, loops, conversationId: 'c1', ready, continueConversation })
    return <text>harness</text>
  }
  const setup = await testRender(<Harness initial={false} />, { width: 20, height: 2 })
  return { reports, due, opened, setup, setReady: (ready: boolean) => act(async () => setReady(ready)) }
}

test('an idle conversation continues once per report, and not after an interruption', async () => {
  let turns = 0
  // Starts nothing, like a turn without a model: the report stays pending.
  const continueConversation = async () => {
    turns += 1
    return true
  }
  const { reports, setup, setReady } = await mount(continueConversation)
  await act(async () => reports.add('one'))
  expect(turns).toBe(0)
  await setReady(true)
  expect(turns).toBe(1)
  await setReady(false)
  await setReady(true)
  expect(turns).toBe(1)

  await act(async () => reports.pause())
  await act(async () => reports.add('two'))
  expect(turns).toBe(1)
  await act(async () => reports.startTurn())
  await act(async () => reports.add('three'))
  expect(turns).toBe(2)
  setup.renderer.destroy()
})

test('tries again when a local command was in the way', async () => {
  const answers = [false, true]
  let attempts = 0
  const continueConversation = async () => answers[attempts++] ?? true
  const { reports, setup, setReady } = await mount(continueConversation)
  await setReady(true)
  await act(async () => reports.add('one'))
  expect(attempts).toBe(1)
  await act(async () => Bun.sleep(600))
  expect(attempts).toBe(2)
  setup.renderer.destroy()
})

test('a due loop runs when the conversation is idle, after reports, and not after an interruption', async () => {
  const started: (string | undefined)[] = []
  const { reports, due, opened, setup, setReady } = await mount(async (dueLoop) => {
    started.push(dueLoop)
    if (dueLoop) due.setState((ids) => ids.filter((id) => id !== dueLoop))
    else reports.startTurn()
    return true
  })
  expect(opened).toEqual(['c1'])
  await act(async () => void due.setState(['a', 'b']))
  await act(async () => reports.add('one'))
  expect(started).toEqual([])
  await setReady(true)
  expect(started).toEqual([undefined, 'a', 'b'])

  await act(async () => reports.pause('interrupted'))
  await act(async () => void due.setState(['c']))
  expect(started).toHaveLength(3)
  // The user has written something, and that turn failed, as without a connection.
  await act(async () => reports.pause('failed'))
  expect(started).toEqual([undefined, 'a', 'b', 'c'])
  await act(async () => setup.renderer.destroy())
  expect(opened).toEqual(['c1', null])
})
