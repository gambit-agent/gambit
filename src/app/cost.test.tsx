import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createMockKeys } from '@opentui/core/testing'
import { testRender } from '@opentui/react/test-utils'
import { act } from 'react'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { primeProviderCredentials } from '../lib/provider-credentials'
import { writeModelSelection } from '../session/model-selection'
import { sumUsage } from '../session/usage-tracker'
import { writeProviderCredential } from '../session/user-config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { AppShell } from './AppShell'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import { askAtSpendingLimit } from './spending-limit'
import { prepareTurnInput, runPreparedTurn } from './turn-input'

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
let root = ''
let runtime: AppRuntime
let bodies: string[] = []

const chunk = (delta: object, finish: string | null = null, usage?: object) => ({
  id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}),
})
const reply = (delta: object, finish: string, cost: number) => new Response(
  `data: ${JSON.stringify(chunk(delta, finish, { prompt_tokens: 1_000, completion_tokens: 10, total_tokens: 1_010, cost, prompt_tokens_details: { cached_tokens: 500 } }))}\n\ndata: [DONE]\n\n`,
  { headers: { 'Content-Type': 'text/event-stream' } },
)
const toolCall = (name: string, args: object) => ({ tool_calls: [{ index: 0, id: `call-${bodies.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] })

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-cost-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
  bodies = []
  // The conversation starts an agent, which answers; each reply has a price.
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    if (!init?.body) return Response.json({ data: [] })
    const body = String(init.body)
    bodies.push(body)
    const { messages } = JSON.parse(body) as { messages: Array<{ role: string; content: unknown }> }
    const isAgent = JSON.stringify(messages).includes('AGENT JOB') && !JSON.stringify(messages).includes('MAIN JOB')
    if (isAgent) return reply({ content: 'agent done' }, 'stop', 0.2)
    if (messages.some(({ role }) => role === 'tool')) return reply({ content: 'all done' }, 'stop', 0.05)
    return reply(toolCall('spawnAgent', { role: 'explorer', prompt: 'AGENT JOB', description: 'Look | around', background: false }), 'tool_calls', 0.1)
  }) as typeof fetch
  runtime = await bootstrapAppRuntime({ rootPath: root })
  primeProviderCredentials({ openrouter: { apiKey: 'k' } })
  runtime.permissionEngine.setMode('Auto-accept')
})
afterEach(async () => {
  await runtime.taskRuntime.stopAll()
  await runtime.usage.flush()
  globalThis.fetch = originalFetch
  primeProviderCredentials({})
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const run = (prompt = 'MAIN JOB') => runPreparedTurn(runtime, { kind: 'run', prompt }, { apiKey: 'k', modelId: 'x/model' })
const spent = () => sumUsage(runtime.usage.getEntries(runtime.conversationStore.conversationId)).costUsd
const command = async (input: string) => {
  const prepared = await prepareTurnInput(runtime, input)
  if (prepared.kind !== 'local') throw new Error('expected a local command')
  return prepared.output
}

test('counts the conversation and its agents, and /cost tells them apart', async () => {
  await run()
  await Bun.sleep(5)
  expect(spent()).toBeCloseTo(0.35)
  const report = await command('/cost')
  expect(report).toContain('**This conversation: $0.35**')
  expect(report).toMatch(/\| Conversation \| 2 \| 2\.0k \| 50% \| 20 \| \$0\.15 \|/)
  // A name cannot break the table.
  expect(report).toMatch(/\| Agent: Look {3}around \| 1 \| 1\.0k \| 50% \| 10 \| \$0\.20 \|/)
  expect(report).toContain('$0.35 today')
  expect(await command('/cost limit nonsense')).toContain('Usage: /cost')
  expect(await command('/cost limit $5')).toContain('$5.00')
  expect(await command('/cost')).toContain('of $5.00')
})

test('at the limit an agent stops too, and what was done is kept', async () => {
  await command('/cost limit 0.1')
  await expect(run()).rejects.toThrow('Stopped at the spending limit')
  // The first request reached it; neither the agent nor the next step made one.
  expect(bodies).toHaveLength(1)
  expect(runtime.conversationStore.getSnapshot().messages.some(({ metadata }) => metadata?.toolName === 'spawnAgent')).toBe(true)
})

test('a run can have a limit of its own, and says what it cost', async () => {
  let output = ''
  const sink = { write: (text: string) => { output += text; return true } } as unknown as NodeJS.WriteStream
  const { runHeadless } = await import('./headless-runner')
  await writeModelSelection({ modelId: 'x/model', reasoningEffort: null, providerSlug: null })
  await writeProviderCredential('openrouter', { apiKey: 'k', baseURL: null })
  const start = (maxCostUsd?: number) => {
    output = ''
    return runHeadless({
      sessionMode: 'new', stdout: sink, stderr: sink,
      headless: { prompt: 'MAIN JOB', outputFormat: 'json', verbose: false, includePartialMessages: false, maxCostUsd },
    })
  }
  expect(await start()).toBe(0)
  expect(JSON.parse(output)).toMatchObject({ is_error: false, total_cost_usd: 0.35, cost_is_estimated: false, usage: { input_tokens: 3_000, cache_read_input_tokens: 1_500, output_tokens: 30 } })
  expect(await start(0.1)).toBe(1)
  expect(JSON.parse(output)).toMatchObject({ is_error: true, total_cost_usd: 0.1, error: expect.stringContaining('spending limit') })
  expect(await start(0)).toBe(1)
  expect(output).toContain('--max-cost requires an amount')
})

test('asks at the limit and goes on with the answer', async () => {
  runtime.usage.onLimit = askAtSpendingLimit(runtime)
  await command('/cost limit 0.1')
  const view = await testRender(<AppShell runtime={runtime} launchOptions={{ mode: 'new' }} />, { width: 150, height: 45, kittyKeyboard: true, exitOnCtrlC: false })
  const settle = async () => {
    await act(async () => {
      await Bun.sleep(30)
    })
    await act(async () => {
      await view.renderOnce()
    })
    // The app may start another frame by itself; the screen cannot be read while one is drawn.
    while (view.renderer.getSchedulerState().isRendering) await Bun.sleep(1)
  }
  const until = async (text: string) => {
    await settle()
    for (let attempt = 0; attempt < 100 && !view.captureCharFrame().includes(text); attempt += 1) await settle()
    expect(view.captureCharFrame()).toContain(text)
  }
  try {
    await settle()
    let turn: Promise<unknown> = Promise.resolve()
    await act(async () => {
      turn = run()
    })
    await until('its limit is $0.10. Go on?')
    expect(view.captureCharFrame()).toContain('Raise to $0.20')
    const keys = createMockKeys(view.renderer, { kittyKeyboard: true })
    await act(async () => {
      keys.pressArrow('down')
    })
    await settle()
    // Once to choose, once to confirm.
    for (let presses = 0; presses < 2; presses += 1) {
      await act(async () => {
        keys.pressEnter()
      })
      await settle()
    }
    await act(async () => {
      await turn
    })
    expect(spent()).toBeCloseTo(0.35)
    expect(runtime.usage.getLimit(runtime.conversationStore.conversationId)).toBeNull()
    await until('$0.35')
  } finally {
    await act(async () => {
      view.renderer.destroy()
    })
  }
})
