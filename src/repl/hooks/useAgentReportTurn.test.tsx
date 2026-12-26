import { expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import { act, useState } from 'react'

import { AgentReports } from '../../conversation/agent-reports'
import { useAgentReportTurn } from './useAgentReportTurn'

async function mount(continueConversation: () => Promise<boolean>) {
  const reports = new AgentReports()
  let setReady: (ready: boolean) => void = () => {}
  function Harness({ initial }: { initial: boolean }) {
    const [ready, update] = useState(initial)
    setReady = update
    useAgentReportTurn({ reports, ready, continueConversation })
    return <text>harness</text>
  }
  const setup = await testRender(<Harness initial={false} />, { width: 20, height: 2 })
  return { reports, setup, setReady: (ready: boolean) => act(async () => setReady(ready)) }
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
