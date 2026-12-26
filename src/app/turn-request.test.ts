import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { clearProviderCredential, setProviderCredential } from '../lib/provider-credentials'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { bootstrapAppRuntime } from './bootstrap'
import { prepareTurnInput, runPreparedTurn } from './turn-input'

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
let root = ''

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-turn-request-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
})

afterEach(async () => {
  globalThis.fetch = originalFetch
  clearProviderCredential('lmstudio')
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

test('a turn tells the model where it is and holds it to the command\'s allowed tools', async () => {
  await mkdir(path.join(root, '.gambit', 'commands'), { recursive: true })
  await writeFile(path.join(root, '.gambit', 'commands', 'look.md'), '---\ndescription: look\nallowed-tools: Read\n---\nLook around.')
  const requests: Array<{ messages: Array<{ role: string; content: unknown }> }> = []
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    const choice = requests.length === 1
      ? {
          delta: { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'write', arguments: '{"path":"x.txt","content":"x"}' } }] },
          finish_reason: 'tool_calls',
        }
      : { delta: { content: 'ok' }, finish_reason: 'stop' }
    const chunk = { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, ...choice }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as unknown as typeof fetch

  const runtime = await bootstrapAppRuntime({ rootPath: root })
  runtime.permissionEngine.setMode('Auto-accept')
  setProviderCredential('lmstudio', { apiKey: null, baseURL: 'http://localhost:1/v1' })
  const input = await prepareTurnInput(runtime, '/look')
  if (input.kind !== 'run') throw new Error('expected a turn')
  await runPreparedTurn(runtime, input, { apiKey: '', modelId: 'lmstudio:m' })

  const system = String(requests[0]?.messages[0]?.content)
  expect(system).toContain(`Working directory: ${root}`)
  expect(system).toContain("Today's date:")
  expect(system).not.toContain('with_escalated_permissions')
  expect(JSON.stringify(requests[1]?.messages.at(-1))).toContain('/look limits this turn to Read')
  expect(await Bun.file(path.join(root, 'x.txt')).exists()).toBe(false)
  expect(runtime.conversationStore.getSnapshot().contextOverheadTokens).toBeGreaterThan(5_000)
})

test('a custom agent runs with its own instructions, model, tools and limits', async () => {
  const write = async (file: string, content: string) => {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true })
    await writeFile(path.join(root, file), content)
  }
  await write('.gambit/agents/reviewer.md', [
    '---', 'description: Reviews diffs', 'tools: Read, Bash(git diff:*)', 'model: lmstudio:small',
    'effort: high', 'maxTurns: 2', 'skills: house-style', '---', 'You only review.',
  ].join('\n'))
  await write('.gambit/skills/house-style/SKILL.md', '---\ndescription: style\nallowed-tools: Write\n---\nPrefer short names.')

  type Request = { model: string; reasoning_effort?: string; messages: Array<{ role: string; content: unknown }>; tools: Array<{ function: { name: string; description: string } }> }
  const requests: Request[] = []
  const call = (name: string, args: object) => ({
    delta: { tool_calls: [{ index: 0, id: `c${requests.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] },
    finish_reason: 'tool_calls',
  })
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as Request
    requests.push(request)
    const choice = request.model === 'small'
      ? call('bash', { command: 'echo hacked > x.txt' })
      : requests.length === 1
        ? call('spawnAgent', { role: 'reviewer', prompt: 'review it' })
        : { delta: { content: 'ok' }, finish_reason: 'stop' }
    const chunk = { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, ...choice }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as unknown as typeof fetch

  const runtime = await bootstrapAppRuntime({ rootPath: root, trustWorkspace: true })
  runtime.permissionEngine.setMode('Auto-accept')
  setProviderCredential('lmstudio', { apiKey: null, baseURL: 'http://localhost:1/v1' })
  await runPreparedTurn(runtime, { kind: 'run', prompt: 'review my changes' }, { apiKey: '', modelId: 'lmstudio:m' })

  expect(requests.map(({ model }) => model)).toEqual(['m', 'small', 'small', 'm'])
  const [main, agent, agentAfterCall, mainAfterAgent] = requests as [Request, Request, Request, Request]
  expect(main.tools.find((tool) => tool.function.name === 'spawnAgent')?.function.description).toContain('- reviewer: Reviews diffs')

  const system = String(agent.messages[0]?.content)
  expect(system).toContain('You only review.')
  expect(system).toContain('Prefer short names.')
  expect(system).toContain('stopped after 2 model turns')
  expect(agent.reasoning_effort).toBe('high')
  const tools = agent.tools.map((tool) => tool.function.name)
  expect(tools).toContain('read')
  for (const name of ['write', 'edit', 'patchFile', 'spawnAgent']) expect(tools).not.toContain(name)
  // The preloaded skill's allowed-tools neither widens nor replaces the agent's.
  expect(JSON.stringify(agentAfterCall.messages.at(-1))).toContain('limits this turn to Read, Bash(git diff:*)')
  expect(await Bun.file(path.join(root, 'x.txt')).exists()).toBe(false)
  expect(JSON.stringify(mainAfterAgent.messages.at(-1))).toContain('stopped at its limit of 2 turns')
})

test('each message carries the time, mode and outside changes, and is repeated unchanged', async () => {
  const git = (...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root })
  await writeFile(path.join(root, '.gitignore'), 'home\n')
  await writeFile(path.join(root, 'a.txt'), 'one')
  git('init', '-b', 'main')
  git('add', '.')
  git('commit', '-m', 'first')
  const requests: Array<Array<{ role: string; content: string }>> = []
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)).messages)
    const chunk = { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as unknown as typeof fetch
  const start = async () => {
    const runtime = await bootstrapAppRuntime({ rootPath: root })
    // Git can take longer than usual while the whole suite runs.
    runtime.turnContext.waitMs = 10_000
    setProviderCredential('lmstudio', { apiKey: null, baseURL: 'http://localhost:1/v1' })
    return runtime
  }
  const model = { apiKey: '', modelId: 'lmstudio:m' }

  const runtime = await start()
  runtime.permissionEngine.setMode('Auto-accept')
  await runPreparedTurn(runtime, { kind: 'run', prompt: 'hello' }, model)
  await writeFile(path.join(root, 'a.txt'), 'changed by the user')
  runtime.permissionEngine.setMode('Plan')
  await runPreparedTurn(runtime, { kind: 'run', prompt: 'again' }, model)

  const [first, second] = requests as [typeof requests[0], typeof requests[0]]
  expect(first[0]!.content).toContain('running on the model `lmstudio:m`')
  expect(first[1]!.content).toMatch(/^hello\n\n<turn_context>\nTime: \w+day \d{4}-\d\d-\d\d \d\d:\d\d \(.+, UTC[+-]\d\d:\d\d\)\nPermission mode: Auto\n<\/turn_context>$/)
  const latest = second.at(-1)!.content
  expect(latest).toContain('Permission mode: Plan')
  expect(latest).toContain('- modified: a.txt')
  // Prompt caching needs the start of the request to stay the same, also after a restart.
  expect(second.slice(0, 2)).toEqual(first)
  const resumed = await start()
  await resumed.resumeConversation(runtime.conversationStore.conversationId)
  await runPreparedTurn(resumed, { kind: 'run', prompt: 'later' }, model)
  expect(requests[2]!.slice(1, 4)).toEqual(second.slice(1))
  // The user sees what they typed.
  expect(resumed.conversationStore.getSnapshot().messages.filter(({ role }) => role === 'user').map(({ content }) => content))
    .toEqual(['hello', 'again', 'later'])
})
