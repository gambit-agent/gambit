import { expect, test } from 'bun:test'

import type { ConversationMessage } from '../conversation/conversation-types'
import { buildGoalRunPrompt, createGoalMessage } from '../conversation/goal'
import { getSessionRuns } from './session-runs'

function message(
  id: string,
  role: ConversationMessage['role'],
  metadata?: ConversationMessage['metadata'],
): ConversationMessage {
  return { id, role, content: id, timestamp: '2026-01-01T00:00:00Z', metadata }
}

const goal = {
  ...message('goal-id', 'user', { sessionRun: { kind: 'goal', title: 'Fix parser' } }),
  content: buildGoalRunPrompt('Fix parser'),
}
const swarm = message('swarm-id', 'user', { sessionRun: { kind: 'swarm', title: 'Review @parser.ts' } })

test('runs are newest first, but messages stay in turn order and only the current turn can be running', () => {
  const reply = message('reply', 'assistant')
  const tool = message('explorers', 'tool')
  const messages = [message('earlier', 'user'), goal, reply, swarm, tool]
  expect(getSessionRuns(messages, true)).toEqual([
    {
      id: swarm.id,
      kind: 'swarm',
      title: 'Review @parser.ts',
      messages: [swarm, tool],
      running: true,
      failed: false,
    },
    {
      id: goal.id,
      kind: 'goal',
      title: 'Fix parser',
      messages: [goal, reply],
      running: false,
      failed: false,
    },
  ])
  expect(getSessionRuns(messages, false).every((run) => !run.running)).toBe(true)
})

test('steering stays in the run; hidden inputs and system prompts neither appear nor end it', () => {
  const steer = message('also test it', 'user', { steering: true })
  const reply = message('verified', 'assistant')
  const runs = getSessionRuns([
    goal,
    createGoalMessage('private context'),
    message('system prompt', 'system'),
    { ...swarm, hidden: true },
    message('memory', 'user', { memoryContext: true }),
    message('summary', 'user', { compactionSummary: true }),
    steer,
    reply,
  ], true)
  expect(runs).toHaveLength(1)
  expect(runs[0]?.messages).toEqual([goal, steer, reply])
  expect(runs[0]?.running).toBe(true)
})

test('an ordinary prompt ends the run even when it looks like a goal or invokes agents', () => {
  const ordinary = { ...goal, id: 'ordinary', metadata: undefined }
  const agents = message('batch', 'tool', { toolName: 'runAgents' })
  expect(getSessionRuns([ordinary, agents], true)).toEqual([])
  const runs = getSessionRuns([swarm, ordinary, agents], true)
  expect(runs).toHaveLength(1)
  expect(runs[0]?.messages).toEqual([swarm])
  expect(runs[0]?.running).toBe(false)
})

test('a goal run keeps its prompt, explorers, steering and synthesis', () => {
  const explorers = message('explorers', 'tool', { toolName: 'runAgents', toolStatus: 'completed' })
  const synthesis = message('synthesis', 'assistant')
  const steer = message('steer', 'user', { steering: true })
  const verify = message('verify', 'assistant')
  const nextGoal = {
    ...goal,
    id: 'goal-2',
    metadata: { sessionRun: { kind: 'goal' as const, title: 'Ship it' } },
  }
  const runs = getSessionRuns([goal, explorers, synthesis, steer, verify, nextGoal], false)
  expect(runs.map((run) => run.title)).toEqual(['Ship it', 'Fix parser'])
  expect(runs[0]?.messages).toEqual([nextGoal])
  expect(runs[1]?.messages).toEqual([goal, explorers, synthesis, steer, verify])
})

test('a saved but unrun goal stays a label instead of becoming a run', () => {
  expect(getSessionRuns([createGoalMessage('Fix parser')], false)).toEqual([])
})

test('a runtime failure notice marks only the run it landed in as failed', () => {
  const notice = message('notice', 'system', { runtimeNotice: true })
  const failedGoal = getSessionRuns([goal, notice], false)
  expect(failedGoal).toMatchObject([{ kind: 'goal', running: false, failed: true }])
  expect(failedGoal[0]?.messages).toEqual([goal])

  // The next run starts clean, and an untagged prompt leaves neither run failed.
  const nextRun = getSessionRuns([goal, notice, swarm], false)
  expect(nextRun.map((run) => [run.id, run.failed])).toEqual([
    [swarm.id, false],
    [goal.id, true],
  ])
  const afterOrdinary = getSessionRuns([goal, message('plain', 'user'), notice], false)
  expect(afterOrdinary).toMatchObject([{ id: goal.id, failed: false }])
})

test('a finished background agent does not mark the run it belongs to as failed', () => {
  const report = (agentReport: 'completed' | 'failed') => message('report', 'system', { runtimeNotice: true, agentReport })
  expect(getSessionRuns([goal, report('completed')], false)[0]?.failed).toBe(false)
  expect(getSessionRuns([goal, report('failed')], false)[0]?.failed).toBe(true)
})
