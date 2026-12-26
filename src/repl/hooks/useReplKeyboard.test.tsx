import { expect, test } from 'bun:test'
import type { ScrollBoxRenderable } from '@opentui/core'
import { act } from 'react'
import { testRender } from '@opentui/react/test-utils'

import type { ConversationMessage } from '../../conversation/conversation-types'
import type { TaskRecord } from '../../tasks/task-types'
import { useReplKeyboard } from './useReplKeyboard'
import { useTaskDrawer, type TaskDrawerControls } from './useTaskDrawer'

type ReplKeyboardOptions = Parameters<typeof useReplKeyboard>[0]

const zoomTarget: NonNullable<ReplKeyboardOptions['taskDrawer']['zoom']> = {
  id: 'task:a',
  kind: 'task',
  activity: {
    group: 'active',
    task: {
      id: 'a',
      kind: 'agent',
      title: 'Agent · a',
      status: 'running',
      background: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  },
}

function fakeScrollBox() {
  const calls: number[] = []
  return {
    calls,
    box: {
      viewport: { height: 10 },
      scrollHeight: 100,
      scrollTop: 50,
      scrollTo: (position: number) => {
        calls.push(position)
      },
    } as unknown as ScrollBoxRenderable,
  }
}

function makeOptions(overrides: Partial<ReplKeyboardOptions> = {}): ReplKeyboardOptions {
  const noop = () => {}
  return {
    viewerOpen: false,
    openChanges: noop,
    openAttachments: noop,
    toggleSidebar: noop,
    runtime: {
      conversationStore: { setError: noop },
      permissionEngine: {
        resolve: async () => {},
        cycleMode: () => 'Normal',
      },
    } as never,
    scrollboxRef: { current: null },
    zoomScrollboxRef: { current: null },
    planScrollboxRef: { current: null },
    conversation: { error: null, initialized: true },
    permissionSnapshot: { activeRequest: null },
    questionSnapshot: { activeRequest: null },
    questionController: { handleKey: () => false },
    modelPickerState: { isOpen: false, mode: 'list' },
    openModelPicker: noop,
    closeModelPicker: noop,
    moveModelSelection: noop,
    moveModelReasoningEffort: noop,
    moveModelProviderSelection: noop,
    applyModelOptionsSelection: noop,
    sessionPickerState: {
      isOpen: false,
      filterValue: '',
      selectedIndex: 0,
      sessions: [],
      fetchState: 'idle',
      fetchError: null,
    },
    dismissSessionPicker: noop,
    startFreshConversation: async () => {},
    moveSessionSelection: noop,
    mcpOverlayOpen: false,
    setMcpOverlayOpen: noop,
    transcriptMode: false,
    setTranscriptMode: noop,
    toggleTheme: noop,
    setPermissionExplainOpen: noop,
    taskDrawer: {
      isOpen: false,
      zoom: null,
      searchActive: false,
      detailFocused: false,
      close: noop,
      setOpen: noop,
      openSelected: noop,
      returnToMain: noop,
      moveSelection: noop,
      selectFirst: noop,
      selectLast: noop,
      cycleFilter: noop,
      openSearch: noop,
      closeSearch: noop,
      setDetailFocused: noop,
      toggleOutputExpanded: noop,
      copySelectedPath: noop,
      killSelected: noop,
    },
    ...overrides,
  }
}

function Harness({ options }: { options: ReplKeyboardOptions }) {
  useReplKeyboard(options)
  return <text>keyboard harness</text>
}

async function pressEscape(setup: Awaited<ReturnType<typeof testRender>>) {
  await act(async () => {
    setup.mockInput.pressEscape()
    // A lone ESC is flushed by the input parser once no sequence follows.
    await Bun.sleep(60)
  })
}

test('Enter in the Activity drawer opens the highlighted session and Escape or Ctrl+B closes it', async () => {
  const calls = { openSelected: 0, close: 0 }
  const options = makeOptions({
    taskDrawer: {
      ...makeOptions().taskDrawer,
      isOpen: true,
      openSelected: () => {
        calls.openSelected += 1
      },
      close: () => {
        calls.close += 1
      },
    },
  })
  const setup = await testRender(<Harness options={options} />, { width: 80, height: 12 })
  try {
    await act(async () => {
      setup.mockInput.pressEnter()
    })
    expect(calls.openSelected).toBe(1)

    await pressEscape(setup)
    expect(calls.close).toBe(1)

    await act(async () => {
      setup.mockInput.pressKey('b', { ctrl: true })
    })
    expect(calls.close).toBe(2)
  } finally {
    setup.renderer.destroy()
  }
})

test('a zoomed session returns to Main on Escape, reopens the switcher on Ctrl+B, and scrolls its own transcript', async () => {
  const calls = { returnToMain: 0, setOpen: [] as boolean[], openSelected: 0 }
  const main = fakeScrollBox()
  const zoom = fakeScrollBox()
  const options = makeOptions({
    scrollboxRef: { current: main.box },
    zoomScrollboxRef: { current: zoom.box },
    taskDrawer: {
      ...makeOptions().taskDrawer,
      zoom: zoomTarget,
      returnToMain: () => {
        calls.returnToMain += 1
      },
      setOpen: (open: boolean) => {
        calls.setOpen.push(open)
      },
      openSelected: () => {
        calls.openSelected += 1
      },
    },
  })
  const setup = await testRender(<Harness options={options} />, { width: 80, height: 12 })
  try {
    await pressEscape(setup)
    expect(calls.returnToMain).toBe(1)

    await act(async () => {
      setup.mockInput.pressKey('b', { ctrl: true })
    })
    expect(calls.setOpen).toEqual([true])

    await act(async () => {
      setup.mockInput.pressKey('HOME', { ctrl: true })
    })
    expect(zoom.calls).toEqual([0])
    expect(main.calls).toEqual([])

    await act(async () => {
      setup.mockInput.pressEnter()
    })
    expect(calls.openSelected).toBe(0)
  } finally {
    setup.renderer.destroy()
  }
})

test('Escape closes the switcher first and only a second Escape returns to Main', async () => {
  const calls = { close: 0, returnToMain: 0 }
  const options = makeOptions({
    taskDrawer: {
      ...makeOptions().taskDrawer,
      isOpen: true,
      zoom: zoomTarget,
      close: () => {
        calls.close += 1
      },
      returnToMain: () => {
        calls.returnToMain += 1
      },
    },
  })
  const setup = await testRender(<Harness options={options} />, { width: 80, height: 12 })
  try {
    await pressEscape(setup)
    expect(calls.close).toBe(1)
    expect(calls.returnToMain).toBe(0)
  } finally {
    setup.renderer.destroy()
  }
})

test('a zoomed view swallows submission, interruption and transcript toggles', async () => {
  const calls = { setTranscriptMode: 0, toggleTheme: 0, openModelPicker: 0, kill: 0 }
  const options = makeOptions({
    transcriptMode: true,
    setTranscriptMode: () => {
      calls.setTranscriptMode += 1
    },
    toggleTheme: () => {
      calls.toggleTheme += 1
    },
    openModelPicker: () => {
      calls.openModelPicker += 1
    },
    taskDrawer: {
      ...makeOptions().taskDrawer,
      zoom: zoomTarget,
      killSelected: () => {
        calls.kill += 1
      },
    },
  })
  const setup = await testRender(<Harness options={options} />, { width: 80, height: 12 })
  try {
    await act(async () => {
      setup.mockInput.pressKey('c', { ctrl: true })
      setup.mockInput.pressKey('o', { ctrl: true })
      setup.mockInput.pressKey('t', { ctrl: true })
      setup.mockInput.pressEnter()
      setup.mockInput.pressKey('x')
    })
    expect(calls).toEqual({
      setTranscriptMode: 0,
      toggleTheme: 1,
      openModelPicker: 0,
      kill: 0,
    })
  } finally {
    setup.renderer.destroy()
  }
})

test('question prompts keep the keyboard while a session is zoomed in', async () => {
  const handled: string[] = []
  let returned = 0
  const options = makeOptions({
    questionSnapshot: { activeRequest: { id: 'question-1' } },
    questionController: {
      handleKey: (key) => {
        handled.push(key.name)
        return true
      },
    },
    taskDrawer: {
      ...makeOptions().taskDrawer,
      zoom: zoomTarget,
      returnToMain: () => {
        returned += 1
      },
    },
  })
  const setup = await testRender(<Harness options={options} />, { width: 80, height: 12 })
  try {
    await act(async () => {
      setup.mockInput.pressArrow('down')
    })
    expect(handled).toEqual(['down'])
    expect(returned).toBe(0)
  } finally {
    setup.renderer.destroy()
  }
})

test('permission prompts still resolve while a session is zoomed in', async () => {
  const decisions: string[] = []
  let returned = 0
  const options = makeOptions({
    permissionSnapshot: { activeRequest: { id: 'perm-1' } },
    runtime: {
      conversationStore: { setError: () => {} },
      permissionEngine: {
        resolve: async (_id: string, decision: string) => {
          decisions.push(decision)
        },
        cycleMode: () => 'Normal',
      },
    } as never,
    taskDrawer: {
      ...makeOptions().taskDrawer,
      zoom: zoomTarget,
      returnToMain: () => {
        returned += 1
      },
    },
  })
  const setup = await testRender(<Harness options={options} />, { width: 80, height: 12 })
  try {
    await act(async () => {
      setup.mockInput.pressKey('y')
    })
    expect(decisions).toEqual(['allow'])

    await pressEscape(setup)
    expect(decisions).toEqual(['allow', 'deny'])
    expect(returned).toBe(0)
  } finally {
    setup.renderer.destroy()
  }
})

test('Escape unwinds the real drawer switcher before the zoomed session', async () => {
  const state: { drawer: TaskDrawerControls | null } = { drawer: null }
  const messages: ConversationMessage[] = [
    {
      id: 'goal-1',
      role: 'user',
      content: 'Goal: fix the parser',
      timestamp: '2026-01-01T00:00:00.000Z',
      metadata: { sessionRun: { kind: 'goal', title: 'fix the parser' } },
    },
  ]
  const tasks: TaskRecord[] = [
    {
      id: 'agent-1',
      kind: 'agent',
      title: 'Agent · explorer',
      status: 'completed',
      background: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ]

  function DrawerHarness() {
    const drawer = useTaskDrawer({
      sessionTasks: tasks,
      conversation: { conversationId: 'c1', messages, status: 'idle' },
      runtime: {
        conversationStore: { setError: () => {} },
        taskRuntime: { cancelTask: async () => {} },
      } as never,
      renderer: {} as never,
    })
    state.drawer = drawer
    useReplKeyboard(makeOptions({ taskDrawer: drawer }))
    return <text>drawer harness</text>
  }

  const setup = await testRender(<DrawerHarness />, { width: 80, height: 12 })
  try {
    // The goal run is the first row; Enter zooms into it and closes the drawer.
    await act(async () => {
      state.drawer!.setOpen(true)
    })
    await act(async () => {
      setup.mockInput.pressEnter()
    })
    expect(state.drawer!.isOpen).toBe(false)
    expect(state.drawer!.zoom?.id).toBe('run:goal-1')

    await act(async () => {
      setup.mockInput.pressKey('b', { ctrl: true })
    })
    expect(state.drawer!.isOpen).toBe(true)

    await pressEscape(setup)
    expect(state.drawer!.isOpen).toBe(false)
    expect(state.drawer!.zoom?.id).toBe('run:goal-1')

    await pressEscape(setup)
    expect(state.drawer!.zoom).toBeNull()
  } finally {
    setup.renderer.destroy()
  }
})
