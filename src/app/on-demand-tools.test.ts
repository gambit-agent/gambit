import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { addMCPServer, setMCPConfigPathOverride } from '../lib/mcp-config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { cleanupAllMCPClients, invalidateMCPDiscoveryCache } from '../tools/mcp'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import { describeContext } from './context-report'
import { runPreparedTurn } from './turn-input'

/** The real app and a real MCP server process. Only the model is scripted. */

interface SentRequest {
  tools: Array<{ function: { name: string; description: string } }>
  messages: Array<{ role: string; content: unknown; tool_calls?: Array<{ function: { name: string; arguments: string } }> }>
}
type Reply = { text: string } | { name: string; args: object }

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
let root = ''
let runtime: AppRuntime
let requests: SentRequest[] = []
let replies: Reply[] = []
/** What agents answer, one after the other. */
let agentRequests: SentRequest[] = []
let agentReplies: Reply[] = []

const TITLE = { owner: 'me', repo: 'app', title: 'Crash on start' }

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-on-demand-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
  setMCPConfigPathOverride(path.join(root, 'mcp-servers.json'))
  invalidateMCPDiscoveryCache()
  addMCPServer({
    name: 'forge', type: 'stdio', command: process.execPath, enabled: true,
    args: [path.resolve(import.meta.dir, '../../scripts/mcp-many-tools-server.ts')],
  })
  requests = []
  agentRequests = []
  agentReplies = []
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    if (!init?.body) return Response.json({ data: [] })
    const request = JSON.parse(String(init.body)) as SentRequest
    const isAgent = JSON.stringify(request.messages.find(({ role }) => role === 'user')).includes('AGENT JOB')
    const sent = isAgent ? agentRequests : requests
    sent.push(request)
    const next = (isAgent ? agentReplies : replies).shift() ?? { text: 'done' }
    const delta = 'text' in next
      ? { content: next.text }
      : { tool_calls: [{ index: 0, id: `call-${isAgent}-${sent.length}`, type: 'function', function: { name: next.name, arguments: JSON.stringify(next.args) } }] }
    const chunk = {
      id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm',
      choices: [{ index: 0, delta, finish_reason: 'text' in next ? 'stop' : 'tool_calls' }],
      usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
    }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch
  runtime = await bootstrapAppRuntime({ rootPath: root })
  runtime.permissionEngine.setMode('Auto-accept')
})
afterEach(async () => {
  await cleanupAllMCPClients()
  invalidateMCPDiscoveryCache()
  setMCPConfigPathOverride(undefined)
  await runtime.usage.flush()
  globalThis.fetch = originalFetch
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const run = async (prompt: string, ...script: Reply[]) => {
  replies = script
  await runPreparedTurn(runtime, { kind: 'run', prompt }, { apiKey: 'k', modelId: 'x/model' })
  await Bun.sleep(5)
}
const toolMessages = () => runtime.conversationStore.getSnapshot().messages.filter(({ role }) => role === 'tool')
const callsIn = ({ messages }: SentRequest) => messages.flatMap(({ tool_calls = [] }) => tool_calls.map(({ function: call }) => call.name))

test('a server tool is found and used without the list of tools ever changing', async () => {
  await run('File a bug',
    { name: 'findTools', args: { names: ['create_issue'] } },
    { name: 'useTool', args: { name: 'mcp__forge__create_issue', arguments: TITLE } },
    { text: 'Filed.' })
  await run('And another', { name: 'mcp__forge__create_issue', args: { ...TITLE, title: 'Second' } }, { text: 'Filed too.' })

  expect(requests).toHaveLength(5)
  const [first] = requests
  const names = first!.tools.map(({ function: { name } }) => name)
  expect(names).toContain('read')
  expect(names).toContain('findTools')
  expect(names.filter((name) => name.includes('mcp'))).toEqual([])
  expect(first!.tools.find(({ function: { name } }) => name === 'findTools')?.function.description).toContain('- mcp__forge__*: create_issue, update_issue')
  // The tools come first in a request, so any change would cost the whole prompt cache.
  for (const { tools } of requests) expect(tools).toEqual(first!.tools)

  expect(toolMessages().map(({ metadata }) => [metadata?.toolName, metadata?.toolStatus])).toEqual([
    ['findTools', 'completed'], ['mcp__forge__create_issue', 'completed'], ['mcp__forge__create_issue', 'completed'],
  ])
  expect(String(toolMessages()[0]?.metadata?.toolResult)).toContain('Title of the issue.')
  expect(toolMessages()[1]?.metadata).toMatchObject({ toolArgs: TITLE, toolResult: `create_issue done: ${JSON.stringify(TITLE)}` })
  // The second one was called by its own name, which still worked.
  expect(String(toolMessages()[2]?.metadata?.toolResult)).toContain('Second')
  // Whatever is shown, the model gets back the calls it can make.
  expect(callsIn(requests.at(-1)!)).toEqual(['findTools', 'useTool', 'useTool'])
})

test('the conversation goes on the same way after a restart', async () => {
  await run('File a bug', { name: 'useTool', args: { name: 'mcp__forge__create_issue', arguments: TITLE } }, { text: 'Filed.' })
  const { conversationId } = runtime.conversationStore
  await runtime.usage.flush()
  runtime = await bootstrapAppRuntime({ rootPath: root })
  await runtime.conversationStore.openConversation(conversationId)
  await run('Thanks')
  const { messages } = requests.at(-1)!
  const [call] = messages.flatMap(({ tool_calls = [] }) => tool_calls)
  expect(call?.function.name).toBe('useTool')
  expect(JSON.parse(call!.function.arguments)).toEqual({ name: 'mcp__forge__create_issue', arguments: TITLE })
})

test('rules for a server apply to its tools', async () => {
  await runtime.permissionEngine.rules?.add('deny', 'mcp__forge__create_secret')
  await run('Do it',
    { name: 'useTool', args: { name: 'mcp__forge__create_secret', arguments: { owner: 'me', repo: 'app' } } },
    { name: 'useTool', args: { name: 'mcp__forge__list_secret', arguments: { owner: 'me', repo: 'app' } } },
    { text: 'ok' })
  expect(toolMessages().map(({ metadata }) => metadata?.toolStatus)).toEqual(['failed', 'completed'])
})

test('/context tells what is left out', async () => {
  await run('Hello')
  const { output, breakdown } = await describeContext(runtime, { modelId: 'x/model' })
  expect(breakdown.parts.mcp).toBe(0)
  expect(breakdown.onDemand?.count).toBe(54)
  expect(breakdown.onDemand?.tokens).toBeGreaterThan(5_000)
  expect(output).toMatch(/54 more tools are loaded only when needed, which keeps [\d.]+k tokens out of every request/)
})

const toolNames = (request?: SentRequest) => request?.tools.map(({ function: { name } }) => name) ?? []
const spawn = (role: string, script: Reply[] = []): Reply => {
  agentReplies = script
  return { name: 'spawnAgent', args: { role, prompt: 'AGENT JOB', description: 'Job', background: false } }
}

test('an agent finds and uses server tools, and its transcript shows them', async () => {
  await run('Delegate', spawn('worker', [
    { name: 'findTools', args: { query: 'create issue' } },
    { name: 'useTool', args: { name: 'mcp__forge__create_issue', arguments: TITLE } },
    { name: 'mcp__forge__get_issue', args: { owner: 'me', repo: 'app' } },
    { text: 'filed' },
  ]))
  expect(agentRequests).toHaveLength(4)
  expect(toolNames(agentRequests[0])).toContain('findTools')
  const list = agentRequests[0]!.tools.find(({ function: { name } }) => name === 'findTools')!.function.description
  expect(list).toContain('- mcp__forge__*: create_issue')
  // Managing servers stays with the conversation.
  expect(list).not.toContain('-mcp-')
  expect(agentRequests.at(-1)!.tools).toEqual(agentRequests[0]!.tools)
  expect(JSON.stringify(agentRequests[2]!.messages.at(-1))).toContain('create_issue done')
  expect(JSON.stringify(agentRequests[3]!.messages.at(-1))).toContain('get_issue done')

  const [task] = runtime.taskRuntime.getSnapshot().tasks
  const transcript = await Bun.file(String(task?.transcriptPath)).text()
  expect(transcript).toContain('"toolName":"mcp__forge__create_issue"')
  expect(transcript).not.toContain('"toolName":"useTool"')
})

test('agents get no more than their role, their file or their caller allows', async () => {
  await Bun.write(path.join(root, '.gambit/agents/filer.md'), '---\ndescription: Files\ntools: Read, mcp__forge__create_issue\n---\nFile it.')
  await Bun.write(path.join(root, '.gambit/agents/lead.md'), '---\ndescription: Leads\ntools: Read, Agent\n---\nLead.')
  await Bun.write(path.join(root, '.gambit/agents/careful.md'), '---\ndescription: d\ndisallowedTools: mcp__forge\n---\n')

  await run('Look around', spawn('explorer'))
  expect(toolNames(agentRequests.at(-1)).filter((name) => /mcp|findTools|useTool/.test(name))).toEqual([])
  // A single tool is not worth a detour.
  await run('File it', spawn('filer'))
  expect(toolNames(agentRequests.at(-1))).toEqual(['read', 'mcp__forge__create_issue'])
  await run('Be careful', spawn('careful'))
  expect(toolNames(agentRequests.at(-1))).toContain('bash')
  expect(toolNames(agentRequests.at(-1)).filter((name) => /mcp|findTools|useTool/.test(name))).toEqual([])

  await runtime.usage.flush()
  runtime = await bootstrapAppRuntime({ rootPath: root, agent: 'lead' })
  runtime.permissionEngine.setMode('Auto-accept')
  await run('Delegate', spawn('worker'))
  expect(toolNames(agentRequests.at(-1))).toContain('read')
  expect(toolNames(agentRequests.at(-1)).filter((name) => /mcp|findTools|useTool|bash/.test(name))).toEqual([])
})

test('an agent asks for permission like the conversation does, and rules hold', async () => {
  await runtime.permissionEngine.rules?.add('deny', 'mcp__forge__create_secret')
  await run('Delegate', spawn('worker', [
    { name: 'useTool', args: { name: 'mcp__forge__create_secret', arguments: { owner: 'me', repo: 'app' } } },
    { text: 'not allowed' },
  ]))
  expect(JSON.stringify(agentRequests[1]!.messages.at(-1))).not.toContain('create_secret done')

  runtime.permissionEngine.setMode('Normal')
  await runtime.permissionEngine.rules?.add('allow', 'Agent')
  const asked: string[] = []
  const unsubscribe = runtime.permissionEngine.subscribe(() => {
    const { activeRequest } = runtime.permissionEngine.getSnapshot()
    if (!activeRequest || asked.includes(activeRequest.id)) return
    asked.push(activeRequest.id, activeRequest.subject)
    void runtime.permissionEngine.resolve(activeRequest.id, 'deny')
  })
  agentRequests = []
  await run('Again', spawn('worker', [
    { name: 'useTool', args: { name: 'mcp__forge__create_issue', arguments: TITLE } },
    { text: 'refused' },
  ]))
  unsubscribe()
  expect(asked).toContain('Call MCP tool forge:create_issue')
  expect(JSON.stringify(agentRequests[1]!.messages.at(-1))).toContain('Permission denied')
})

test('an agent the user writes to directly keeps its server tools', async () => {
  const { agentExecutionOptions } = await runtime.conversationRunner.getDelegationDefaults({ apiKey: 'k', modelId: 'x/model' })
  expect(agentExecutionOptions?.toolIds).toContain('mcp__forge__create_issue')
  expect(agentExecutionOptions?.toolIds).toContain('read')
})
