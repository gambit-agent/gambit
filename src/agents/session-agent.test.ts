import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { bootstrapAppRuntime } from '../app/bootstrap'
import { runPreparedTurn } from '../app/turn-input'
import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { clearProviderCredential, setProviderCredential } from '../lib/provider-credentials'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { DEFAULT_AGENT_DEFINITIONS } from './agent-definitions'
import { parseAgentFile } from './agent-files'
import { agentToolIds } from './agent-tool-policy'
import { allowsSessionTool, applyAgentModel } from './session-agent'

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
let root = ''

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-session-agent-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
})

afterEach(async () => {
  globalThis.fetch = originalFetch
  clearProviderCredential('lmstudio')
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const parse = (frontmatter: string) => parseAgentFile(`---\ndescription: d\n${frontmatter}\n---\nBody`, '/x/a.md', 'project')!
const mainOnly = ['deleteMemory', 'add-mcp-server', 'call-mcp-tool', 'mcp__github__create_issue', 'mcp__docs__search']

test('an agent without limits gets every tool of the conversation', () => {
  for (const agent of [parse(''), parse('tools: "*"'), DEFAULT_AGENT_DEFINITIONS.default]) {
    for (const id of [...agentToolIds, ...mainOnly]) expect(allowsSessionTool(agent, id)).toBe(true)
  }
})

test('running as the session never widens a limited agent', () => {
  const allowed = (agent: Parameters<typeof allowsSessionTool>[0]) =>
    [...agentToolIds, ...mainOnly].filter((id) => id !== 'askUserQuestion' && allowsSessionTool(agent, id))
  expect(allowed(parse('tools: Read, Grep'))).toEqual(['read', 'grep'])
  expect(allowed(parse('tools: Read, mcp__github'))).toEqual(['read', 'mcp__github__create_issue'])
  expect(allowed(parse('tools: Read, mcp__docs__search'))).toEqual(['read', 'mcp__docs__search'])
  for (const agent of [parse('permissionMode: plan'), DEFAULT_AGENT_DEFINITIONS.explorer]) {
    const ids = allowed(agent)
    expect(ids).toContain('read')
    for (const id of ['bash', 'write', ...mainOnly]) expect(ids).not.toContain(id)
  }
  expect(allowed(DEFAULT_AGENT_DEFINITIONS.worker)).not.toContain('deleteMemory')
  // The generic caller would reach the denied server.
  const denied = allowed(parse('disallowedTools: mcp__github, Write'))
  expect(denied).toContain('mcp__docs__search')
  for (const id of ['mcp__github__create_issue', 'call-mcp-tool', 'write', 'patchFile']) expect(denied).not.toContain(id)
  // Old tool names are the same tools.
  expect(allowsSessionTool(parse('tools: Read'), 'writeFile')).toBe(false)
  // Without these nobody could be asked, or leave plan mode.
  expect(allowsSessionTool(parse('tools: Read'), 'exitPlanMode')).toBe(true)
})

test('the agent chooses the model only where it says so', () => {
  const selection = { modelId: 'a/main', reasoningEffort: 'low', providerSlug: 'host' }
  const apply = (frontmatter: string) => applyAgentModel({ definition: parse(frontmatter), instructions: '' }, selection)
  expect(applyAgentModel(null, selection)).toEqual(selection)
  expect(apply('model: sonnet')).toEqual(selection)
  expect(apply('effort: high')).toEqual({ ...selection, reasoningEffort: 'high' })
  expect(apply('model: b/other')).toEqual({ modelId: 'b/other', reasoningEffort: 'low', providerSlug: null })
})

test('a conversation runs as the agent, and what it delegates stays within its limits', async () => {
  await mkdir(path.join(root, '.gambit', 'agents'), { recursive: true })
  await writeFile(path.join(root, '.gambit', 'agents', 'lead.md'), [
    '---', 'description: Leads', 'tools: Read, Agent, Bash(git status:*)', 'maxTurns: 3', '---', 'You lead.',
  ].join('\n'))
  type Request = { messages: Array<{ role: string; content: unknown }>; tools: Array<{ function: { name: string } }> }
  const requests: Request[] = []
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as Request
    requests.push(request)
    const call = (name: string, args: object) => ({
      delta: { tool_calls: [{ index: 0, id: `c${requests.length}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] },
      finish_reason: 'tool_calls',
    })
    const choice = [
      call('bash', { command: 'echo x > made.txt' }),
      call('spawnAgent', { role: 'worker', prompt: 'work' }),
      { delta: { content: 'worked' }, finish_reason: 'stop' },
    ][requests.length - 1] ?? call('read', { path: '.' })
    const chunk = { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, ...choice }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as unknown as typeof fetch

  const runtime = await bootstrapAppRuntime({ rootPath: root, agent: 'lead' })
  runtime.permissionEngine.setMode('Auto-accept')
  setProviderCredential('lmstudio', { apiKey: null, baseURL: 'http://localhost:1/v1' })
  const turn = await runPreparedTurn(runtime, { kind: 'run', prompt: 'go' }, { apiKey: '', modelId: 'lmstudio:m' })

  const [main, afterBash, worker] = requests as [Request, Request, Request]
  const system = String(main.messages[0]?.content)
  expect(system).toContain('You lead.')
  expect(system).toContain('You are Gambit')
  const names = main.tools.map((tool) => tool.function.name)
  for (const name of ['read', 'bash', 'spawnAgent', 'sendMessage', 'askUserQuestion']) expect(names).toContain(name)
  for (const name of ['write', 'edit', 'deleteMemory', 'call-mcp-tool', 'workflow']) expect(names).not.toContain(name)
  expect(JSON.stringify(afterBash.messages.at(-1))).toContain('limits this turn to')
  expect(await Bun.file(path.join(root, 'made.txt')).exists()).toBe(false)
  // A worker can write; one started by this agent cannot, nor is it the lead.
  expect(worker.tools.map((tool) => tool.function.name)).not.toContain('write')
  expect(String(worker.messages[0]?.content)).not.toContain('You lead.')
  // bash, spawnAgent, read: the third step is the last.
  expect(requests).toHaveLength(4)
  expect(turn.assistantOutput).toContain('3-step limit')
})

test('an agent that does not exist stops the start', async () => {
  await expect(bootstrapAppRuntime({ rootPath: root, agent: 'nope' })).rejects.toThrow('Unknown agent role: nope. Available:')
  await expect(bootstrapAppRuntime({ rootPath: root, agent: '' })).rejects.toThrow('--agent needs the name')
})
