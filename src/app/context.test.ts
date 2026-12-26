import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { analyzeMessages, CONTEXT_PARTS, type ContextBreakdown, type ContextPart } from '../conversation/context-breakdown'
import type { ConversationMessage } from '../conversation/conversation-types'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { layoutBar } from '../ui/panels/ContextPanel'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import { adviseOnContext, describeContext } from './context-report'
import { prepareTurnInput, runPreparedTurn } from './turn-input'

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
let root = ''
let runtime: AppRuntime
let requests: string[] = []

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-context-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
  await Bun.write(path.join(root, 'AGENTS.md'), `Project rules. ${'x'.repeat(8_000)}`)
  requests = []
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    if (!init?.body) return Response.json({ data: [] })
    requests.push(String(init.body))
    const chunk = {
      id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta: { reasoning: 'r'.repeat(400), reasoning_details: [{ type: 'reasoning.text', text: 'r'.repeat(400), index: 0 }], content: 'fine' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 12_000, completion_tokens: 300, total_tokens: 12_300, cost: 0.01 },
    }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch
  runtime = await bootstrapAppRuntime({ rootPath: root })
  runtime.permissionEngine.setMode('Auto-accept')
})
afterEach(async () => {
  await runtime.usage.flush()
  globalThis.fetch = originalFetch
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const message = (role: ConversationMessage['role'], content: string, metadata?: ConversationMessage['metadata']): ConversationMessage => ({
  id: crypto.randomUUID(), role, content, timestamp: '2026-12-26T12:00:00.000Z', metadata,
})

test('sorts messages by what they are', () => {
  const attached = 'fix @a.ts\n\nFile context from @ mentions:\n\n<file_context>\n<file path="a.ts">\n' + 'c'.repeat(4_000) + '\n</file>\n</file_context>'
  const { parts, results, items } = analyzeMessages([
    message('user', attached, { attachments: [{ id: 'i', name: 'i.png', mediaType: 'image/png', data: 'A'.repeat(90_000), size: 1 }] }),
    message('tool', '', { toolName: 'readFile', toolArgs: { path: 'b.ts' }, toolResult: 'r'.repeat(8_000) }),
    message('tool', '', { toolName: 'grep', toolArgs: { pattern: 'x' }, toolResult: 'r'.repeat(400) }),
    message('tool', '', { toolName: 'glob', toolArgs: { pattern: 'x' }, toolResult: 'r'.repeat(400) }),
    message('assistant', 'a'.repeat(400)),
    message('user', 's'.repeat(40), { compactionSummary: true }),
    message('system', 'n'.repeat(40), { runtimeNotice: true }),
    // Shown to the user only, and never sent.
    message('system', 'h'.repeat(9_000), { localOutput: true }),
  ])
  expect(parts).toMatchObject({ images: 1_500, replies: 100, summary: 10, instructions: 0 })
  expect(parts.files).toBeWithin(1_000, 1_040)
  expect(parts.messages).toBeWithin(10, 20)
  expect(results.map(({ name }) => name)).toEqual(['File reads', 'Searches'])
  expect(items[0]).toMatchObject({ name: 'Reading file: b.ts' })
  expect(items.map(({ name }) => name)).toContain('Attached: a.ts')
})

test('is made of what is really sent', async () => {
  const before = await runtime.conversationRunner.measureContext({ modelId: 'x/model' })
  expect(before.parts.docs).toBeWithin(2_000, 2_200)
  expect(before.measured).toBeNull()
  await runPreparedTurn(runtime, { kind: 'run', prompt: 'hello there' }, { apiKey: 'k', modelId: 'x/model' })
  await Bun.sleep(5)
  const after = await runtime.conversationRunner.measureContext({ modelId: 'x/model' })
  const { messages, tools } = JSON.parse(requests[0]!) as { messages: Array<{ role: string; content: unknown }>; tools: unknown[] }
  const system = messages.filter(({ role }) => role === 'system').map(({ content }) => (typeof content === 'string' ? content : JSON.stringify(content))).join('')
  const { instructions, docs, memory } = after.parts
  expect((instructions + docs + memory) * 4 / system.length).toBeWithin(0.95, 1.05)
  expect(after.tools).toHaveLength(tools.length)
  // The answer, its reasoning and what the provider counted.
  expect(after.parts.replies).toBeGreaterThan(0)
  expect(after.parts.reasoning).toBeGreaterThanOrEqual(100)
  expect(after.measured).toBe(12_300)
  expect(after.used).toBe(Object.values(after.parts).reduce((sum, tokens) => sum + tokens, 0))
})

test('/context works as text as well', async () => {
  const prepared = await prepareTurnInput(runtime, '/context', { modelId: 'x/model' })
  if (prepared.kind !== 'local') throw new Error('expected a local command')
  expect(prepared.output).toMatch(/\*\*Context: [\d.]+k of 128\.0k tokens/)
  expect(prepared.output).toContain('| Project docs |')
  expect(prepared.contextBreakdown).toEqual((await describeContext(runtime, { modelId: 'x/model' })).breakdown)
})

const breakdown = (parts: Partial<Record<ContextPart, number>>, rest: Partial<ContextBreakdown> = {}): ContextBreakdown => {
  const all = { ...Object.fromEntries(CONTEXT_PARTS.map((part) => [part, 0])) as Record<ContextPart, number>, ...parts }
  return {
    parts: all, tools: [], results: [], items: [], used: Object.values(all).reduce((sum, tokens) => sum + tokens, 0),
    max: 100_000, compactAt: 85_000, measured: null, hasUnknownMcpTools: false, ...rest,
  }
}

test('advises only when there is something to gain', () => {
  expect(adviseOnContext(breakdown({ instructions: 4_000, tools: 8_000, messages: 500 }))).toEqual([])
  const advice = adviseOnContext(breakdown(
    { mcp: 20_000, docs: 9_000, results: 50_000 },
    { results: [{ name: 'Commands', tokens: 50_000 }], items: [{ name: 'Running command: bun test', tokens: 45_000 }] },
  )).join('\n')
  for (const text of ['Nearly full', '`/mcp`', 'AGENTS.md', 'above all commands', 'Running command: bun test']) expect(advice).toContain(text)
})

test('the bar shows every part and never grows over its end', () => {
  const crowded = Object.fromEntries(CONTEXT_PARTS.map((part) => [part, 10])) as Record<ContextPart, number>
  for (const results of [10, 99_000, 150_000]) {
    const bar = layoutBar({ ...crowded, results }, 100_000, 40)
    expect(bar).toHaveLength(CONTEXT_PARTS.length)
    expect(bar.reduce((sum, { cells }) => sum + cells, 0)).toBeLessThanOrEqual(40)
  }
})
