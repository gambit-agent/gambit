import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { primeProviderCredentials, setProviderCredential } from '../lib/provider-credentials'
import { appendRuntimeNotice } from '../conversation/turn-finalization'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import { runPreparedTurn } from './turn-input'

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
let root = ''
let runtime: AppRuntime
/** Bodies of the requests for a reply, and the headers of the last one. */
let requests: string[] = []
let headers = new Headers()
/** Runs while a reply is on its way. */
let onRequest: () => unknown = () => undefined

const chunk = (delta: object, finish: string | null = null) => ({
  id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta, finish_reason: finish }],
})
const stream = (...events: object[]) => new Response(
  `${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`,
  { headers: { 'Content-Type': 'text/event-stream' } },
)

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-reasoning-')))
  await Bun.write(path.join(root, 'a.txt'), 'contents')
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
  requests = []
  onRequest = () => undefined
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    if (!init?.body) return Response.json({ data: [] })
    requests.push(String(init.body))
    headers = new Headers(init.headers)
    await onRequest()
    const count = requests.length
    // The first reply thinks and reads a file, the others only answer.
    return count === 1
      ? stream(
          chunk({ reasoning: 'THOUGHT', reasoning_details: [{ type: 'reasoning.text', text: 'THOUGHT', signature: 'SIGNED', format: 'anthropic-claude-v1', index: 0 }] }),
          chunk({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'read', arguments: '{"path":"a.txt"}' } }] }, 'tool_calls'),
        )
      : stream(chunk({ content: `answer ${count}` }, 'stop'))
  }) as typeof fetch
  runtime = await bootstrapAppRuntime({ rootPath: root })
  runtime.permissionEngine.setMode('Auto-accept')
})
afterEach(async () => {
  globalThis.fetch = originalFetch
  primeProviderCredentials({})
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const run = (prompt: string, modelId = 'anthropic/claude-opus-5.6') =>
  runPreparedTurn(runtime, { kind: 'run', prompt }, { apiKey: 'k', modelId, reasoningEffort: 'high' })
const sentMessages = (index: number): Array<{ role: string; content: unknown }> => JSON.parse(requests.at(index) ?? '{}').messages
const withoutCacheMarks = (value: unknown) => JSON.stringify(value).replace(/,"cache_control":\{[^}]*\}/g, '')

test('the next turn continues from exactly what the model has seen, reasoning included', async () => {
  await run('one')
  await run('two')
  expect(requests[1]).toContain('SIGNED')
  expect(requests[2]).toContain('SIGNED')
  const [before, after] = [sentMessages(1), sentMessages(2)]
  // The answer, then the new message: nothing before them has changed.
  expect(after).toHaveLength(before.length + 2)
  const texts = (messages: typeof before) => messages.slice(1).map((message) => withoutCacheMarks(message).replace(/\[\{"type":"text","text":("(?:[^"\\]|\\.)*")\}\]/g, '$1'))
  expect(texts(after).slice(0, before.length - 1)).toEqual(texts(before))
  expect(withoutCacheMarks(after.slice(-2))).toContain('answer 2')
  await run('three')
  expect(requests[3]).toContain('SIGNED')
})

test('after a rewind the history comes from the transcript', async () => {
  await run('one')
  const point = runtime.rewinder.createPoint()
  await run('UNDONE MESSAGE')
  await runtime.rewinder.rewind(point)
  await run('three')
  expect(requests.at(-1)).not.toContain('SIGNED')
  expect(requests.at(-1)).not.toContain('UNDONE MESSAGE')
  expect(requests.at(-1)).toContain('contents')
})

test('reasoning goes only to the model it came from', async () => {
  await run('one')
  await run('two', 'openai/gpt-6')
  expect(requests.at(-1)).not.toContain('SIGNED')
  expect(requests.at(-1)).toContain('contents')
})

test('a provider that rejects the reasoning is asked without it the next time', async () => {
  await run('one')
  const reply = globalThis.fetch
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => init?.body
    ? Response.json({ error: { message: 'invalid signature', code: 400 } }, { status: 400 })
    : Response.json({ data: [] })) as typeof fetch
  await expect(run('REJECTED MESSAGE')).rejects.toThrow('invalid signature')
  globalThis.fetch = reply
  await run('three')
  expect(requests.at(-1)).not.toContain('SIGNED')
  expect(requests.at(-1)).toContain('REJECTED MESSAGE')
})

test('what is written while the model answers is not lost', async () => {
  onRequest = async () => {
    if (requests.length !== 2) return
    await appendRuntimeNotice(runtime.conversationStore, 'LATE NOTICE')
    for (const [role, content] of [['user', '!ls'], ['assistant', 'LISTING']] as const) {
      await runtime.conversationStore.pushMessage({ id: content, role, content, timestamp: new Date().toISOString() })
    }
  }
  await run('one')
  await run('two')
  expect(requests[2]).toContain('SIGNED')
  for (const text of ['LATE NOTICE', '!ls', 'LISTING', 'answer 2']) expect(requests[2]?.split(text)).toHaveLength(2)
})

test('Claude 4.5 is asked to think between tool calls, newer models do so by themselves', async () => {
  await run('one', 'anthropic/claude-haiku-4.5')
  expect(headers.get('x-anthropic-beta')).toBe('interleaved-thinking-2025-05-14')
  await run('two', 'anthropic/claude-haiku-4.5')
  // It ignores earlier turns, so they are not sent.
  expect(requests.at(-1)).not.toContain('SIGNED')
  for (const modelId of ['anthropic/claude-opus-4.6', 'anthropic/claude-opus-5.6', 'deepseek/deepseek-v4.1-flash']) {
    await run('three', modelId)
    expect([modelId, headers.get('x-anthropic-beta')]).toEqual([modelId, null])
  }
  setProviderCredential('anthropic', { apiKey: 'k', baseURL: 'http://localhost:1/v1' })
  await run('four', 'anthropic:claude-haiku-4-5').catch(() => undefined)
  expect(headers.get('anthropic-beta')).toContain('interleaved-thinking-2025-05-14')
  await run('five', 'anthropic:claude-opus-5-6').catch(() => undefined)
  expect(headers.get('anthropic-beta') ?? '').not.toContain('interleaved-thinking')
})
