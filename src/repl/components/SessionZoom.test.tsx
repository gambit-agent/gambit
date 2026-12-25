import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import type { ScrollBoxRenderable } from '@opentui/core'
import { act, useRef, useState } from 'react'
import { testRender } from '@opentui/react/test-utils'

import { appendJsonlEntries } from '../../session/jsonl'
import type { TaskRecord } from '../../tasks/task-types'
import type { ZoomTarget } from '../session-navigation'
import type { SessionRun } from '../session-runs'
import { SessionZoom } from './SessionZoom'

interface ZoomHarness {
  setTarget: (target: ZoomTarget | null) => void
  setThinking: (value: boolean) => void
}

async function render(target: ZoomTarget | null, width = 100, height = 24) {
  const harness: ZoomHarness = { setTarget: () => {}, setThinking: () => {} }

  function Harness() {
    const [current, setCurrent] = useState<ZoomTarget | null>(target)
    const [showThinking, setShowThinking] = useState(false)
    const ref = useRef<ScrollBoxRenderable | null>(null)
    harness.setTarget = setCurrent
    harness.setThinking = setShowThinking
    return (
      <SessionZoom
        target={current}
        showThinking={showThinking}
        isLightTheme={false}
        activeThemeId="default"
        scrollboxRef={ref}
        onClipboardError={() => {}}
      />
    )
  }

  const setup = await testRender(<Harness />, { width, height })
  await act(async () => {
    await setup.renderOnce()
  })
  return { setup, harness }
}

type Setup = Awaited<ReturnType<typeof render>>['setup']

async function waitForText(setup: Setup, text: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await act(async () => {
      await setup.renderOnce()
    })
    if (setup.captureCharFrame().includes(text)) return
    await act(async () => {
      await Bun.sleep(150)
    })
  }
  throw new Error(`zoom view never rendered: ${text}`)
}

async function frameAfter(setup: Setup, waitMs: number): Promise<string> {
  await act(async () => {
    await Bun.sleep(waitMs)
    await setup.renderOnce()
  })
  return setup.captureCharFrame()
}

async function agentTarget(task: TaskRecord): Promise<ZoomTarget> {
  return { id: `task:${task.id}`, kind: 'task', activity: { task, group: 'active' } }
}

test('shows a run slice with its location, status and navigation shortcuts', async () => {
  const run: SessionRun = {
    id: 'swarm-1',
    kind: 'swarm',
    title: 'fix the parser',
    running: true,
    failed: false,
    messages: [
      {
        id: 'prompt',
        role: 'user',
        content: 'fix the parser please',
        timestamp: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'steered',
        role: 'user',
        content: 'also keep the tests green',
        timestamp: '2026-01-01T00:00:00.500Z',
        metadata: { steering: true },
      },
      {
        id: 'reply',
        role: 'assistant',
        content: 'patched the loop',
        timestamp: '2026-01-01T00:00:01.000Z',
      },
    ],
  }
  const { setup } = await render({ id: 'run:swarm-1', kind: 'run', run })
  try {
    const frame = setup.captureCharFrame()
    expect(frame).toContain('Main / SWARM')
    expect(frame).toContain('fix the parser')
    expect(frame).toContain('RUNNING')
    expect(frame).toContain('run · 3 messages')
    expect(frame).toContain('fix the parser please')
    expect(frame).toContain('also keep the tests green')
    expect(frame).toContain('patched the loop')
    expect(frame).toContain('Ctrl+B')
    expect(frame).toContain('switch session')
    expect(frame).toContain('back to Main')
  } finally {
    setup.renderer.destroy()
  }
})

test('keeps the location, status and shortcuts readable on a narrow terminal', async () => {
  const run: SessionRun = {
    id: 'goal-1',
    kind: 'goal',
    title: 'ship the parser rewrite before the release cut',
    running: false,
    failed: false,
    messages: [
      { id: 'prompt', role: 'user', content: 'goal prompt', timestamp: '2026-01-01T00:00:00.000Z' },
    ],
  }
  const { setup } = await render({ id: 'run:goal-1', kind: 'run', run }, 40, 12)
  try {
    const frame = setup.captureCharFrame()
    expect(frame).toContain('Main / GOAL')
    expect(frame).toContain('COMPLETED')
    expect(frame).toContain('Ctrl+B')
    expect(frame).not.toContain('PgUp')
  } finally {
    setup.renderer.destroy()
  }
})

test('explains when an agent transcript is unavailable', async () => {
  const task: TaskRecord = {
    id: 'agent-1',
    kind: 'agent',
    title: 'Agent · trace parser',
    status: 'completed',
    background: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:04.000Z',
    metadata: { agentRole: 'explorer' },
  }
  const { setup } = await render(await agentTarget(task))
  try {
    const frame = setup.captureCharFrame()
    expect(frame).toContain('Main / AGENT')
    expect(frame).toContain('trace parser')
    expect(frame).toContain('COMPLETED')
    expect(frame).toContain('explorer')
    expect(frame).toContain('ran 4s')
    expect(frame).toContain('Agent transcript unavailable.')
  } finally {
    setup.renderer.destroy()
  }
})

test('follows a running agent transcript as new events arrive', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-zoom-'))
  const transcriptPath = join(dir, 'transcript.jsonl')
  await appendJsonlEntries(transcriptPath, [
    { type: 'user', content: 'trace the flow', timestamp: '2026-01-01T00:00:00.000Z' },
  ])
  const task: TaskRecord = {
    id: 'agent-live',
    kind: 'agent',
    title: 'Agent · trace parser',
    status: 'running',
    background: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: '2026-01-01T00:00:00.000Z',
    transcriptPath,
  }
  const { setup } = await render(await agentTarget(task))
  try {
    await waitForText(setup, 'trace the flow')
    await appendJsonlEntries(transcriptPath, [
      { type: 'assistant', content: 'found the race', timestamp: '2026-01-01T00:00:01.000Z' },
    ])
    await waitForText(setup, 'found the race')
  } finally {
    setup.renderer.destroy()
    await rm(dir, { recursive: true, force: true })
  }
})

test('waits for a transcript the agent has not written yet and stops after it finishes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-zoom-'))
  const transcriptPath = join(dir, 'transcript.jsonl')
  const running: TaskRecord = {
    id: 'agent-wait',
    kind: 'agent',
    title: 'Agent · trace parser',
    status: 'running',
    background: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: '2026-01-01T00:00:00.000Z',
    transcriptPath,
  }
  const { setup, harness } = await render(await agentTarget(running))
  try {
    await waitForText(setup, 'Waiting for agent transcript...')
    await appendJsonlEntries(transcriptPath, [
      { type: 'user', content: 'trace the flow', timestamp: '2026-01-01T00:00:00.000Z' },
    ])
    await waitForText(setup, 'trace the flow')

    await act(async () => {
      harness.setTarget(await agentTarget({
        ...running,
        status: 'completed',
        finishedAt: '2026-01-01T00:00:02.000Z',
      }))
    })
    await waitForText(setup, 'COMPLETED')
    await act(async () => {
      await Bun.sleep(100)
    })
    // A finished agent is read once; later writes must not change the view.
    await appendJsonlEntries(transcriptPath, [
      { type: 'assistant', content: 'late arrival', timestamp: '2026-01-01T00:00:03.000Z' },
    ])
    const frame = await frameAfter(setup, 900)
    expect(frame).toContain('trace the flow')
    expect(frame).not.toContain('late arrival')
  } finally {
    setup.renderer.destroy()
    await rm(dir, { recursive: true, force: true })
  }
})

test('shows thinking only when it is turned on, and follows the target it switches to', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-zoom-'))
  const first = join(dir, 'first.jsonl')
  const second = join(dir, 'second.jsonl')
  await appendJsonlEntries(first, [
    { type: 'user', content: 'first prompt' },
    { type: 'reasoning', content: 'first private thought' },
    { type: 'assistant', content: 'first answer' },
  ])
  await appendJsonlEntries(second, [
    { type: 'user', content: 'second prompt' },
    { type: 'assistant', content: 'second answer' },
  ])
  const base = {
    kind: 'agent' as const,
    background: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:00:01.000Z',
    status: 'completed' as const,
  }
  const a: TaskRecord = { ...base, id: 'agent-a', title: 'Agent · a', transcriptPath: first }
  const b: TaskRecord = { ...base, id: 'agent-b', title: 'Agent · b', transcriptPath: second }
  const { setup, harness } = await render(await agentTarget(a))
  try {
    await waitForText(setup, 'first answer')
    expect(setup.captureCharFrame()).not.toContain('first private thought')

    await act(async () => {
      harness.setThinking(true)
    })
    await waitForText(setup, 'first private thought')

    await act(async () => {
      harness.setTarget(await agentTarget(b))
    })
    await waitForText(setup, 'second answer')
    const frame = setup.captureCharFrame()
    expect(frame).toContain('second prompt')
    expect(frame).not.toContain('first answer')
  } finally {
    setup.renderer.destroy()
    await rm(dir, { recursive: true, force: true })
  }
})
