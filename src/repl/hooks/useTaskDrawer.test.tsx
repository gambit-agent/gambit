import { expect, test } from 'bun:test'
import { act, useState } from 'react'
import { testRender } from '@opentui/react/test-utils'

import type { ConversationMessage } from '../../conversation/conversation-types'
import type { TaskRecord } from '../../tasks/task-types'
import { useTaskDrawer, type TaskDrawerControls } from './useTaskDrawer'

interface DrawerProps {
  tasks: TaskRecord[]
  conversation: {
    conversationId: string
    messages: ConversationMessage[]
    status: string
  }
}

function task(id: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id,
    kind: 'agent',
    title: `Agent · ${id}`,
    status: 'running',
    background: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

async function mountDrawer(initial: DrawerProps) {
  const state: {
    controls: TaskDrawerControls | null
    update: (props: DrawerProps) => void
  } = { controls: null, update: () => {} }

  function Harness() {
    const [props, setProps] = useState(initial)
    state.update = setProps
    state.controls = useTaskDrawer({
      sessionTasks: props.tasks,
      conversation: props.conversation,
      runtime: {
        conversationStore: { setError: () => {} },
        taskRuntime: { cancelTask: async () => {} },
      } as never,
      renderer: {} as never,
    })
    return <text>drawer harness</text>
  }

  const setup = await testRender(<Harness />, { width: 80, height: 10 })
  const controls = () => state.controls!
  const actRun = async (fn: () => void) => {
    await act(async () => {
      fn()
    })
  }
  return {
    setup,
    controls,
    actRun,
    update: (props: DrawerProps) => state.update(props),
  }
}

test('Enter opens the highlighted agent and the switcher jumps to a run or back to Main', async () => {
  const swarmMessage: ConversationMessage = {
    id: 'swarm-1',
    role: 'user',
    content: '/swarm fix parser',
    timestamp: '2026-01-01T00:00:00.000Z',
    metadata: { sessionRun: { kind: 'swarm', title: 'fix parser' } },
  }
  const { setup, controls, actRun } = await mountDrawer({
    tasks: [task('a'), task('b', { status: 'completed', title: 'Agent · b' })],
    conversation: { conversationId: 'c1', messages: [swarmMessage], status: 'idle' },
  })

  try {
    await actRun(() => controls().setOpen(true))
    expect(controls().rows.map((row) => row.id)).toEqual(['run:swarm-1', 'task:a', 'task:b'])

    await actRun(() => controls().moveSelection(1))
    expect(controls().rows[controls().selectedIndex]?.id).toBe('task:a')

    await actRun(() => controls().openSelected())
    expect(controls().isOpen).toBe(false)
    expect(controls().zoom?.id).toBe('task:a')

    await actRun(() => controls().setOpen(true))
    expect(controls().rows.map((row) => row.id)).toEqual([
      'main',
      'run:swarm-1',
      'task:a',
      'task:b',
    ])

    await actRun(() => controls().moveSelection(-1))
    expect(controls().rows[controls().selectedIndex]?.id).toBe('run:swarm-1')
    await actRun(() => controls().openSelected())
    expect(controls().zoom?.id).toBe('run:swarm-1')

    await actRun(() => controls().setOpen(true))
    await actRun(() => controls().moveSelection(-1))
    expect(controls().rows[controls().selectedIndex]?.id).toBe('main')
    await actRun(() => controls().openSelected())
    expect(controls().zoom).toBeNull()
  } finally {
    setup.renderer.destroy()
  }
})

test('selection stays on the same task when rows reorder, and a new conversation clears zoom', async () => {
  const agents = Array.from({ length: 10 }, (_, index) => task(`a${index}`, { status: 'completed' }))
  const { setup, controls, actRun, update } = await mountDrawer({
    tasks: agents,
    conversation: { conversationId: 'c1', messages: [], status: 'idle' },
  })

  try {
    await actRun(() => controls().setOpen(true))
    expect(controls().rows).toHaveLength(10)
    await actRun(() => controls().moveSelection(4))
    expect(controls().rows[controls().selectedIndex]?.id).toBe('task:a4')

    await actRun(() => controls().openSelected())
    expect(controls().zoom?.id).toBe('task:a4')

    await actRun(() =>
      update({
        tasks: [task('new'), ...agents],
        conversation: { conversationId: 'c1', messages: [], status: 'idle' },
      }),
    )
    expect(controls().zoom?.id).toBe('task:a4')

    await actRun(() => controls().setOpen(true))
    expect(controls().rows[controls().selectedIndex]?.id).toBe('task:a4')

    await actRun(() =>
      update({
        tasks: agents,
        conversation: { conversationId: 'c2', messages: [], status: 'idle' },
      }),
    )
    expect(controls().zoom).toBeNull()
    expect(controls().isOpen).toBe(false)
  } finally {
    setup.renderer.destroy()
  }
})
