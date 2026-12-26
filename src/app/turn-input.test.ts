import { expect, test } from 'bun:test'

import type { ConversationMessage } from '../conversation/conversation-types'
import { buildGoalRunPrompt, getConversationGoal } from '../conversation/goal'
import { HookManager } from '../hooks/plugin-hooks'
import type { AppRuntime } from './bootstrap'
import { prepareTurnInput, runPreparedTurn } from './turn-input'

function createRuntimeStub(initialMessages: ConversationMessage[] = []) {
  let messages = [...initialMessages]
  const emitted: unknown[] = []

  return {
    emitted,
    // intentionally partial: prepareTurnInput only touches the stubbed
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
        compact: async () => ({ compacted: false, summarizedCount: 0, originalTokens: 0, compactedTokens: 0 }),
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

test('prepareTurnInput expands workflow slash commands into workflow prompts', async () => {
  const { runtime } = createRuntimeStub()
  const result = await prepareTurnInput(runtime as AppRuntime, '/workflow audit the parser')

  expect(result.kind).toBe('run')
  expect(result.kind === 'run' ? result.prompt : '').toContain('Workflow task: audit the parser')
  expect(result.kind === 'run' ? result.prompt : '').toContain('using the workflow tool')
})

test('prepareTurnInput manages conversation goals before model runs', async () => {
  const { runtime } = createRuntimeStub()
  const appRuntime = runtime as AppRuntime
  const saved = await prepareTurnInput(appRuntime, '/goal set ship headless parity')

  expect(saved).toEqual({ kind: 'local', output: 'Goal saved: ship headless parity' })
  expect(getConversationGoal(runtime.conversationStore.getSnapshot().messages)).toBe('ship headless parity')

  const run = await prepareTurnInput(appRuntime, '/goal run')
  expect(run).toEqual({
    kind: 'run',
    prompt: buildGoalRunPrompt('ship headless parity'),
    sessionRun: { kind: 'goal', title: 'ship headless parity' },
  })
})

test('only explicit swarm runs get a swarm tag', async () => {
  const { runtime } = createRuntimeStub()
  expect(await prepareTurnInput(runtime, '/swarm help')).not.toHaveProperty('sessionRun')
  expect(await prepareTurnInput(runtime, 'check parser')).toEqual({ kind: 'run', prompt: 'check parser' })
  expect(await prepareTurnInput(runtime, '/swarm check parser')).toEqual({
    kind: 'run',
    prompt: 'check parser',
    swarm: true,
    sessionRun: { kind: 'swarm', title: 'check parser' },
  })
})

test('prepareTurnInput keeps shell and memory shortcuts local', async () => {
  const { runtime } = createRuntimeStub()
  const appRuntime = runtime as AppRuntime

  const shell = await prepareTurnInput(appRuntime, '!echo hi')
  expect(shell).toEqual({ kind: 'local', output: 'ran: echo hi', delivery: 'recorded' })

  const memory = await prepareTurnInput(appRuntime, '# remember this')
  expect(memory).toEqual({ kind: 'local', output: 'Saved memory: remember this', delivery: 'recorded' })

  const messages = runtime.conversationStore.getSnapshot().messages
  expect(messages.map((message: ConversationMessage) => message.role)).toEqual(['user', 'assistant', 'user', 'system'])
})

test('command.execute.after fires once the turn is over, even when it fails', async () => {
  for (const outcome of ['ok', 'fails'] as const) {
    const calls: string[] = []
    const runtime = {
      conversationStore: {
        getSnapshot: () => ({ conversationId: 'session-1', messages: [] }),
        pushMessage: async (message: ConversationMessage) => {
          calls.push(`${message.role}${message.hidden ? ':hidden' : ''}`)
        },
      },
      conversationRunner: {
        runTurn: async () => {
          calls.push('turn')
          if (outcome === 'fails') throw new Error('model down')
          return { assistantOutput: 'done' }
        },
      },
      turnContext: { describe: async () => 'ctx' },
      taskRuntime: { getSnapshot: () => ({ tasks: [] }) },
      permissionEngine: { getSnapshot: () => ({ mode: 'Normal' }) },
      teamRunner: { getTeam: () => null },
      hookManager: HookManager.fromHooks([{
        filePath: 'plugin.ts',
        hooks: {
          'command.execute.after': async ({ command }, { content }) => {
            calls.push(`after:${command}:${content}`)
            throw new Error('hook errors must not escape')
          },
        },
      }]),
    } as unknown as AppRuntime

    const turn = runPreparedTurn(
      runtime,
      { kind: 'run', prompt: 'review', hiddenContext: 'ctx', command: { command: '/review', arguments: '' } },
      { apiKey: '', modelId: 'test' },
    )
    if (outcome === 'ok') expect((await turn).assistantOutput).toBe('done')
    else await expect(turn).rejects.toThrow('model down')

    expect(calls).toEqual([
      'user:hidden',
      'user',
      'turn',
      `after:/review:${outcome === 'ok' ? 'done' : undefined}`,
    ])
  }
})

test('/compact uses the active model to size the context window', async () => {
  const { runtime } = createRuntimeStub()
  const received: unknown[] = []
  runtime.conversationRunner.compact = async (options) => {
    received.push(options)
    return { compacted: false, summarizedCount: 0, originalTokens: 0, compactedTokens: 0 }
  }
  await prepareTurnInput(runtime, '/compact', { modelId: 'anthropic:claude-x', apiKey: '' })
  await prepareTurnInput(runtime, '/compact the parser bug', { modelId: 'anthropic:claude-x', apiKey: '' })
  expect(received).toEqual([
    { modelId: 'anthropic:claude-x', apiKey: '', force: true, focus: undefined },
    { modelId: 'anthropic:claude-x', apiKey: '', force: true, focus: 'the parser bug' },
  ])
})

test('/memory lists memories and forgets one by name', async () => {
  const { runtime } = createRuntimeStub()
  const removed: string[] = []
  const record = {
    name: 'Tabs', description: 'Indent with tabs', type: 'feedback' as const, updated: '2026-01-01',
    filePath: '/data/memory/tabs.md', content: 'Indent with tabs',
  }
  runtime.memoryStore = {
    list: async () => [record],
    remove: async (name: string) => {
      removed.push(name)
      return name === 'Tabs' ? record : null
    },
  } as unknown as AppRuntime['memoryStore']

  const listed = await prepareTurnInput(runtime, '/memory')
  expect(listed.kind === 'local' && listed.output).toContain('- **Tabs** (feedback, tabs.md): Indent with tabs')
  expect(await prepareTurnInput(runtime, '/memory forget Tabs')).toEqual({ kind: 'local', output: 'Forgot memory: Tabs' })
  expect(await prepareTurnInput(runtime, '/memory forget two words')).toMatchObject({ isError: true })
  expect(await prepareTurnInput(runtime, '/memory forget')).toMatchObject({ isError: true })
  expect(removed).toEqual(['Tabs', 'two words'])
})
