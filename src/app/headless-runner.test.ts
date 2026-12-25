import { expect, test } from 'bun:test'

import type { ConversationMessage } from '../conversation/conversation-types'
import { buildGoalRunPrompt, getConversationGoal } from '../conversation/goal'
import { prepareHeadlessInput, resolveHeadlessTurnOutcome } from './headless-runner'
import type { AppRuntime } from './bootstrap'

function createRuntimeStub(initialMessages: ConversationMessage[] = []) {
  let messages = [...initialMessages]
  const emitted: unknown[] = []

  return {
    emitted,
    // intentionally partial: prepareHeadlessInput only touches the stubbed
    // services below; the parameter type is narrowed so the small fixture
    // stays assignable without stubbing the full runtime.
    runtime: {
      conversationStore: {
        getSnapshot: () => ({
          conversationId: 'session-1',
          messages,
        }),
        pushMessage: async (message: ConversationMessage) => {
          messages = [...messages, message]
        },
        replaceMessages: async (nextMessages: ConversationMessage[]) => {
          messages = [...nextMessages]
        },
      },
      conversationRunner: {
        compact: async () => ({ compacted: false, summarizedCount: 0 }),
      },
      runShellCommand: async (command: string) => ({
        taskId: 'task-1',
        output: `ran: ${command}`,
      }),
      saveMemoryEntry: async (content: string) => `Saved memory: ${content}`,
      resetConversation: async () => 'session-2',
      forkConversation: async () => ({ conversationId: 'forked-session', messageCount: messages.length }),
      getConversationTree: async () => 'session-1',
      hookManager: {
        runCommandBefore: async ({ content }: { content: string }) => content,
        emit: async (event: unknown) => {
          emitted.push(event)
        },
      },
    } as unknown as AppRuntime,
  }
}

test('prepareHeadlessInput expands workflow slash commands into workflow prompts', async () => {
  const { runtime } = createRuntimeStub()
  const result = await prepareHeadlessInput(runtime as AppRuntime, '/workflow audit the parser')

  expect(result.kind).toBe('run')
  expect(result.kind === 'run' ? result.prompt : '').toContain('Workflow task: audit the parser')
  expect(result.kind === 'run' ? result.prompt : '').toContain('using the workflow tool')
})

test('prepareHeadlessInput manages conversation goals before model runs', async () => {
  const { runtime } = createRuntimeStub()
  const appRuntime = runtime as AppRuntime
  const saved = await prepareHeadlessInput(appRuntime, '/goal set ship headless parity')

  expect(saved).toEqual({ kind: 'local', output: 'Goal saved: ship headless parity' })
  expect(getConversationGoal(runtime.conversationStore.getSnapshot().messages)).toBe('ship headless parity')

  const run = await prepareHeadlessInput(appRuntime, '/goal run')
  expect(run).toEqual({
    kind: 'run',
    prompt: buildGoalRunPrompt('ship headless parity'),
    sessionRun: { kind: 'goal', title: 'ship headless parity' },
  })
})

test('only explicit swarm runs get a swarm tag', async () => {
  const { runtime } = createRuntimeStub()
  expect(await prepareHeadlessInput(runtime, '/swarm help')).not.toHaveProperty('sessionRun')
  expect(await prepareHeadlessInput(runtime, 'check parser')).toEqual({ kind: 'run', prompt: 'check parser' })
  expect(await prepareHeadlessInput(runtime, '/swarm check parser')).toEqual({
    kind: 'run',
    prompt: 'check parser',
    swarm: true,
    sessionRun: { kind: 'swarm', title: 'check parser' },
  })
})

test('prepareHeadlessInput keeps shell and memory shortcuts local', async () => {
  const { runtime } = createRuntimeStub()
  const appRuntime = runtime as AppRuntime

  const shell = await prepareHeadlessInput(appRuntime, '!echo hi')
  expect(shell).toEqual({ kind: 'local', output: 'ran: echo hi' })

  const memory = await prepareHeadlessInput(appRuntime, '# remember this')
  expect(memory).toEqual({ kind: 'local', output: 'Saved memory: remember this' })

  const messages = runtime.conversationStore.getSnapshot().messages
  expect(messages.map((message: ConversationMessage) => message.role)).toEqual(['user', 'assistant', 'user', 'system'])
})

test('resolveHeadlessTurnOutcome surfaces an interrupted turn as an error with exit code 130', () => {
  // A SIGINT/SIGTERM abort returns normally from runTurn with interrupted set;
  // headless must not report the truncated answer as a clean success.
  const outcome = resolveHeadlessTurnOutcome({ assistantOutput: 'partial answer', interrupted: true })

  expect(outcome.finalAssistant).toBe('partial answer')
  expect(outcome.errorMessage).toBe('interrupted')
  expect(outcome.exitCode).toBe(130)
  // The result events for both json and stream-json derive is_error from the
  // error message.
  expect(Boolean(outcome.errorMessage)).toBe(true)
})

test('resolveHeadlessTurnOutcome reports completed turns as success', () => {
  const outcome = resolveHeadlessTurnOutcome({ assistantOutput: 'full answer' })

  expect(outcome).toEqual({ finalAssistant: 'full answer', exitCode: 0 })
})
