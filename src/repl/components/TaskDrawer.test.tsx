import { expect, test } from 'bun:test'
import { act } from 'react'
import { testRender } from '@opentui/react/test-utils'

import type { TaskRecord, TaskStatus } from '../../tasks/task-types'
import type { WorkflowSnapshot } from '../../workflows/workflow-display'
import type { SessionRun } from '../session-runs'
import { splitTaskLists } from '../task-activity-model'
import { getDrawerRows } from '../session-navigation'
import { TaskDrawer } from './TaskDrawer'

function createTask(overrides: Partial<TaskRecord> & { id: string; status: TaskStatus }): TaskRecord {
  return {
    kind: 'agent',
    title: `task ${overrides.id}`,
    background: true,
    createdAt: '2026-08-04T12:00:00.000Z',
    ...overrides,
  }
}

function createWorkflowTask(): TaskRecord {
  const snapshot: WorkflowSnapshot = {
    name: 'refactor-auth-module',
    phases: ['scan', 'rewrite'],
    currentPhase: 'rewrite',
    logs: [],
    agents: [
      { id: 4, label: 'map token call-sites', phase: 'scan', prompt: '', status: 'done' },
      { id: 7, label: 'auth/middleware.ts', phase: 'rewrite', prompt: '', status: 'done' },
      { id: 8, label: 'auth/session.ts', phase: 'rewrite', prompt: '', status: 'running' },
    ],
    agentCount: 3,
    runningCount: 1,
    doneCount: 2,
    errorCount: 0,
  }

  return createTask({
    id: 'wf_8c21a4',
    status: 'running',
    kind: 'workflow',
    title: 'refactor-auth-module',
    startedAt: '2026-08-04T12:00:00.000Z',
    metadata: { workflowSnapshot: snapshot },
  })
}

async function renderDrawer(
  props: Partial<Parameters<typeof TaskDrawer>[0]> & { activeTasks?: TaskRecord[]; recentTasks?: TaskRecord[]; selectedTaskIndex?: number } = {},
): Promise<string> {
  const { activeTasks = [], recentTasks = [], selectedTaskIndex = 0, ...rest } = props
  const tasks = [...activeTasks, ...recentTasks]
  const rows = getDrawerRows(tasks, [], false, rest.filter ?? 'all', rest.searchQuery ?? '')
  const setup = await testRender(
    <TaskDrawer
      tasks={tasks}
      rows={rows}
      selectedIndex={selectedTaskIndex}
      goal={null}
      filter="all"
      searchQuery=""
      searchActive={false}
      detailFocused={false}
      outputExpanded={false}
      terminalWidth={130}
      terminalHeight={40}
      onSearchChange={() => {}}
      onClose={() => {}}
      {...rest}
    />,
    { width: 130, height: 40 },
  )

  try {
    await act(async () => {
      await setup.renderOnce()
    })
    return setup.captureCharFrame()
  } finally {
    setup.renderer.destroy()
  }
}

test('renders the panel frame, live counters, filter tabs, and footer verbs', async () => {
  const frame = await renderDrawer({
    activeTasks: [createTask({ id: 'a', status: 'running', startedAt: '2026-08-04T12:00:00.000Z' })],
    recentTasks: [createTask({ id: 'b', status: 'completed' })],
  })

  expect(frame).toContain('ACTIVITY')
  expect(frame).toContain('running')
  expect(frame).toContain('queued')
  expect(frame).toContain('ACTIVE')
  expect(frame).toContain('RECENT')
  expect(frame).toContain('move')
  expect(frame).toContain('filter')
  expect(frame).toContain('search')
  expect(frame).toContain('close')
})

test('shows the kill verb for an in-flight selection and hides it for a finished one', async () => {
  const running = await renderDrawer({
    activeTasks: [createTask({ id: 'a', status: 'running', startedAt: '2026-08-04T12:00:00.000Z' })],
    selectedTaskIndex: 0,
  })
  expect(running).toContain('kill task')

  const finished = await renderDrawer({
    recentTasks: [createTask({ id: 'b', status: 'completed' })],
    selectedTaskIndex: 0,
  })
  expect(finished).not.toContain('kill task')
})

test('renders workflow progress, phases, and subagents for the selected task', async () => {
  const frame = await renderDrawer({
    activeTasks: [createWorkflowTask()],
    selectedTaskIndex: 0,
  })

  expect(frame).toContain('PROGRESS')
  expect(frame).toContain('PHASES')
  expect(frame).toContain('SUBAGENTS')
  expect(frame).toContain('2/3 agents')
  expect(frame).toContain('1 running')
  expect(frame).toContain('█')
  expect(frame).toContain('RUNNING')
})

test('filter tabs narrow the list and the empty state explains why', async () => {
  const frame = await renderDrawer({
    recentTasks: [createTask({ id: 'b', status: 'completed', title: 'docs rewrite' })],
    filter: 'failed',
  })

  expect(frame).toContain('No task matches this filter')
  expect(frame).not.toContain('docs rewrite')
})

test('explains what the panel is for when no task has ever run', async () => {
  const frame = await renderDrawer()
  expect(frame).toContain('No background tasks yet')
  expect(frame).toContain('Background work shows up here')
})

test('renders the search field when search is active', async () => {
  const frame = await renderDrawer({
    recentTasks: [createTask({ id: 'b', status: 'completed', title: 'docs rewrite' })],
    searchActive: true,
    searchQuery: 'docs',
  })

  expect(frame).toContain('docs')
})

test('search narrows the rendered rows', async () => {
  const frame = await renderDrawer({
    recentTasks: [
      createTask({ id: 'b', status: 'completed', title: 'docs rewrite' }),
      createTask({ id: 'c', status: 'completed', title: 'bench tokens' }),
    ],
    searchQuery: 'docs',
  })

  expect(frame).toContain('docs rewrite')
  expect(frame).not.toContain('bench tokens')
})

test('shows the goal in the list pane when one is set', async () => {
  const frame = await renderDrawer({ goal: 'ship the auth refactor' })

  expect(frame).toContain('GOAL')
  expect(frame).toContain('ship the auth refactor')
})

test('keeps the GOAL label visible when a long goal has to be truncated', async () => {
  const frame = await renderDrawer({
    goal: 'implement all the code changes needed to finish the activity drawer refactor end to end',
    activeTasks: [createTask({ id: 'a1', status: 'running', startedAt: '2026-08-04T12:00:00.000Z' })],
  })

  // A goal wider than the list pane used to wrap onto a second line, which
  // pushed the label out of the two rows the pane budgets for the goal block.
  expect(frame).toContain('GOAL')
  expect(frame).toContain('implement all the code changes')
  expect(frame).not.toContain('activity drawer refactor end to end')
})

test('shell rows show the command instead of repeating the kind and status', async () => {
  const shellTask = (id: string, status: TaskStatus, summary: string, command: string) =>
    createTask({
      id,
      status,
      kind: 'shell',
      title: `Shell · ${command}`,
      startedAt: '2026-08-04T12:00:00.000Z',
      finishedAt: status === 'running' ? undefined : '2026-08-04T12:00:03.000Z',
      progressSummary: summary,
    })

  const frame = await renderDrawer({
    activeTasks: [
      shellTask(
        's1',
        'running',
        'Running shell command',
        '{ export PATH="$HOME/.bun/bin:$PATH"; ./.gambit-tmp/biome check src; }',
      ),
    ],
    recentTasks: [
      shellTask(
        's2',
        'completed',
        'Shell command completed',
        '{ export PATH="$HOME/.bun/bin:$PATH"; bun run tsc --noEmit; }',
      ),
    ],
  })

  // The kind column already reads SHELL and the glyph already reads the status,
  // so neither the `Shell · ` prefix nor the env prelude earns its columns.
  expect(frame).toContain('biome check src')
  expect(frame).toContain('bun run tsc --noEmit')
  expect(frame).not.toContain('Shell · ')
  expect(frame).not.toContain('export PATH')
  expect(frame).not.toContain('Shell command completed')
  expect(frame).not.toContain('Running shell command')
})

test('shows a failed shell in recent tasks with its error and no kill action', async () => {
  const task = createTask({
    id: 's9',
    status: 'failed',
    kind: 'shell',
    title: 'Shell · bun test src/repl',
    startedAt: '2026-08-04T12:00:00.000Z',
    finishedAt: '2026-08-04T12:00:03.000Z',
    progressSummary: 'Shell command failed with 2',
    error: 'Shell exited with code 2',
  })

  const frame = await renderDrawer(splitTaskLists([task]))
  expect(frame).toContain('0 running')
  expect(frame).toContain('1 failed')
  expect(frame).toContain('RECENT')
  expect(frame).toContain('FAILED')
  expect(frame).not.toContain('kill task')
  expect(frame).toContain('bun test src/repl')
  expect(frame).toContain('Shell exited with code 2')
})

test('lists Main and session runs ahead of tasks and hints Enter to zoom', async () => {
  const tasks = [createTask({ id: 'a', status: 'running', title: 'Agent · trace parser' })]
  const runs: SessionRun[] = [
    { id: 'swarm-1', kind: 'swarm', title: 'fix parser', messages: [], running: true, failed: false },
  ]
  const rows = getDrawerRows(tasks, runs, true, 'all', '')
  const frame = await renderDrawer({
    activeTasks: tasks,
    rows,
    selectedIndex: 2,
  })

  expect(frame).toContain('SESSIONS')
  expect(frame).toContain('MAIN')
  expect(frame).toContain('SWARM')
  expect(frame).toContain('fix parser')
  expect(frame).toContain('trace parser')
  expect(frame).toContain('zoom')
})

test('a command an agent runs is shown under the agent, as one job', async () => {
  const frame = await renderDrawer({
    activeTasks: [
      createTask({ id: 'c1', status: 'running', kind: 'shell', title: 'Shell · sleep 1200', metadata: { startedBy: 'a1' } }),
      createTask({ id: 'a1', status: 'running', title: '20-minute sleep job', progressSummary: 'Waiting for a background task' }),
    ],
  })
  const lines = frame.split('\n')
  // The title is in the detail pane as well.
  const agent = lines.findIndex((line) => line.includes('AGENT    20-minute sleep job'))
  const command = lines.findIndex((line) => line.includes('└') && line.includes('sleep 1200'))
  expect(agent).toBeGreaterThan(0)
  expect(command).toBe(agent + 2)
  expect(frame).toContain('1 running')
})
