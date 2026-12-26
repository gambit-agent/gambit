import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { clearProviderCredential, setProviderCredential } from '../lib/provider-credentials'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import { AGENT_REPORT_TURN, runPreparedTurn } from './turn-input'

/** Whole turns against a fake provider: the wire is where a lost message shows. */

type Message = { role: string; content: unknown }
type Reply = { text: string } | { tool: string; args: object }

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
const model = { apiKey: '', modelId: 'lmstudio:m' }
let root = ''

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-messaging-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
})

afterEach(async () => {
  globalThis.fetch = originalFetch
  clearProviderCredential('lmstudio')
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

/** Agents are told apart from the main conversation by their first message. */
function provide(reply: (who: 'main' | 'agent', messages: Message[]) => Reply | Promise<Reply>): void {
  let calls = 0
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    const messages = (JSON.parse(String(init?.body)) as { messages: Message[] }).messages.filter(({ role }) => role !== 'system')
    const answer = await reply(text(messages[0]).startsWith('AGENT') ? 'agent' : 'main', messages)
    const choice = 'text' in answer
      ? { delta: { content: answer.text }, finish_reason: 'stop' }
      : {
          delta: { tool_calls: [{ index: 0, id: `c${calls++}`, type: 'function', function: { name: answer.tool, arguments: JSON.stringify(answer.args) } }] },
          finish_reason: 'tool_calls',
        }
    const chunk = { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, ...choice }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as unknown as typeof fetch
}

function text(message: Message | undefined): string {
  return typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content ?? '')
}

async function start(): Promise<AppRuntime> {
  const runtime = await bootstrapAppRuntime({ rootPath: root })
  runtime.permissionEngine.setMode('Auto-accept')
  setProviderCredential('lmstudio', { apiKey: null, baseURL: 'http://localhost:1/v1' })
  return runtime
}

const agents = (runtime: AppRuntime) => runtime.taskRuntime.getSnapshot().tasks.filter((task) => task.kind === 'agent')

test('a finished agent continues with what it already knows, also after a restart', async () => {
  await writeFile(path.join(root, 'secret.txt'), 'the code is 4711')
  const agentRequests: Message[][] = []
  let taskId = ''
  let mainCalls = 0
  provide((who, messages) => {
    if (who === 'agent') {
      agentRequests.push(messages)
      if (agentRequests.length === 1) return { tool: 'read', args: { path: 'secret.txt' } }
      return { text: `answer ${agentRequests.length}` }
    }
    mainCalls += 1
    if (mainCalls === 1) return { tool: 'spawnAgent', args: { role: 'worker', prompt: 'AGENT read it' } }
    if (mainCalls === 3) return { tool: 'sendMessage', args: { taskId, message: 'and what was the code?' } }
    return { text: text(messages.at(-1)) }
  })

  const first = await start()
  await runPreparedTurn(first, { kind: 'run', prompt: 'go' }, model)
  taskId = agents(first)[0]!.id
  const conversationId = first.conversationStore.conversationId

  const second = await start()
  await second.resumeConversation(conversationId)
  const turn = await runPreparedTurn(second, { kind: 'run', prompt: 'ask it' }, model)

  const resumed = agentRequests.at(-1)!
  expect(resumed.map(({ role }) => role)).toEqual(['user', 'assistant', 'tool', 'assistant', 'user'])
  expect(text(resumed[2])).toContain('4711')
  expect(text(resumed[4])).toBe('and what was the code?')
  expect(turn.assistantOutput).toContain('answer 3')
  // The same task, not a new one.
  expect(agents(second).map(({ id, status }) => [id, status])).toEqual([[taskId, 'completed']])
})

test('a working agent reads a message before its next step', async () => {
  const release = Promise.withResolvers<void>()
  const agentRequests: Message[][] = []
  provide(async (who, messages) => {
    if (who === 'main') return { text: 'ok' }
    agentRequests.push(messages)
    if (agentRequests.length > 1) return { text: 'done' }
    await release.promise
    return { tool: 'glob', args: { pattern: '*' } }
  })
  const runtime = await start()
  const shared = { ...model, baseSystemPrompt: '', agentExecutionOptions: { ...model, baseSystemPrompt: '' } }
  const { task } = await runtime.agentTaskRunner.run({ ...shared, role: 'worker', prompt: 'AGENT look', background: true })
  while (agentRequests.length === 0) await Bun.sleep(5)
  expect(await runtime.agentTaskRunner.message({ ...shared, taskId: task.id, message: 'only the docs' })).toMatchObject({ delivered: true })
  release.resolve()
  await runtime.agentTaskRunner.waitForDetached()

  expect(agentRequests).toHaveLength(2)
  expect(text(agentRequests[1]!.at(-1))).toContain('only the docs')
  expect(text(agentRequests[1]!.at(-1))).toContain('from the agent that started you')
  // It is also visible in the agent's transcript.
  expect(await Bun.file(task.transcriptPath!).text()).toContain('only the docs')
})

test('a background result reaches the running turn, or starts the next one', async () => {
  const mainRequests: Message[][] = []
  let runtime: AppRuntime | undefined
  let releaseSecond = Promise.withResolvers<void>()
  provide(async (who, messages) => {
    if (who === 'agent') {
      if (text(messages[0]).includes('two')) await releaseSecond.promise
      return { text: `result of ${text(messages[0])}` }
    }
    mainRequests.push(messages)
    if (mainRequests.length === 1) return { tool: 'spawnAgent', args: { role: 'worker', prompt: 'AGENT one', background: true } }
    if (mainRequests.length === 2) {
      while (runtime!.agentReports.getSnapshot().pending.length === 0) await Bun.sleep(5)
      return { tool: 'spawnAgent', args: { role: 'worker', prompt: 'AGENT two', background: true } }
    }
    return { text: 'noted' }
  })
  runtime = await start()
  await runPreparedTurn(runtime, { kind: 'run', prompt: 'go' }, model)

  // The first finished mid-turn and was handed over before the third request.
  const third = mainRequests[2]!.map(text).filter((entry) => entry.includes('result of AGENT one'))
  expect(third).toHaveLength(1)
  expect(third[0]).toContain('not written by the user')
  expect(runtime.agentReports.getSnapshot()).toEqual({ pending: [], paused: false })

  releaseSecond.resolve()
  await runtime.agentTaskRunner.waitForDetached(runtime.conversationStore.conversationId)
  expect(runtime.agentReports.getSnapshot().pending).toHaveLength(1)

  await runPreparedTurn(runtime, AGENT_REPORT_TURN, model)
  const history = mainRequests.at(-1)!.map(text)
  for (const name of ['one', 'two']) {
    expect(history.filter((entry) => entry.includes(`result of AGENT ${name}`))).toHaveLength(1)
  }
  // Nothing pretends the user said something.
  expect(runtime.conversationStore.getSnapshot().messages.filter(({ role }) => role === 'user')).toHaveLength(1)
  expect(runtime.agentReports.getSnapshot().pending).toHaveLength(0)
  releaseSecond = Promise.withResolvers()
})

test('a resumed agent goes back to its own worktree', async () => {
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  }
  await writeFile(path.join(root, 'a.txt'), 'original')
  await writeFile(path.join(root, '.gitignore'), 'home\n')
  git('init', '-b', 'main')
  git('add', '.')
  git('commit', '-m', 'first')
  let step = 0
  provide(() => [
    { tool: 'write', args: { path: 'b.txt', content: 'from the first run' } },
    { text: 'written' },
    { tool: 'read', args: { path: 'b.txt' } },
    { text: 'read' },
  ][step++]!)
  const runtime = await start()
  await mkdir(path.join(root, 'home'), { recursive: true })
  const shared = { ...model, baseSystemPrompt: '', background: false }
  const { task, worktree } = await runtime.agentTaskRunner.run({ ...shared, role: 'worker', prompt: 'AGENT write', isolation: 'worktree' })
  const reply = await runtime.agentTaskRunner.message({ ...shared, taskId: task.id, message: 'check it' })

  if (reply.delivered) throw new Error('expected a resumed run')
  expect(reply.worktree?.path).toBe(worktree!.path)
  expect(await Bun.file(task.transcriptPath!).text()).toMatch(/"tool-result".*from the first run/)
  expect(await Bun.file(path.join(root, 'b.txt')).exists()).toBe(false)
}, 30_000)
