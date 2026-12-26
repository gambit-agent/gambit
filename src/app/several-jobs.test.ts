import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { clearProviderCredential, setProviderCredential } from '../lib/provider-credentials'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import { AGENT_REPORT_TURN, runPreparedTurn } from './turn-input'

/** The user sends more work while the main agent waits for agents. */

type Message = { role: string; content: unknown }
type Reply = string | { tool: string; args: object }

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
const model = { apiKey: '', modelId: 'lmstudio:m' }
let root = ''
let runtime: AppRuntime
let queue: string[] = []
let mainRequests: Message[][] = []
/** Lets the agent whose prompt contains the key finish. */
let jobs: Record<string, PromiseWithResolvers<void>> = {}

const text = (message: Message | undefined) =>
  typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content ?? '')

/** `replies` answers the main conversation, one request after the other. */
async function start(replies: Array<Reply | ((messages: Message[]) => Reply)>): Promise<void> {
  let calls = 0
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    const messages = (JSON.parse(String(init?.body)) as { messages: Message[] }).messages.filter(({ role }) => role !== 'system')
    const prompt = text(messages[0])
    let answer: Reply
    if (prompt.startsWith('AGENT')) {
      const name = prompt.split(' ')[1]!
      await Promise.race([
        (jobs[name] ??= Promise.withResolvers()).promise,
        new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
      ])
      answer = `result of ${name}`
    } else {
      mainRequests.push(messages)
      const reply = replies[mainRequests.length - 1] ?? 'ok'
      answer = typeof reply === 'function' ? reply(messages) : reply
    }
    const choice = typeof answer === 'string'
      ? { delta: { content: answer }, finish_reason: 'stop' }
      : {
          delta: { tool_calls: [{ index: 0, id: `c${calls++}`, type: 'function', function: { name: answer.tool, arguments: JSON.stringify(answer.args) } }] },
          finish_reason: 'tool_calls',
        }
    const chunk = { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, ...choice }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as unknown as typeof fetch
  runtime = await bootstrapAppRuntime({ rootPath: root })
  runtime.permissionEngine.setMode('Auto-accept')
  runtime.steering.setSource(() => queue.splice(0))
  setProviderCredential('lmstudio', { apiKey: null, baseURL: 'http://localhost:1/v1' })
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-jobs-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
  queue = []
  mainRequests = []
  jobs = {}
})

afterEach(async () => {
  for (const job of Object.values(jobs)) job.resolve()
  await runtime.agentTaskRunner.waitForDetached(runtime.conversationStore.conversationId)
  globalThis.fetch = originalFetch
  clearProviderCredential('lmstudio')
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const send = (message: string) => {
  queue.push(message)
  runtime.steering.notifyQueued()
}
const turn = (prompt: string, signal?: AbortSignal) => runPreparedTurn(runtime, { kind: 'run', prompt }, { ...model, signal })
const agents = () => runtime.taskRuntime.getSnapshot().tasks.filter(({ kind }) => kind === 'agent')
const until = async (condition: () => boolean) => {
  while (!condition()) await Bun.sleep(5)
}
const finish = async (name: string) => {
  jobs[name]!.resolve()
  await until(() => runtime.agentReports.getSnapshot().pending.some((report) => report.includes(`result of ${name}`)))
}
const spawn = (name: string, extra: object = {}): Reply =>
  ({ tool: 'spawnAgent', args: { role: 'worker', prompt: `AGENT ${name}`, description: `Job ${name}`, ...extra } })

test('a second job starts while the first is being waited for, and both report', async () => {
  await start([spawn('one'), spawn('two', { background: true }), 'Both are running.'])
  const running = turn('do job one')
  await until(() => 'one' in jobs)
  send('also do job two')
  // The turn ends although neither job has.
  expect((await running).assistantOutput).toBe('Both are running.')
  await until(() => 'two' in jobs)

  const second = mainRequests[1]!
  expect(text(second.at(-2))).toContain('"Job one" (worker agent task')
  expect(text(second.at(-2))).toContain('keeps working in the background')
  expect(text(second.at(-1))).toContain('also do job two')
  expect(agents().map(({ title, status, background }) => [title, status, background]).sort()).toEqual([
    ['Job one', 'running', true], ['Job two', 'running', true],
  ])

  // Asked in between, the model knows where both stand.
  await turn('how is it going?')
  const question = text(mainRequests.at(-1)!.at(-1))
  expect(question).toMatch(/Working in the background:\n- "Job one" \(agent task .+, running .+\)[^\n]*\n- "Job two"/)

  await finish('two')
  await runPreparedTurn(runtime, AGENT_REPORT_TURN, model)
  const report = text(mainRequests.at(-1)!.at(-1))
  expect(report).toContain('Background agent "Job two" finished')
  expect(report).toMatch(/Still working: "Job one" \(task [^,]+\)$/)
  await finish('one')
  expect(runtime.agentReports.getSnapshot().pending).toHaveLength(1)
  expect(runtime.agentReports.getSnapshot().pending[0]).not.toContain('Still working')
})

test('stopping the turn no longer stops a job that moved to the background', async () => {
  const controller = new AbortController()
  const blocked = Promise.withResolvers<void>()
  await start([spawn('one'), () => {
    blocked.resolve()
    return spawn('two')
  }])
  const running = turn('do job one', controller.signal)
  await until(() => 'one' in jobs)
  send('and two')
  await blocked.promise
  await until(() => 'two' in jobs)
  controller.abort()
  await running
  await until(() => agents().some(({ title, status }) => title === 'Job two' && status === 'cancelled'))
  expect(agents().find(({ title }) => title === 'Job one')?.status).toBe('running')
  await finish('one')
})

test('a batch hands over what is done and moves only the rest', async () => {
  const batch = ['one', 'two'].map((name) => ({ role: 'worker', prompt: `AGENT ${name}`, description: `Job ${name}` }))
  await start([{ tool: 'runAgents', args: { agents: batch } }, 'ok'])
  const running = turn('do both')
  await until(() => 'one' in jobs && 'two' in jobs)
  jobs.one!.resolve()
  await until(() => agents().some(({ status }) => status === 'completed'))
  send('something else')
  await running
  const result = text(mainRequests[1]!.at(-2))
  expect(result).toContain('result of one')
  expect(result).toContain('- "Job two" (task')
  await finish('two')
  // The first was handed over already.
  expect(runtime.agentReports.getSnapshot().pending).toHaveLength(1)
})

test('waiting for background agents ends too, and their results are reported later', async () => {
  await start([
    spawn('one', { background: true }),
    () => ({ tool: 'waitForTasks', args: { taskIds: agents().map(({ id }) => id) } }),
    'ok',
  ])
  const running = turn('do job one')
  await until(() => runtime.taskRuntime.isAwaited(agents()[0]?.id ?? ''))
  send('hello?')
  await running
  expect(text(mainRequests[2]!.at(-2))).toContain('you are not waiting any longer')
  await finish('one')
})

test('a result is never lost when it arrives as the user writes', async () => {
  for (let round = 0; round < 15; round += 1) {
    mainRequests = []
    jobs = {}
    await start([spawn('one'), 'ok'])
    const running = turn('go')
    await until(() => 'one' in jobs)
    jobs.one!.resolve()
    await Bun.sleep(round)
    send('hi')
    await running
    await runtime.agentTaskRunner.waitForDetached(runtime.conversationStore.conversationId)
    const delivered = mainRequests.at(-1)!.filter((message) => text(message).includes('result of one')).length
    const reported = runtime.agentReports.getSnapshot().pending.filter((report) => report.includes('result of one')).length
    expect(delivered + reported).toBe(1)
    queue = []
  }
}, 30_000)
