import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { clearProviderCredential, setProviderCredential } from '../lib/provider-credentials'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import { AGENT_REPORT_TURN, prepareTurnInput, runPreparedTurn } from './turn-input'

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
/** When set, agents follow this script instead of waiting to be released. */
let agentReplies: Reply[] | null = null
let agentRequests: Message[][] = []

const text = (message: Message | undefined) =>
  typeof message?.content === 'string' ? message.content : JSON.stringify(message?.content ?? '')

/** `replies` answers the main conversation, one request after the other. */
async function start(replies: Array<Reply | ((messages: Message[]) => Reply)>): Promise<void> {
  let calls = 0
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    const messages = (JSON.parse(String(init?.body)) as { messages: Message[] }).messages.filter(({ role }) => role !== 'system')
    const prompt = text(messages[0])
    let answer: Reply
    if (agentReplies && prompt.startsWith('AGENT')) {
      agentRequests.push(messages)
      answer = agentReplies[agentRequests.length - 1] ?? 'agent done'
    } else if (prompt.startsWith('AGENT')) {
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
  agentReplies = null
  agentRequests = []
})

afterEach(async () => {
  for (const job of Object.values(jobs)) job.resolve()
  await runtime.taskRuntime.stopAll()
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

/** Commands wait for this file, so that nothing depends on how fast a shell starts. */
const release = (name: string) => Bun.write(path.join(root, name), '')
const whenFile = (name: string, then: string) => `until [ -f ${name} ]; do sleep 0.05; done; ${then}`
const running = (kind: string) => runtime.taskRuntime.getSnapshot().tasks.find((task) => task.kind === kind && task.status === 'running')
const reported = () => runtime.agentReports.getSnapshot().pending

test('a long command steps aside, and its result is reported', async () => {
  await start([{ tool: 'bash', args: { command: whenFile('go', 'echo 12 tests passed') } }, 'Sure.'])
  const first = turn('run the tests')
  await until(() => Boolean(running('shell')))
  send('what is 1+1?')
  expect((await first).assistantOutput).toBe('Sure.')
  expect(text(mainRequests[1]!.at(-2))).toContain('still running, moved to the background')
  expect(text(mainRequests[1]!.at(-1))).toContain('what is 1+1?')
  await release('go')
  await until(() => reported().length > 0)
  expect(reported()[0]).toMatch(/^Background command "until .+" finished[\s\S]+12 tests passed/)
}, 20_000)

test('a background command reports by itself, a failing one with the end of its output', async () => {
  await start([{ tool: 'bash', args: { command: whenFile('go', "head -c 9000 /dev/zero | tr '\\0' x; echo; echo the real reason; exit 3"), background: true } }, 'Started.'])
  await turn('run the build')
  expect(text(mainRequests[1]!.at(-1))).toContain('reported to you when it ends')
  await release('go')
  await until(() => reported().length > 0)
  expect(reported()[0]).toContain('failed: Shell exited with code 3')
  expect(reported()[0]).toContain('the real reason')
  expect(reported()[0]!.length).toBeLessThan(5_000)
}, 20_000)

test('a workflow steps aside and finishes in the background', async () => {
  const command = whenFile('go', 'echo surveyed')
  const script = `export const meta = { name: 'survey', description: 'd' }\nreturn await callTool('bash', { command: ${JSON.stringify(command)} })`
  await start([{ tool: 'workflow', args: { script } }, 'Sure.'])
  const controller = new AbortController()
  const first = turn('survey the code', controller.signal)
  await until(() => Boolean(running('shell')))
  send('and?')
  expect((await first).assistantOutput).toBe('Sure.')
  expect(text(mainRequests[1]!.at(-2))).toContain('keeps running in the background')
  // The turn it came from no longer matters to it.
  controller.abort()
  await release('go')
  await until(() => reported().length > 0)
  expect(reported()).toHaveLength(1)
  expect(reported()[0]).toMatch(/^Background workflow "survey" finished[\s\S]+surveyed/)
}, 20_000)

test('an agent hears a correction while it waits for a command, and still gets the result', async () => {
  agentReplies = [{ tool: 'bash', args: { command: whenFile('go', 'echo built') } }, { tool: 'read', args: { path: 'go' } }, 'agent done']
  await start([spawn('one', { background: true }), 'Started.'])
  await turn('build it')
  await until(() => Boolean(running('shell')))
  const [agent] = agents()
  const shared = { ...model, baseSystemPrompt: '' }
  await runtime.agentTaskRunner.message({ ...shared, taskId: agent!.id, message: 'use the release profile' })
  await until(() => agentRequests.length > 1)
  expect(text(agentRequests[1]!.at(-2))).toContain('Your job is not done while work you still need is running')
  expect(text(agentRequests[1]!.at(-1))).toContain('use the release profile')
  await release('go')
}, 20_000)

test('a command the user typed does not hold up the next message', async () => {
  await start([])
  const typed = runtime.runShellCommand(whenFile('go', 'echo typed'), { background: false })
  await until(() => Boolean(running('shell')))
  runtime.steering.notifyQueued()
  expect((await typed).output).toBe('Still running in the background. You will see the result when it finishes.')
  await release('go')
  await until(() => reported().length > 0)
  expect(reported()[0]).toContain('typed')
}, 20_000)

test('stopping a job is not reported as news', async () => {
  await start([{ tool: 'bash', args: { command: 'sleep 60', background: true } }, 'Started.'])
  await turn('start the server')
  await until(() => Boolean(running('shell')))
  await runtime.taskRuntime.cancelTask(running('shell')!.id)
  await runtime.taskRuntime.stopAll()
  expect(reported()).toEqual([])
}, 20_000)

test('files and agents mentioned mid-turn work as in any other message', async () => {
  await Bun.write(path.join(root, 'notes.txt'), 'the port is 4711')
  await start([spawn('one'), 'ok'])
  const first = turn('go')
  await until(() => 'one' in jobs)
  send('have @explorer check @notes.txt')
  await first
  const message = text(mainRequests[1]!.at(-1))
  expect(message).toContain('the port is 4711')
  expect(message).toContain('@explorer: role "explorer"')
  // The user sees their message, not the note for the model.
  const shown = runtime.conversationStore.getSnapshot().messages.find(({ metadata }) => metadata?.steering)!.content
  expect(shown).toStartWith('have @explorer check @notes.txt')
  expect(shown).not.toContain('role "explorer"')
}, 20_000)

test('a message sent while the model only thinks restarts the thought with it', async () => {
  await start([])
  const requests: Message[][] = []
  const signals: Array<AbortSignal | null | undefined> = []
  // Thinks forever on the first request, writes slowly on the third.
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    const number = requests.push((JSON.parse(String(init?.body)) as { messages: Message[] }).messages.filter(({ role }) => role !== 'system'))
    signals.push(init?.signal)
    const chunk = (delta: object, finish_reason: string | null = null) =>
      `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta, finish_reason }] })}\n\n`
    return new Response(new ReadableStream({
      async start(controller) {
        const write = (text: string) => controller.enqueue(new TextEncoder().encode(text))
        init?.signal?.addEventListener('abort', () => { try { controller.error(new DOMException('aborted', 'AbortError')) } catch { /* closed */ } })
        if (number === 1) return write(chunk({ reasoning_content: 'hmm, let me think' }))
        write(chunk({ content: 'Part one' }))
        if (number === 3) await jobs.writing!.promise
        write(chunk({ content: ', part two.' }, 'stop') + 'data: [DONE]\n\n')
        controller.close()
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } })
  }) as unknown as typeof fetch

  const first = runPreparedTurn(runtime, { kind: 'run', prompt: 'think hard' }, { ...model, showReasoning: true })
  const shows = (part: string) => runtime.conversationStore.getSnapshot().messages.some(({ content }) => content.includes(part))
  await until(() => shows('let me think'))
  send('in French please')
  expect((await first).assistantOutput).toContain('Part one, part two.')
  expect((await first).interrupted).toBeUndefined()
  expect(signals[0]?.aborted).toBe(true)
  expect(requests).toHaveLength(2)
  expect(requests[1]!.map(({ role }) => role)).toEqual(['user', 'user'])
  expect(text(requests[1]!.at(-1))).toContain('in French please')

  // Text the user can already see is finished, and the message starts the next turn.
  jobs.writing = Promise.withResolvers()
  const second = turn('write')
  await until(() => runtime.conversationStore.getSnapshot().messages.at(-1)!.content === 'Part one')
  send('late')
  jobs.writing.resolve()
  expect((await second).assistantOutput).toBe('Part one, part two.')
  expect(requests).toHaveLength(3)
  expect(queue).toEqual(['late'])
}, 20_000)

test('the user can write to an agent directly, while it works and after', async () => {
  agentReplies = [{ tool: 'bash', args: { command: whenFile('go', 'echo built') } }, 'done as asked', 'done again']
  await start([spawn('one', { background: true }), 'Started.'])
  await turn('build it')
  await until(() => Boolean(running('shell')))
  const taskId = agents()[0]!.id
  const write = async (message: string) => runtime.agentTaskRunner.message({
    ...await runtime.conversationRunner.getDelegationDefaults(model), taskId, message, fromUser: true, background: true,
  })
  expect((await write('use tabs')).delivered).toBe(true)
  await until(() => reported().length === 1)
  expect(text(agentRequests[1]!.at(-1))).toBe('[Message from the user, sent to you directly. Take it into account now.]\n\nuse tabs')
  // The main conversation learns why the result differs from what it asked for.
  expect(reported()[0]).toStartWith('The user wrote to this agent directly:\n> use tabs\n\nBackground agent "Job one" finished')

  expect((await write('now the docs')).delivered).toBe(false)
  await until(() => reported().length === 2)
  expect(agentRequests[2]!.length).toBeGreaterThan(agentRequests[1]!.length)
  expect(text(agentRequests[2]!.at(-1))).toContain('now the docs')
  expect(reported()[1]).toContain('> now the docs')
  await release('go')
}, 20_000)

test('writing to an agent directly does not get around the limits of the conversation', async () => {
  await Bun.write(path.join(root, '.gambit/agents/reader.md'), '---\ndescription: d\ntools: Read, Agent\n---\n')
  await start([])
  const { agentExecutionOptions } = await (await bootstrapAppRuntime({ rootPath: root, agent: 'reader' })).conversationRunner.getDelegationDefaults(model)
  expect(agentExecutionOptions?.toolIds).toContain('read')
  for (const id of ['write', 'bash', 'edit']) expect(agentExecutionOptions?.toolIds).not.toContain(id)
})

const file = async (name: string) => Bun.file(path.join(root, name)).text().catch(() => null)
const writeFileCall = (name: string, content: string): Reply => ({ tool: 'write', args: { path: name, content } })

test('rewinding takes back the files with the conversation, and /redo returns both', async () => {
  await Bun.write(path.join(root, 'a.txt'), 'original')
  await start([
    writeFileCall('a.txt', 'one'), 'did one',
    { tool: 'edit', args: { path: 'a.txt', oldString: 'one', newString: 'two' } },
    { tool: 'patchFile', args: { patch: '--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+new\n' } }, 'did two',
    'and on',
  ])
  await turn('first')
  const before = runtime.conversationStore.getSnapshot().messages
  const point = runtime.rewinder.createPoint()
  await turn('second')
  expect([await file('a.txt'), await file('new.txt')]).toEqual(['two', 'new'])

  await runtime.rewinder.rewind(point)
  const { messages } = runtime.conversationStore.getSnapshot()
  // Unabridged: the model still knows what its tools returned.
  expect(messages.slice(0, -1)).toEqual(before)
  expect(messages.at(-1)!.content).toBe('Rewound the conversation. /redo brings it back.\nRestored: a.txt, new.txt')
  expect([await file('a.txt'), await file('new.txt')]).toEqual(['one', null])

  expect(await prepareTurnInput(runtime, '/redo')).toMatchObject({ kind: 'local', output: expect.stringContaining('Files changed again: a.txt, new.txt') })
  expect([await file('a.txt'), await file('new.txt')]).toEqual(['two', 'new'])
  expect(runtime.conversationStore.getSnapshot().messages.some(({ content }) => content === 'did two')).toBe(true)

  // Once the user goes on, there is no way back that would not lose something.
  await runtime.rewinder.rewind(point)
  await turn('something else')
  expect(await runtime.rewinder.redo()).toContain('Nothing to redo')
  expect(await file('a.txt')).toBe('one')
}, 20_000)

test('rewinding stops jobs started since and undoes their edits, but leaves an earlier job alone', async () => {
  agentReplies = [
    writeFileCall('early.txt', 'early job'), { tool: 'bash', args: { command: whenFile('go', 'echo x') } },
    writeFileCall('late.txt', 'late job'), { tool: 'bash', args: { command: whenFile('go', 'echo x') } },
    'early done',
  ]
  await start([spawn('one', { background: true }), 'ok', spawn('two', { background: true }), 'ok'])
  const shells = () => runtime.taskRuntime.getSnapshot().tasks.filter(({ kind, status }) => kind === 'shell' && status === 'running').length
  await turn('start one')
  await until(() => shells() === 1)
  const point = runtime.rewinder.createPoint()
  await turn('start two')
  await until(() => shells() === 2)

  await runtime.rewinder.rewind(point)
  expect([await file('early.txt'), await file('late.txt')]).toEqual(['early job', null])
  expect(agents().map(({ title, status }) => [title, status]).sort()).toEqual([['Job one', 'running'], ['Job two', 'cancelled']])
  expect(runtime.conversationStore.getSnapshot().messages.at(-1)!.content).toContain('Stopped 1 background job started since.')
  await release('go')
  await until(() => reported().length === 1)
  expect(reported()[0]).toContain('early done')
}, 20_000)

test('rewinding in the middle of a turn waits for it to stop', async () => {
  const slow = Promise.withResolvers<void>()
  await start([writeFileCall('a.txt', 'half done'), () => {
    slow.resolve()
    return { tool: 'bash', args: { command: 'sleep 30' } }
  }])
  const point = runtime.rewinder.createPoint()
  const controller = new AbortController()
  const interrupted = turn('go', controller.signal)
  await slow.promise
  controller.abort()
  await runtime.rewinder.rewind(point)
  await interrupted
  expect(await file('a.txt')).toBeNull()
  expect(runtime.conversationStore.getSnapshot().messages.map(({ role }) => role)).toEqual(['system'])
}, 20_000)

test('a point of another conversation does nothing', async () => {
  await start([writeFileCall('a.txt', 'kept'), 'ok'])
  const point = runtime.rewinder.createPoint()
  await turn('go')
  await runtime.resetConversation()
  await runtime.rewinder.rewind(point)
  expect(await file('a.txt')).toBe('kept')
}, 20_000)
