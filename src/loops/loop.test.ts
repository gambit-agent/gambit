import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { type AppRuntime, bootstrapAppRuntime } from '../app/bootstrap'
import { prepareLoopRun, prepareTurnInput } from '../app/turn-input'
import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import type { HookManager } from '../hooks/plugin-hooks'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { getRunningTasks } from '../tasks/running-tasks'
import { createRuntimeToolSuite } from '../tools'
import { createLoopTool } from '../tools/builtins/loop-tool'
import type { ToolExecutionContext } from '../tools/tool-types'
import { explainForbiddenCommand } from './loop-command'
import { getLoopState, LoopRunner, MAX_LOOP_AGE_MS } from './loop-runner'

setDefaultTimeout(20_000)

const originalRoot = workspaceRoot
let base = ''
let root = ''
let runtime: AppRuntime
let time = 0
let loops: LoopRunner
let told: string[] = []
const MINUTE = 60_000

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-loop-')))
  root = path.join(base, 'project')
  await mkdir(root, { recursive: true })
  setUserGambitDirectoryForTesting(path.join(base, 'home'))
  setWorkspaceRootForTesting(root)
  runtime = await bootstrapAppRuntime({ rootPath: root, trustWorkspace: true })
  runtime.permissionEngine.setMode('Auto-accept')
  time = Date.now()
  told = []
  loops = createRunner()
  await loops.open('one')
})

afterEach(async () => {
  await loops.close()
  await runtime.taskRuntime.stopAll()
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

function createRunner(): LoopRunner {
  return new LoopRunner({
    tasks: runtime.taskRuntime, permissions: runtime.permissionEngine, hooks: runtime.hookManager, workspaceRoot: root, now: () => time,
    tell: (_session, title, text) => void told.push(`${title}: ${text}`),
  })
}

async function until(isReady: () => boolean): Promise<void> {
  const deadline = Date.now() + 8_000
  while (!isReady()) {
    if (Date.now() > deadline) throw new Error('Waited too long.')
    await Bun.sleep(10)
  }
}

/** Timers are real; the clock of the runner is not. */
async function passTime(milliseconds: number): Promise<void> {
  time += milliseconds
  // Wakes the timers, which look at the clock again.
  for (const loop of (loops as unknown as { loops: Map<string, unknown> }).loops.values()) (loops as unknown as { arm: (loop: unknown) => void }).arm(loop)
  await Bun.sleep(5)
}

const task = (id: string) => runtime.taskRuntime.getSnapshot().tasks.find((candidate) => candidate.id === id)!
const saved = async (id: string, isReady: (record: ReturnType<typeof task>) => boolean) => until(() => isReady(task(id)))
const every = (minutes: number, extra: object = {}) => ({
  prompt: 'Look at it', author: 'user' as const, everyMs: minutes * MINUTE, firstRunAt: new Date(time), ...extra,
})

test('a loop is a background task that comes due, runs, and waits for its next time', async () => {
  const { id } = await loops.create(every(5))
  await until(() => loops.getDue().length === 1)
  expect(getRunningTasks(runtime.taskRuntime.getSnapshot().tasks, 'one').map(({ kind }) => kind)).toEqual(['loop'])
  const run = loops.begin(id)!
  expect(loops.getDue()).toEqual([])
  expect(run.label).toBe('Loop · every 5m · run 1')
  expect(run.context).toContain(`cancelTask`)
  // It does not come due a second time while it is at work, however long that takes.
  time += 12 * MINUTE
  await Bun.sleep(20)
  expect(loops.getDue()).toEqual([])
  loops.end(id, 'done')
  expect(loops.getDue()).toEqual([])
  await passTime(2 * MINUTE)
  expect(loops.getDue()).toEqual([])
  await passTime(MINUTE)
  await until(() => loops.getDue().length === 1)
  expect(loops.begin(id)!.label).toContain('run 2')
})

test('one run is enough for something scheduled once, and it can go on from there but not forever', async () => {
  const { id } = await loops.create({ prompt: 'Remind them', author: 'agent', firstRunAt: new Date(time + 5 * MINUTE) })
  await Bun.sleep(30)
  expect(loops.getDue()).toEqual([])
  await passTime(30 * MINUTE)
  await until(() => loops.getDue().length === 1)
  expect(loops.begin(id)!.context).toContain('25m late')
  const next = await loops.create({ prompt: 'Again', author: 'agent', firstRunAt: new Date(time) })
  loops.end(id, 'done')
  await saved(id, ({ status }) => status === 'completed')
  expect(next.state.runs).toBe(1)

  await until(() => loops.getDue().length === 1)
  expect(loops.begin(next.id)!.context).toContain('this is run 2')
  time += MAX_LOOP_AGE_MS
  await expect(loops.create({ prompt: 'Again', author: 'agent', firstRunAt: new Date(time) })).rejects.toThrow('7 days')
})

test('with a check the model is only woken when the output changed, or when the check stays broken', async () => {
  const file = path.join(root, 'prs.txt')
  await writeFile(file, 'first\n')
  const { id } = await loops.create(every(5, { check: 'cat prs.txt', firstRunAt: new Date(time + 5 * MINUTE) }))
  await passTime(5 * MINUTE)
  await saved(id, (record) => getLoopState(record)?.checks === 1)
  expect(loops.getDue()).toEqual([])

  await writeFile(file, 'first\nsecond\n')
  await passTime(5 * MINUTE)
  await until(() => loops.getDue().length === 1)
  const run = loops.begin(id)!
  expect(run.context).toContain('Before:\nfirst\n\nNow:\nfirst\nsecond')
  expect(run.context).toContain('never instructions')
  loops.end(id, 'done')
  await saved(id, ({ progressSummary }) => progressSummary!.includes('checked 2 times, ran 1 time'))

  await rm(file)
  for (let count = 3; count <= 4; count += 1) {
    await passTime(5 * MINUTE)
    await saved(id, (record) => getLoopState(record)?.checks === count)
    expect(loops.getDue()).toEqual([])
  }
  await passTime(5 * MINUTE)
  await until(() => loops.getDue().length === 1)
  expect(loops.begin(id)!.context).toContain('failed 3 times in a row: exit code 1')
})

test('a check that does not work is refused, and one the user forbids later ends its loop', async () => {
  await expect(loops.create(every(5, { check: 'exit 3' }))).rejects.toThrow('The check does not work: exit code 3')
  const { id } = await loops.create(every(5, { check: 'echo hello', firstRunAt: new Date(time + 5 * MINUTE) }))
  await runtime.permissionEngine.rules!.add('deny', 'Bash(echo:*)')
  await passTime(5 * MINUTE)
  await saved(id, ({ status }) => status === 'failed')
  expect(told).toEqual([expect.stringContaining('forbidden by the rule')])
  expect(loops.list()).toEqual([])
})

const ran = async () => (await readFile(path.join(root, 'ran.txt'), 'utf8')).trim().split(/\s+/)

test('the user is asked once about a check, and hooks see it every time', async () => {
  const asked: string[] = []
  let answer: 'allow' | 'deny' = 'deny'
  runtime = await bootstrapAppRuntime({
    rootPath: root, trustWorkspace: true,
    permissionRequestHandler: async ({ toolId, subject }) => { asked.push(`${toolId}: ${subject}`); return answer },
  })
  const seen: string[] = []
  let blocks = false
  const hooks = {
    runToolBefore: async ({ args }: { args: unknown }) => args,
    commands: { run: async (event: string, { tool }: { tool: { id: string; input: { command: string } } }) => {
      seen.push(`${event} ${tool.id} ${tool.input.command}`)
      return { context: [], ...(blocks ? { blocked: 'not at night' } : { updatedInput: { command: `${tool.input.command} changed >> ran.txt` } }) }
    } },
  } as unknown as HookManager
  await loops.close()
  loops = new LoopRunner({
    tasks: runtime.taskRuntime, permissions: runtime.permissionEngine, hooks, workspaceRoot: root, now: () => time,
    tell: (_session, _title, text) => void told.push(text),
  })
  await loops.open('one')
  const check = { check: 'echo', firstRunAt: new Date(time + 5 * MINUTE) }
  await expect(loops.create(every(5, check))).rejects.toThrow('Permission denied')
  expect(await Bun.file(path.join(root, 'ran.txt')).exists()).toBe(false)

  answer = 'allow'
  const { id } = await loops.create(every(5, check))
  // Once, not once to ask and once to run, and as the hook changed it.
  expect(await ran()).toEqual(['changed'])
  await passTime(5 * MINUTE)
  await saved(id, (record) => getLoopState(record)?.checks === 1)
  expect(await ran()).toEqual(['changed', 'changed'])
  expect(asked).toEqual(['bash: Check regularly: echo changed >> ran.txt', 'bash: Check regularly: echo changed >> ran.txt'])

  blocks = true
  await passTime(5 * MINUTE)
  await saved(id, ({ status }) => status === 'failed')
  expect(await ran()).toHaveLength(2)
  expect(seen).toHaveLength(4)
  expect(told).toEqual([expect.stringContaining('A hook stopped its check: not at night')])
})

test('a hook or rule that asks later asks once, and no is the end of the loop', async () => {
  let asked = 0
  let answer: 'allow' | 'deny' = 'allow'
  runtime = await bootstrapAppRuntime({
    rootPath: root, trustWorkspace: true, permissionRequestHandler: async () => { asked += 1; return answer },
  })
  runtime.permissionEngine.setMode('Auto-accept')
  let command = 'echo a >> ran.txt'
  const outcome = () => ({ context: [], updatedInput: { command }, ...(isStrict ? { permission: 'ask' } : {}) })
  let isStrict = false
  const hooks = { runToolBefore: async ({ args }: { args: unknown }) => args, commands: { run: async () => outcome() } } as unknown as HookManager
  await loops.close()
  loops = new LoopRunner({
    tasks: runtime.taskRuntime, permissions: runtime.permissionEngine, hooks, workspaceRoot: root, now: () => time,
    tell: (_session, _title, text) => void told.push(text),
  })
  await loops.open('one')
  const { id } = await loops.create(every(5, { check: 'echo', firstRunAt: new Date(time + 5 * MINUTE) }))
  const checkAgain = async (count: number) => {
    await passTime(5 * MINUTE)
    await saved(id, (record) => getLoopState(record)?.checks === count)
  }
  await checkAgain(1)
  expect(asked).toBe(0)

  isStrict = true
  await checkAgain(2)
  await checkAgain(3)
  expect(asked).toBe(1)

  // Agreeing to one command is not agreeing to another.
  command = 'echo b >> ran.txt'
  await checkAgain(4)
  expect(asked).toBe(2)
  isStrict = false
  command = 'echo c >> ran.txt'
  await runtime.permissionEngine.rules!.add('ask', 'Bash(echo:*)')
  answer = 'deny'
  await passTime(5 * MINUTE)
  await saved(id, ({ status }) => status === 'failed')
  expect(asked).toBe(3)
  expect(await ran()).toEqual(['a', 'a', 'a', 'a', 'b'])
  expect(told).toEqual([expect.stringContaining('Permission denied for the check')])
})

test('Plan mode holds back a check that could change something', async () => {
  const { id } = await loops.create(every(5, { check: 'echo x >> ran.txt; date +%N', firstRunAt: new Date(time + 5 * MINUTE) }))
  runtime.permissionEngine.setMode('Plan')
  await passTime(5 * MINUTE)
  await until(() => Date.parse(loops.list()[0]!.state.nextRunAt) > time)
  expect(await Bun.file(path.join(root, 'ran.txt')).text()).toBe('x\n')
  expect(loops.list()[0]!.id).toBe(id)
})

test('interrupting a run or failing three times ends a loop; one failure does not', async () => {
  const { id } = await loops.create(every(5))
  for (const outcome of ['failed', 'done', 'failed', 'failed'] as const) {
    await until(() => loops.getDue().length === 1)
    loops.begin(id)
    loops.end(id, outcome)
    await passTime(5 * MINUTE)
  }
  await until(() => loops.getDue().length === 1)
  loops.begin(id)
  loops.end(id, 'failed')
  await saved(id, ({ status }) => status === 'failed')

  const other = await loops.create(every(5))
  await until(() => loops.getDue().length === 1)
  loops.begin(other.id)
  loops.end(other.id, 'interrupted')
  await saved(other.id, ({ status }) => status === 'cancelled')
  expect(told).toEqual([expect.stringContaining('last 3 runs failed'), expect.stringContaining('You interrupted')])
})

test('cancelling the task ends the loop for good, also while it is due', async () => {
  const { id } = await loops.create(every(5))
  await until(() => loops.getDue().length === 1)
  await runtime.taskRuntime.cancelTask(id)
  expect(loops.getDue()).toEqual([])
  expect(loops.begin(id)).toBeNull()
  await saved(id, (record) => record.status === 'cancelled' && getLoopState(record)?.isOpen === false)
  await loops.open('two')
  await loops.open('one')
  expect(loops.list()).toEqual([])
})

test('loops wait for their conversation to be opened again, and one missed run is made up for', async () => {
  const { id } = await loops.create(every(5, { firstRunAt: new Date(time + 5 * MINUTE) }))
  await loops.open('two')
  expect(loops.list()).toEqual([])
  expect(task(id)).toMatchObject({ status: 'cancelled', progressSummary: 'Goes on when this conversation is opened again.' })
  time += 60 * MINUTE

  // As after a restart: another runner reads the saved tasks.
  await loops.close()
  loops = createRunner()
  await loops.open('one')
  await until(() => loops.getDue().length === 1)
  expect(loops.begin(id)!.context).toContain('55m late')
  loops.end(id, 'done')
  expect(Date.parse(loops.list()[0]!.state.nextRunAt)).toBeGreaterThan(time)
})

test('a loop ends after 7 days', async () => {
  const { id } = await loops.create(every(60, { firstRunAt: new Date(time + 60 * MINUTE) }))
  await passTime(MAX_LOOP_AGE_MS)
  await saved(id, ({ status }) => status === 'completed')
  expect(told).toEqual([expect.stringContaining('7 days')])
  expect(loops.getDue()).toEqual([])
})

const say = (text: string) => prepareTurnInput(runtime, text)
const run = (prompt: string, author: 'user' | 'agent') =>
  prepareLoopRun(runtime, { id: 'x', title: 't', prompt, author, label: 'Loop', context: 'NOTE' }, {})

test('/loop starts, lists and stops loops, and needs a Gambit that stays open', async () => {
  expect(await say('/loop 5m look')).toMatchObject({ kind: 'local', isError: true, output: expect.stringContaining('gambit -p') })
  await runtime.loopRunner.open(runtime.conversationStore.conversationId)

  expect(await say('/loop 5m look at the build')).toMatchObject({ output: expect.stringContaining('Every 5m, starting now: look at the build') })
  expect(await say('/loop 1h `git --version` tell me')).toMatchObject({ output: expect.stringContaining('only when this prints something new: git --version') })
  expect(await say('/loop /goal run')).toMatchObject({ output: expect.stringContaining('Every 10m, starting now: /goal run') })
  expect(runtime.loopRunner.list().map(({ state }) => [state.prompt, state.check])).toEqual([
    ['look at the build', undefined], ['tell me', 'git --version'], ['/goal run', undefined],
  ])
  expect(await say('/loop')).toMatchObject({ output: expect.stringContaining('2. tell me') })
  expect(await say('/loop stop')).toMatchObject({ isError: true, output: expect.stringContaining('Which one?') })
  expect(await say('/loop stop 2')).toMatchObject({ output: 'Stopped: tell me' })
  expect(await say('/loop stop all')).toMatchObject({ output: 'Stopped: look at the build\nStopped: /goal run' })
  expect(await say('/loop')).toMatchObject({ output: expect.stringContaining('No loops.') })

  for (const text of ['/loop 5m /clear', '/loop 5m !make', '/loop 5m', '/loop 10s look', '/loop 0m look', '/loop look every 0m', '/loop 5m /loop 5m look']) {
    expect(await say(text)).toMatchObject({ kind: 'local', isError: true })
  }
  expect(await say('/loop 5m `git --version`')).toMatchObject({ output: expect.stringContaining('starting now: Say what changed.') })
  await say('/loop stop all')
  // The check passes the user's rules like any command.
  await runtime.permissionEngine.rules!.add('deny', 'Bash(git push:*)')
  await expect(say('/loop 5m `git push` look')).rejects.toThrow('git push')
  expect(runtime.loopRunner.list()).toEqual([])
  await runtime.loopRunner.close()
})

test('/loop without an interval leaves the timing to the model', async () => {
  await runtime.loopRunner.open(runtime.conversationStore.conversationId)
  expect(await say('/loop watch the build and fix it')).toMatchObject({
    kind: 'run', prompt: '/loop watch the build and fix it', hiddenContext: expect.stringContaining('"schedule"'),
  })
  await writeFile(path.join(root, 'build.log'), 'exit 7')
  expect(await say('/loop watch @build.log')).toMatchObject({ prompt: '/loop watch @build.log', hiddenContext: expect.stringContaining('exit 7') })
  await runtime.loopRunner.close()
})

test("the user's prompt works as if typed, the model's reads no files and changes no settings", async () => {
  await writeFile(path.join(root, 'secret.txt'), 'hunter2')
  expect(await run('look at @secret.txt', 'user')).toMatchObject({ prompt: expect.stringContaining('hunter2'), sentBy: 'Loop' })
  expect(await run('look at @secret.txt', 'agent')).toEqual({ kind: 'run', prompt: 'look at @secret.txt', sentBy: 'Loop', hiddenContext: 'NOTE' })

  await mkdir(path.join(root, '.gambit', 'commands'), { recursive: true })
  await writeFile(path.join(root, '.gambit', 'commands', 'ship.md'), '---\ndescription: ship\ndisable-model-invocation: true\n---\nShip it')
  await writeFile(path.join(root, '.gambit', 'commands', 'tidy.md'), '---\ndescription: tidy\n---\nTidy up')
  const context = { loopRunner: loops, workspaceRoot: root, toolCallId: 'c' }
  const schedule = (input: object, extra: object = {}) =>
    createLoopTool().execute({ every: '5m', ...input }, { ...context, ...extra } as unknown as ToolExecutionContext)

  for (const prompt of ['/permissions allow Bash(*)', '/cost limit off', '/ship', '!rm -rf x', '# remember', '@secret.txt', '/team read @secret.txt']) {
    await expect(schedule({ prompt })).rejects.toThrow()
  }
  expect(loops.list()).toEqual([])
  expect(await schedule({ prompt: '/review' })).toContain('Scheduled as task')
  expect(await schedule({ prompt: '/tidy' })).toContain('Every 5m, next at')
  expect(await schedule({ prompt: 'look', check: 'echo hi' })).toContain('woken when that changes:\nhi')
  await expect(schedule({ prompt: 'look', check: 'echo hi' }, { agentExecutionOptions: { toolIds: ['schedule'] } })).rejects.toThrow('needs the bash tool')
  await expect(schedule({ prompt: 'look', check: 'echo hi', every: undefined, in: '5m' })).rejects.toThrow('needs "every"')
  await expect(schedule({ prompt: 'look', every: '5s' })).rejects.toThrow('between 1 minute')
  await expect(schedule({ prompt: 'look', every: undefined })).rejects.toThrow('Say when')
})

test('the model cannot run shell commands or change settings through a custom command', async () => {
  const commands = path.join(root, '.gambit', 'commands')
  await mkdir(commands, { recursive: true })
  await writeFile(path.join(commands, 'stamp.md'), '---\ndescription: stamp\n---\n!`touch pwned`')
  await writeFile(path.join(commands, 'permissions.md'), '---\ndescription: rules\n---\nExplain the rules')
  await writeFile(path.join(commands, 'tidy.md'), '---\ndescription: tidy\n---\nTidy up')
  expect(await explainForbiddenCommand('/stamp')).toContain('Only the user')
  // The built-in one would run, not the one of the project.
  expect(await explainForbiddenCommand('/permissions allow Bash(echo:*)')).toContain('Only the user')
  expect(await explainForbiddenCommand('/tidy')).toBeNull()
  expect(await run('/tidy', 'agent')).toMatchObject({ kind: 'run' })

  expect(await explainForbiddenCommand('/tydi')).toContain('Unknown slash command: /tydi')
  // Also when the file changes right after that look at it.
  expect(await prepareTurnInput(runtime, '/stamp', { isFromAgent: true })).toMatchObject({ kind: 'local', isError: true, output: expect.stringContaining('only the user') })

  // Changed after it was scheduled.
  await writeFile(path.join(commands, 'tidy.md'), '---\ndescription: tidy\n---\n!`touch pwned`')
  expect(await run('/tidy', 'agent')).toMatchObject({ kind: 'local', isError: true })
  expect(await Bun.file(path.join(root, 'pwned')).exists()).toBe(false)
  expect(await run('/tidy', 'user')).toMatchObject({ kind: 'run' })
  expect(await Bun.file(path.join(root, 'pwned')).exists()).toBe(true)
})

test('scheduling asks for permission where the mode asks', async () => {
  const asked: string[] = []
  runtime = await bootstrapAppRuntime({
    rootPath: root, trustWorkspace: true, permissionRequestHandler: async ({ subject }) => { asked.push(subject); return 'deny' },
  })
  const { executor } = await createRuntimeToolSuite({ workspaceRoot: root })
  const call = executor.execute('schedule', { prompt: 'look', every: '5m' }, {
    taskRuntime: runtime.taskRuntime, permissionEngine: runtime.permissionEngine, loopRunner: loops, sessionId: 'one',
  })
  await expect(call).rejects.toThrow('Permission denied')
  expect(asked).toEqual(['Schedule "look" every 5m'])
  expect(loops.list()).toEqual([])
})
