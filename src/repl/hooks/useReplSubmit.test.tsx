import { expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import { act } from 'react'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { HookManager } from '../../hooks/plugin-hooks'
import { useReplSubmit } from './useReplSubmit'

type Submit = ReturnType<typeof useReplSubmit>

async function mountSubmit(options: { modelId?: string | null; status?: 'idle' | 'running' } = {}) {
  const messages: ConversationMessage[] = []
  const errors: Array<string | null> = []
  const turns: Array<Record<string, unknown>> = []
  const compactions: unknown[] = []
  const opened: string[] = []
  let submit: Submit | null = null

  const runtime = {
    conversationStore: {
      getSnapshot: () => ({ conversationId: 'session-1', messages }),
      pushMessage: async (message: ConversationMessage) => void messages.push(message),
      setError: (error: string | null) => void errors.push(error),
    },
    turnContext: { describe: async () => 'ctx' },
    taskRuntime: { getSnapshot: () => ({ tasks: [] }) },
    hookManager: HookManager.fromHooks([]),
    teamRunner: { getTeam: () => null },
    permissionEngine: { getSnapshot: () => ({ mode: 'Normal' }) },
    conversationRunner: {
      runTurn: async (turn: Record<string, unknown>) => {
        turns.push(turn)
        return { assistantOutput: 'done' }
      },
      compact: async (model: unknown) => {
        compactions.push(model)
        return { compacted: false, summarizedCount: 0 }
      },
    },
    runShellCommand: async (command: string) => ({ taskId: 't', output: `ran: ${command}` }),
  } as never

  function Harness() {
    submit = useReplSubmit({
      runtime,
      conversation: { initialized: true, status: options.status ?? 'idle' },
      // Codex models need no OpenRouter key, so runs are not blocked on credentials.
      modelId: options.modelId === undefined ? 'codex/gpt-5.5' : options.modelId,
      apiKey: '',
      reasoningEffort: null,
      providerSlug: null,
      clearComposer: () => {},
      openModelPicker: (query) => void opened.push(`model:${query}`),
      openSessionPicker: () => {},
      startFreshConversation: async () => {},
      persistModelSelection: () => {},
      handleModelFilterSubmit: () => {},
      modelPickerFetchState: 'idle',
      setMcpOverlayOpen: () => {},
      openThemesPicker: () => {},
      openConnectPicker: () => {},
      openChanges: () => void opened.push('changes'),
      toggleSidebar: () => void opened.push('sidebar'),
    })
    return <text>submit harness</text>
  }

  const setup = await testRender(<Harness />, { width: 40, height: 4 })
  const send = async (value: string, attachments: never[] = []) => {
    await act(async () => {
      await submit!(value, { signal: new AbortController().signal, attachments })
    })
  }
  return { setup, send, messages, errors, turns, compactions, opened }
}

test('a prompt is recorded once and runs one turn', async () => {
  const repl = await mountSubmit()
  await repl.send('fix the parser')
  expect(repl.messages.map(({ role, content }) => [role, content])).toEqual([['user', 'fix the parser']])
  expect(repl.turns).toHaveLength(1)
  expect(repl.turns[0]).toMatchObject({ userInput: 'fix the parser', showReasoning: true })
  repl.setup.renderer.destroy()
})

test('shell output is shown once', async () => {
  const repl = await mountSubmit()
  await repl.send('!ls')
  expect(repl.messages.map(({ role, content }) => [role, content])).toEqual([
    ['user', '!ls'],
    ['assistant', 'ran: ls'],
  ])
  expect(repl.turns).toHaveLength(0)
  repl.setup.renderer.destroy()
})

test('usage errors are a notice, an unknown command is guidance in the transcript', async () => {
  const repl = await mountSubmit()
  await repl.send('/workflow edit')
  expect(repl.errors).toEqual(['Usage: /workflow edit <change>'])
  expect(repl.messages).toHaveLength(0)

  await repl.send('/no-such-command')
  expect(repl.errors).toHaveLength(1)
  expect(repl.messages[0]?.role).toBe('system')
  expect(repl.messages[0]?.content).toContain('Unknown slash command: /no-such-command')
  repl.setup.renderer.destroy()
})

test('/compact needs an idle conversation and a model, and passes the model on', async () => {
  const running = await mountSubmit({ status: 'running' })
  await running.send('/compact')
  expect(running.errors).toEqual(['Finish or cancel the current run before compacting.'])
  running.setup.renderer.destroy()

  const unselected = await mountSubmit({ modelId: null })
  await unselected.send('/compact')
  expect(unselected.errors).toEqual(['Select a model before compacting (/model).'])
  unselected.setup.renderer.destroy()

  const idle = await mountSubmit()
  await idle.send('/compact')
  expect(idle.compactions).toEqual([
    expect.objectContaining({ modelId: 'codex/gpt-5.5', apiKey: '', force: true, signal: expect.any(AbortSignal) }),
  ])
  idle.setup.renderer.destroy()
})

test('without a model nothing is recorded, and pickers still open', async () => {
  const repl = await mountSubmit({ modelId: null })
  await repl.send('hello')
  expect(repl.messages).toHaveLength(0)
  expect(repl.turns).toHaveLength(0)
  expect(repl.errors).toEqual(['Select a model before chatting (/model).'])

  await repl.send('/model opus')
  expect(repl.opened).toEqual(['model:opus'])
  repl.setup.renderer.destroy()
})
