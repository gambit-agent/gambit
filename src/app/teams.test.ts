import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import type { ConversationMessage } from '../conversation/conversation-types'
import { primeProviderCredentials } from '../lib/provider-credentials'
import { writeModelSelection } from '../session/model-selection'
import { writeProviderCredential } from '../session/user-config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import type { TeamTask } from '../teams/team'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import { runHeadless } from './headless-runner'
import { AGENT_REPORT_TURN, prepareTurnInput, runPreparedTurn } from './turn-input'

/** Real agents in a real app. Only what the models say is scripted, per member. */

type Reply = string | { tool: string; args: object } | { fails: string }
type Script = Array<Reply | ((request: SentRequest) => Reply | Promise<Reply>)>
interface SentRequest { messages: Array<{ role: string; content: unknown }>; tools?: Array<{ function: { name: string } }> }

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
let root = ''
let runtime: AppRuntime
/** By member; the conversation is `lead`. */
let requests: Record<string, SentRequest[]> = {}
let scripts: Record<string, Script> = {}

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-teams-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
  requests = {}
  scripts = {}
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    if (!init?.body) return Response.json({ data: [] })
    const request = JSON.parse(String(init.body)) as SentRequest
    const who = /You are \\?"([\w-]+)\\?" in the team/.exec(JSON.stringify(request.messages.find(({ role }) => role === 'user')))?.[1] ?? 'lead'
    const sent = (requests[who] ??= [])
    sent.push(request)
    const step = scripts[who]?.shift() ?? 'Nothing more to do.'
    const next = typeof step === 'function' ? await step(request) : step
    if (typeof next === 'object' && 'fails' in next) return Response.json({ error: { message: next.fails, code: 400 } }, { status: 400 })
    const delta = typeof next === 'string'
      ? { content: next }
      : { tool_calls: [{ index: 0, id: `call-${who}-${sent.length}`, type: 'function', function: { name: next.tool, arguments: JSON.stringify(next.args) } }] }
    const chunk = { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta, finish_reason: typeof next === 'string' ? 'stop' : 'tool_calls' }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch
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

const model = { apiKey: 'k', modelId: 'x/model' }
const start = async () => {
  runtime = await bootstrapAppRuntime({ rootPath: root })
  runtime.permissionEngine.setMode('Auto-accept')
}
const member = (name: string, role = 'worker') => ({ name, role, prompt: `Look after ${name}.` })
const startTeam = (input: object): Reply => ({ tool: 'startTeam', args: { name: 'shop', goal: 'Build the shop', members: [member('api'), member('ui')], ...input } })
const complete = (id: string, result = `result ${id}`): Reply => ({ tool: 'teamTasks', args: { action: 'complete', id, result } })
const write = (to: string, message: string): Reply => ({ tool: 'messageTeam', args: { to, message } })
const run = (prompt = 'Build it') => runPreparedTurn(runtime, { kind: 'run', prompt }, model)
const last = (who: string) => JSON.stringify(requests[who]?.at(-1)?.messages.at(-1))
const until = async (isReady: () => boolean) => {
  for (let attempt = 0; attempt < 400 && !isReady(); attempt += 1) await Bun.sleep(20)
  expect(isReady()).toBe(true)
}
const reports = () => runtime.agentReports.getSnapshot().pending
const team = () => runtime.teamRunner.getTeam(runtime.conversationStore.conversationId)
const isWaiting = (name: string) => until(() => team()?.getMember(name).state === 'waiting')
const isOver = () => !team() && runtime.taskRuntime.getSnapshot().tasks.every(({ status }) => status !== 'running')

test('tasks go to whoever is free in the order they need, and one report comes at the end', async () => {
  await start()
  scripts = {
    lead: [startTeam({ tasks: [
      { title: 'Define the API', assignee: 'api' }, { title: 'Build the page', dependsOn: [1] }, { title: 'Write docs', dependsOn: [1] }, { title: 'Try it all', dependsOn: [2, 3] },
    ] }), 'They are at it.'],
    api: [async () => {
      // Nobody asks a model while there is nothing to do.
      await isWaiting('ui')
      await Bun.sleep(300)
      expect(requests.ui).toHaveLength(1)
      return complete('1', 'GET /items returns a list')
    }],
  }
  const byTask = async (request: SentRequest): Promise<Reply> => {
    const id = JSON.stringify(request.messages).match(/Task #(\d+): /g)?.at(-1)?.match(/\d+/)?.[0]
    const isDone = new RegExp(`Task #${id} is completed`).test(JSON.stringify(request.messages))
    return id && !isDone ? complete(id) : 'Waiting.'
  }
  // On a busy machine one member could do all the rest before the other one starts.
  const afterUi = async (request: SentRequest): Promise<Reply> => { await until(() => requests.ui!.length > 1); return byTask(request) }
  scripts.api!.push(...Array.from({ length: 8 }, () => afterUi))
  scripts.ui = Array.from({ length: 8 }, () => byTask)

  await run()
  await until(isOver)
  expect(JSON.stringify(requests.ui![1]!.messages)).toContain('GET /items returns a list')
  expect(reports()).toHaveLength(1)
  const [report] = reports()
  expect(report).toStartWith('The team "shop" has finished: 4 of 4 tasks completed.')
  expect(report).toContain('[x] #1 Define the API (api)\n  Result: GET /items returns a list')
  // The conversation has not been bothered in between, and its tools are the same as ever.
  expect(requests.lead).toHaveLength(2)
  expect(requests.lead![1]!.tools).toEqual(requests.lead![0]!.tools)
  expect(requests.lead![0]!.tools!.map(({ function: { name } }) => name)).not.toContain('startTeam')
  expect(requests.api![0]!.tools!.map(({ function: { name } }) => name)).toEqual(expect.arrayContaining(['teamTasks', 'messageTeam', 'edit']))

  await runPreparedTurn(runtime, AGENT_REPORT_TURN, model)
  expect(last('lead')).toContain('has finished: 4 of 4')
}, 20_000)

test('members write to each other and to the conversation, and wait for answers', async () => {
  await start()
  scripts = {
    lead: [startTeam({ tasks: [{ title: 'Agree on a name', assignee: 'api' }] }), 'ok'],
    ui: ['Ready.', write('api', 'Call it items.'), 'Waiting.'],
    api: [async () => { await isWaiting('ui'); return write('ui', 'What should the field be called?') }, 'Waiting for ui.', 'Still waiting.', write('lead', 'It is called items.'), complete('1', 'items')],
  }
  await run()
  await until(isOver)
  const asked = JSON.stringify(requests.ui!.at(-2)!.messages.at(-1))
  expect(asked).toContain('Message from your teammate')
  expect(asked).toContain('What should the field be called?')
  const heard = JSON.stringify(requests.api!.at(-1)!.messages)
  expect(heard).toContain('Message from your teammate')
  expect(heard).toContain('Call it items.')
  expect(heard.match(/You ended your turn, but still have/g)?.length ?? 0).toBeLessThanOrEqual(1)
  expect(reports()[0]).toBe('Message from "api" of the team "shop":\n\nIt is called items.')
  expect(reports()[1]).toContain('1 of 1 tasks completed')
}, 20_000)

test('a member that fails leaves its task to the others', async () => {
  await start()
  scripts = {
    lead: [startTeam({ tasks: [{ title: 'Hard one' }] }), 'ok'],
    api: [{ fails: 'context too large' }],
    ui: ['Ready.', complete('1', 'ui did it')],
  }
  await run()
  await until(isOver)
  expect(JSON.stringify(requests.ui![1]!.messages.at(-1))).toContain('Given back earlier by api: it failed')
  expect(reports()).toHaveLength(1)
  expect(reports()[0]).toContain('[x] #1 Hard one (ui)')
  expect(reports()[0]).toContain('api (agent task')
  expect(reports()[0]).toContain('failed: ')
}, 20_000)

test('a team that is stuck ends and says what was left open', async () => {
  await start()
  scripts = {
    lead: [startTeam({ tasks: [{ title: 'Never done', assignee: 'api' }, { title: 'Depends on it', dependsOn: [1] }] }), 'ok'],
  }
  await run()
  await until(isOver)
  expect(last('api')).toContain('Everyone else is waiting as well')
  expect(reports()[0]).toContain('0 of 2 tasks completed. The others were left open.')
  // Start, reminder, last call: it does not go on asking.
  expect(requests.api).toHaveLength(3)
}, 20_000)

test('a command in the background keeps the team together until it is reported', async () => {
  await start()
  scripts = {
    lead: [startTeam({ tasks: [{ title: 'Run the checks', assignee: 'api' }] }), 'ok'],
    api: [{ tool: 'bash', args: { command: 'sleep 1; echo checks passed', background: true } }, 'Running.', 'Waiting for it.', complete('1')],
  }
  await run()
  await until(isOver)
  expect(JSON.stringify(requests.api![3]!.messages.at(-1))).toContain('checks passed')
  expect(reports()[0]).toContain('1 of 1 tasks completed')
}, 20_000)

test('the conversation can look, add, take back, write and stop', async () => {
  await start()
  const go = Promise.withResolvers<void>()
  scripts = {
    lead: [
      startTeam({ tasks: [{ title: 'Long one', assignee: 'api' }] }),
      async () => { await isWaiting('ui'); return startTeam({ name: 'second' }) },
      { tool: 'teamTasks', args: { action: 'add', tasks: [{ title: 'Another', assignee: 'ui' }] } },
      { tool: 'messageTeam', args: { to: 'ui', message: 'Use blue.' } },
      { tool: 'messageTeam', args: { to: 'nobody', message: 'Hi' } },
      { tool: 'teamTasks', args: { action: 'release', id: '1', result: 'Not needed now' } },
      { tool: 'teamTasks', args: { action: 'list' } },
      'ok',
      { tool: 'teamTasks', args: { action: 'stop' } }, 'Stopped them.',
    ],
    api: [async () => { await go.promise; return 'x' }],
    ui: ['Ready.', async () => { await go.promise; return 'x' }],
  }
  await run()
  const answers = requests.lead!.slice(1).map(({ messages }) => JSON.stringify(messages.at(-1)))
  expect(answers[1]).toContain('is still at work')
  expect(answers[2]).toContain('Added #2')
  expect(answers[3]).toContain('Sent to ui')
  expect(answers[4]).toContain('There is no member')
  expect(answers[5]).toContain('is free again')
  expect(answers[6]).toContain('[~] #2 Another (ui)')
  expect(answers[6]).toContain('[ ] #1 Long one\\n  Given back by api: Not needed now')

  await run('Stop')
  // What it was up to is part of what the model knows with each message.
  expect(JSON.stringify(requests.lead!.at(-2)!.messages)).toContain('Team \\"shop\\": 0 of 2 tasks completed.')
  expect(last('lead')).toContain('This is how far it was')
  go.resolve()
  await until(isOver)
  expect(runtime.taskRuntime.getSnapshot().tasks.map(({ status }) => status)).toEqual(['cancelled', 'cancelled'])
  // The answer to the stop was the report.
  expect(reports()).toEqual([])
}, 20_000)

test('a TaskCompleted hook decides whether a task is done', async () => {
  await Bun.write(path.join(root, 'home/hooks.json'), JSON.stringify({ hooks: { TaskCompleted: [{ hooks: [{ type: 'command', command: 'cat > seen.json; [ -f tested ] || { echo "Run the tests." >&2; exit 2; }' }] }] } }))
  await start()
  scripts = {
    lead: [startTeam({ tasks: [{ title: 'Fix it', assignee: 'api' }] }), 'ok'],
    api: [complete('1'), { tool: 'bash', args: { command: 'touch tested' } }, complete('1')],
  }
  await run()
  await until(isOver)
  expect(JSON.stringify(requests.api![1]!.messages.at(-1))).toContain('is not finished: Run the tests.')
  expect(reports()[0]).toContain('1 of 1 tasks completed')
  expect(await Bun.file(path.join(root, 'seen.json')).json()).toMatchObject({ hook_event_name: 'TaskCompleted', task_id: '1', task_subject: 'Fix it', teammate_name: 'api', team_name: 'shop', agent_type: 'worker' })
}, 20_000)

test('completing a free task claims it before the TaskCompleted hook runs', async () => {
  const hook = [
    'if [ ! -f hook-ran ]; then',
    '  touch hook-ran hook-started',
    '  i=0',
    '  while [ ! -f claim-done ] && [ "$i" -lt 100 ]; do sleep 0.05; i=$((i+1)); done',
    '  echo "Run the tests." >&2',
    '  exit 2',
    'fi',
    'exit 0',
  ].join('\n')
  await Bun.write(path.join(root, 'home/hooks.json'), JSON.stringify({ hooks: { TaskCompleted: [{ hooks: [{ type: 'command', command: hook }] }] } }))
  await start()
  let afterRefusal: TeamTask | undefined
  scripts = {
    lead: [
      startTeam({ tasks: [{ title: 'Held', assignee: 'api' }, { title: 'Other', assignee: 'ui' }] }),
      { tool: 'teamTasks', args: { action: 'add', tasks: [{ title: 'Free' }] } },
      'ok',
    ],
    ui: [
      async () => {
        await until(() => existsSync(path.join(root, 'hook-started')))
        return { tool: 'teamTasks', args: { action: 'claim', id: '3' } }
      },
      async () => {
        await Bun.write(path.join(root, 'claim-done'), 'done')
        return 'Waiting.'
      },
      'Waiting.',
    ],
    api: [
      async () => {
        await until(() => team()?.getSnapshot().tasks.length === 3)
        return complete('3', 'done')
      },
      () => {
        afterRefusal = team()!.getTask('3')
        return complete('3', 'done')
      },
      'Waiting.',
    ],
  }
  await run()
  await until(() => team()?.getTask('3').status === 'completed')
  expect(afterRefusal).toMatchObject({ status: 'in_progress', owner: 'api' })
  expect(JSON.stringify(requests.ui![1]!.messages)).toContain('is working on task 3.')
  expect(team()?.getTask('3')).toMatchObject({ status: 'completed', owner: 'api', result: 'done' })
  await runtime.teamRunner.stop(runtime.conversationStore.conversationId)
}, 20_000)

test('a team stays within the rules, and only the conversation can start one', async () => {
  await start()
  await runtime.permissionEngine.rules?.add('deny', 'Agent(worker)')
  scripts.lead = [startTeam({}), startTeam({ members: [member('a', 'explorer'), member('b', 'explorer')] }), 'ok']
  scripts.a = [{ tool: 'startTeam', args: {} }]
  await run()
  expect(JSON.stringify(requests.lead![1]!.messages.at(-1))).toContain('Permission denied for startTeam by the rule')
  await until(isOver)
  expect(JSON.stringify(requests.a![1]!.messages.at(-1))).toMatch(/unavailable tool|no tool/i)
  expect(requests.a![0]!.tools!.map(({ function: { name } }) => name)).not.toContain('edit')
}, 20_000)

test('gambit -p waits for the team and goes on with its report', async () => {
  scripts = {
    lead: [startTeam({ tasks: [{ title: 'One' }, { title: 'Two' }] }), 'Started a team.', 'The shop is ready.'],
    api: [complete('1')],
    ui: [complete('2')],
  }
  let output = ''
  const sink = { write: (text: string) => { output += text; return true } } as unknown as NodeJS.WriteStream
  setWorkspaceRootForTesting(root)
  await writeModelSelection({ modelId: 'x/model', reasoningEffort: null, providerSlug: null })
  await writeProviderCredential('openrouter', { apiKey: 'k', baseURL: null })
  const code = await runHeadless({
    sessionMode: 'new', stdout: sink, stderr: sink,
    headless: { prompt: 'Build it', outputFormat: 'text', verbose: false, includePartialMessages: false },
  })
  expect(code).toBe(0)
  expect(output).toContain('The shop is ready.')
  expect(JSON.stringify(requests.lead![2]!.messages.at(-1))).toContain('2 of 2 tasks completed')
}, 20_000)

test('/team asks for one and shows what the user typed, also after resume', async () => {
  await start()
  const prepared = await prepareTurnInput(runtime, '/team add billing')
  expect(prepared.kind).toBe('run')
  if (prepared.kind !== 'run') throw new Error('expected a turn')
  expect(prepared.prompt).toBe('/team add billing')
  expect(prepared.hiddenContext).toMatch(/startTeam[\s\S]*add billing/)
  expect(await prepareTurnInput(runtime, '/team')).toMatchObject({ kind: 'local', output: expect.stringContaining('Usage: /team') })

  scripts.lead = ['ok']
  await runPreparedTurn(runtime, prepared, model)
  expect(JSON.stringify(requests.lead![0]!.messages)).toMatch(/startTeam[\s\S]*add billing/)

  const conversationId = runtime.conversationStore.conversationId
  const userMessages = (messages: ConversationMessage[]) =>
    messages.filter(({ role, hidden }) => role === 'user' && !hidden).map(({ content }) => content)
  const hiddenInstructions = (messages: ConversationMessage[]) =>
    messages.filter(({ role, hidden, content }) => role === 'user' && hidden && content.includes('startTeam')).map(({ content }) => content)
  expect(userMessages(runtime.conversationStore.getSnapshot().messages)).toContain('/team add billing')
  expect(hiddenInstructions(runtime.conversationStore.getSnapshot().messages)).toHaveLength(1)

  const resumed = await bootstrapAppRuntime({ rootPath: root })
  await resumed.resumeConversation(conversationId)
  expect(userMessages(resumed.conversationStore.getSnapshot().messages)).toContain('/team add billing')
  expect(hiddenInstructions(resumed.conversationStore.getSnapshot().messages)).toHaveLength(1)
})
