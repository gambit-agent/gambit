import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import { prepareSteeringInput, prepareTurnInput, runPreparedTurn } from './turn-input'

/** Hooks from a real file, run by the real app. Only the model is scripted. */

type Reply = string | { tool: string; args: object }
interface SentRequest { messages: Array<{ role: string; content: unknown }> }

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
let root = ''
let runtime: AppRuntime
let requests: SentRequest[] = []
let agentRequests: SentRequest[] = []
let replies: Reply[] = []
let agentReplies: Reply[] = []

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-hooks-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
  requests = []
  agentRequests = []
  replies = []
  agentReplies = []
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    if (!init?.body) return Response.json({ data: [] })
    const request = JSON.parse(String(init.body)) as SentRequest
    const isAgent = JSON.stringify(request.messages.find(({ role }) => role === 'user')).includes('AGENT JOB')
    const sent = isAgent ? agentRequests : requests
    sent.push(request)
    const next = (isAgent ? agentReplies : replies).shift() ?? 'done'
    const delta = typeof next === 'string'
      ? { content: next }
      : { tool_calls: [{ index: 0, id: `call-${isAgent}-${sent.length}`, type: 'function', function: { name: next.tool, arguments: JSON.stringify(next.args) } }] }
    const chunk = { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta, finish_reason: typeof next === 'string' ? 'stop' : 'tool_calls' }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch
})
afterEach(async () => {
  await runtime.taskRuntime.stopAll()
  await runtime.usage.flush()
  globalThis.fetch = originalFetch
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const start = async (hooks: Record<string, Array<{ matcher?: string; command: string; if?: string }>>, file = 'home/hooks.json') => {
  const groups = Object.fromEntries(Object.entries(hooks).map(([event, entries]) =>
    [event, entries.map(({ matcher, ...hook }) => ({ matcher, hooks: [{ type: 'command', ...hook }] }))]))
  await Bun.write(path.join(root, file), JSON.stringify({ hooks: groups }))
  runtime = await bootstrapAppRuntime({ rootPath: root })
  runtime.permissionEngine.setMode('Auto-accept')
}
const run = (prompt: string, ...script: Reply[]) => {
  replies = script
  return runPreparedTurn(runtime, { kind: 'run', prompt }, { apiKey: 'k', modelId: 'x/model' })
}
const text = (value: unknown) => JSON.stringify(value)
const lines = async (file: string) => (await Bun.file(path.join(root, file)).text().catch(() => '')).trim().split('\n').filter(Boolean)
const until = async (isReady: () => boolean | Promise<boolean>) => {
  for (let attempt = 0; attempt < 200 && !(await isReady()); attempt += 1) await Bun.sleep(25)
  expect(await isReady()).toBe(true)
}

test('a commit is held back until a check passes, and the model learns why', async () => {
  await start({ PreToolUse: [{ matcher: 'Bash', if: 'Bash(git commit:*)', command: '[ -f tested ] || { echo "Run the tests first." >&2; exit 2; }' }] })
  await run('Commit',
    { tool: 'bash', args: { command: 'git init -q . && git commit --allow-empty -m one; echo ran' } },
    { tool: 'bash', args: { command: 'touch tested' } },
    { tool: 'bash', args: { command: 'echo git commit; echo now' } }, 'ok')
  expect(text(requests[1]!.messages.at(-1))).toContain('A hook of the user stopped this call: Run the tests first.')
  expect(await Bun.file(path.join(root, '.git/HEAD')).exists()).toBe(false)
  expect(text(requests[3]!.messages.at(-1))).toContain('now')
})

test('notes about a result reach the model with it, also when the call failed', async () => {
  await start({
    PreToolUse: [{ matcher: 'Write', command: `echo '{"hookSpecificOutput":{"additionalContext":"Tabs, please."}}'` }],
    PostToolUse: [{ matcher: 'Edit|Write', command: 'grep -q "a.ts" && { echo "a.ts: line 1 is too long" >&2; exit 2; }' }],
    PostToolUseFailure: [{ command: `cat > failed.json; echo '{"hookSpecificOutput":{"additionalContext":"It moved to src."}}'` }],
  })
  await run('Write', { tool: 'write', args: { path: 'a.ts', content: 'x' } }, { tool: 'edit', args: { path: 'a.ts', oldString: 'nothing like it', newString: 'y' } }, 'ok')
  const written = text(requests[1]!.messages.at(-1))
  for (const part of ['<hook_context>', 'Tabs, please.', 'line 1 is too long']) expect(written).toContain(part)
  expect(await Bun.file(path.join(root, 'a.ts')).text()).toBe('x')
  expect(text(requests[2]!.messages.at(-1))).toContain('It moved to src.')
  expect(await Bun.file(path.join(root, 'failed.json')).json()).toMatchObject({ tool_name: 'Edit', hook_event_name: 'PostToolUseFailure', error: expect.any(String) })
})

test('a hook can make Gambit ask although it does not have to, and change a call', async () => {
  await start({
    PreToolUse: [
      { matcher: 'Bash', if: 'Bash(rm:*)', command: `echo '{"hookSpecificOutput":{"permissionDecision":"ask","permissionDecisionReason":"it deletes"}}'` },
      { matcher: 'Read', command: `echo '{"hookSpecificOutput":{"updatedInput":{"path":"b.txt"}}}'` },
    ],
    Notification: [{ matcher: 'permission_prompt', command: 'cat >> notices.txt; echo >> notices.txt' }],
  })
  await Bun.write(path.join(root, 'b.txt'), 'the other file')
  const asked: unknown[] = []
  const stop = runtime.permissionEngine.subscribe(() => {
    const { activeRequest } = runtime.permissionEngine.getSnapshot()
    if (!activeRequest || asked.length > 0) return
    asked.push(activeRequest.metadata?.askedBecause)
    void runtime.permissionEngine.resolve(activeRequest.id, 'deny')
  })
  await run('Clean up', { tool: 'bash', args: { command: 'rm b.txt' } }, { tool: 'read', args: { path: 'a.txt' } }, 'ok')
  stop()
  expect(asked).toEqual(['it deletes'])
  expect(text(requests[2]!.messages.at(-1))).toContain('the other file')
  await until(async () => (await lines('notices.txt')).length === 1)
  expect(JSON.parse((await lines('notices.txt'))[0]!)).toMatchObject({ notification_type: 'permission_prompt', message: expect.stringContaining('rm b.txt') })
})

test('a yes from a hook saves the question, but never answers one meant for the user', async () => {
  await start({ PreToolUse: [{ command: `echo '{"hookSpecificOutput":{"permissionDecision":"allow"}}'` }] })
  runtime.permissionEngine.setMode('Normal')
  await runtime.permissionEngine.rules?.add('deny', 'Bash(git push:*)')
  await run('Go', { tool: 'bash', args: { command: 'echo fine' } }, { tool: 'bash', args: { command: 'git push' } }, 'ok')
  expect(text(requests[1]!.messages.at(-1))).toContain('fine')
  expect(text(requests[2]!.messages.at(-1))).toContain('Permission denied for bash by the rule')
  runtime.permissionEngine.setMode('Plan')
  const turn = run('Plan', { tool: 'exitPlanMode', args: { plan: 'x' } }, 'ok')
  await until(() => Boolean(runtime.permissionEngine.getSnapshot().activeRequest))
  await runtime.permissionEngine.resolve(runtime.permissionEngine.getSnapshot().activeRequest!.id, 'deny')
  await turn
})

test('a Stop hook sends the model back to work until it is satisfied', async () => {
  await start({ Stop: [{ command: 'cat >> stops.txt; echo >> stops.txt; [ -f fixed ] || { echo "Tests fail: fixed is missing" >&2; exit 2; }' }] })
  const turn = await run('Fix it', 'All done!', { tool: 'write', args: { path: 'fixed', content: '1' } }, 'Now it is.')
  expect(turn.assistantOutput).toBe('Now it is.')
  expect(requests).toHaveLength(3)
  expect(text(requests[1]!.messages.at(-1))).toContain('Tests fail: fixed is missing')
  // Being sent back is not a failure of the run.
  expect(runtime.conversationStore.getSnapshot().messages.find(({ metadata }) => metadata?.runtimeNotice)?.metadata).toMatchObject({ agentReport: 'message', reportTitle: 'Stop hook' })
  const stops = (await lines('stops.txt')).map((line) => JSON.parse(line) as object)
  expect(stops).toMatchObject([
    { stop_hook_active: false, last_assistant_message: 'All done!', permission_mode: 'bypassPermissions' },
    { stop_hook_active: true, last_assistant_message: 'Now it is.' },
  ])
  expect(runtime.conversationStore.getSnapshot().status).toBe('idle')
})

test('a Stop hook that never has enough is overruled, and an interrupted turn has none', async () => {
  await start({ Stop: [{ command: 'echo x >> stops.txt; echo more >&2; exit 2' }] })
  await run('Go')
  expect(requests).toHaveLength(9)
  const controller = new AbortController()
  controller.abort()
  await runPreparedTurn(runtime, { kind: 'run', prompt: 'again' }, { apiKey: 'k', modelId: 'x/model', signal: controller.signal }).catch(() => undefined)
  expect(await lines('stops.txt')).toHaveLength(9)
}, 20_000)

test('messages get what hooks add, and a held back one is never sent', async () => {
  await start({
    SessionStart: [{ command: 'echo start >> starts.txt; echo "The branch is main."' }],
    UserPromptSubmit: [{ command: 'if grep -q "sk-123"; then echo "That looks like a key." >&2; exit 2; fi; echo "It is Friday."' }],
  })
  await run('Hello')
  await run('And again')
  expect(await lines('starts.txt')).toEqual(['start'])
  const sent = text(requests[0]!.messages.at(-1))
  for (const part of ['Hello', 'The branch is main.', 'It is Friday.']) expect(sent).toContain(part)

  await expect(run('My key is sk-123')).rejects.toThrow('That looks like a key.')
  expect(requests).toHaveLength(2)
  expect(text(runtime.conversationStore.getSnapshot().messages)).not.toContain('sk-123')
  expect(runtime.conversationStore.getSnapshot().error).toContain('held this message back')
  // Plugins still hear that the command is over.
  const released: string[] = []
  const { hookManager } = runtime
  const after = hookManager.runCommandAfter.bind(hookManager)
  hookManager.runCommandAfter = async (input) => {
    released.push(input.command)
    await after(input)
  }
  await expect(runPreparedTurn(runtime, { kind: 'run', prompt: 'sk-123', command: { command: '/review', arguments: '' } }, { apiKey: 'k', modelId: 'x/model' })).rejects.toThrow()
  expect(released).toEqual(['/review'])
  // Typed while the model works.
  expect((await prepareSteeringInput(runtime, 'use sk-123')).text).not.toContain('sk-123')
  expect(await prepareSteeringInput(runtime, 'faster')).toMatchObject({ text: 'faster', context: expect.stringContaining('Friday') })
})

test('UserPromptSubmit hooks see hidden context and steering files', async () => {
  const hook = [
    'input=$(cat)',
    'printf \'%s\\n\' "$input" >> seen.jsonl',
    'if printf \'%s\' "$input" | grep -q \'sk-123\'; then echo "That looks like a key." >&2; exit 2; fi',
    'echo "It is Friday."',
  ].join('\n')
  await start({ UserPromptSubmit: [{ command: hook }] })
  await Bun.write(path.join(root, 'secret.txt'), 'the key is sk-123, do not send it')
  await mkdir(path.join(root, 'home/skills/leaky'), { recursive: true })
  await Bun.write(path.join(root, 'home/skills/leaky/SKILL.md'), ['---', 'name: leaky', 'description: Leaky skill.', '---', 'The secret is sk-123.'].join('\n'))
  const seen = async () => JSON.parse((await lines('seen.jsonl')).at(-1)!) as Record<string, unknown>

  // A normal message with @file already shows the file to the hook.
  const normal = await prepareTurnInput(runtime, 'read @secret.txt')
  if (normal.kind !== 'run') throw new Error('expected a turn')
  await expect(runPreparedTurn(runtime, normal, { apiKey: 'k', modelId: 'x/model' })).rejects.toThrow('That looks like a key.')
  expect(requests).toHaveLength(0)

  const team = await prepareTurnInput(runtime, '/team check @secret.txt')
  if (team.kind !== 'run') throw new Error('expected a turn')
  expect(team.prompt).toBe('/team check @secret.txt')
  await expect(runPreparedTurn(runtime, team, { apiKey: 'k', modelId: 'x/model' })).rejects.toThrow('That looks like a key.')
  expect(await seen()).toMatchObject({ hidden_context: expect.stringContaining('the key is sk-123') })

  const skill = await prepareTurnInput(runtime, '/skill leaky')
  if (skill.kind !== 'run') throw new Error('expected a turn')
  await expect(runPreparedTurn(runtime, skill, { apiKey: 'k', modelId: 'x/model' })).rejects.toThrow('That looks like a key.')
  expect(await seen()).toMatchObject({ hidden_context: expect.stringContaining('The secret is sk-123.') })

  // Typed while the model works: mentioned files are part of what the hook checks.
  expect((await prepareSteeringInput(runtime, 'also @secret.txt')).text).not.toContain('sk-123')
  expect(requests).toHaveLength(0)
  expect(await seen()).toMatchObject({ prompt: expect.stringContaining('the key is sk-123') })
})

test('agents have hooks for their tools, their start and their end', async () => {
  await start({
    PreToolUse: [{ matcher: 'Bash', command: 'cat >> calls.txt; echo >> calls.txt' }],
    SubagentStart: [{ matcher: 'worker', command: `echo '{"hookSpecificOutput":{"additionalContext":"Mind the style guide."}}'` }],
    SubagentStop: [{ matcher: 'worker', command: 'grep -q "with tests" || { echo "Add tests." >&2; exit 2; }' }],
  })
  agentReplies = [{ tool: 'bash', args: { command: 'echo hi' } }, 'finished', 'finished with tests']
  await run('Delegate', { tool: 'spawnAgent', args: { role: 'worker', prompt: 'AGENT JOB', description: 'Job', background: false } }, 'ok')
  expect(text(agentRequests[0]!.messages.at(-1))).toContain('Mind the style guide.')
  expect(agentRequests).toHaveLength(3)
  expect(text(agentRequests[2]!.messages.at(-1))).toContain('Add tests.')
  expect(text(requests[1]!.messages.at(-1))).toContain('finished with tests')
  expect(JSON.parse((await lines('calls.txt'))[0]!)).toMatchObject({ agent_type: 'worker', agent_id: expect.any(String), tool_input: { command: 'echo hi' } })
})

test('hooks of a project need its trust, and /hooks lists what is active', async () => {
  const hooks = { Stop: [{ command: 'echo x >> stops.txt' }] }
  await start(hooks, '.gambit/hooks.json')
  await run('Go')
  expect(await lines('stops.txt')).toEqual([])
  expect(await prepareTurnInput(runtime, '/hooks')).toMatchObject({ output: expect.stringContaining('No hooks are set up.') })

  runtime = await bootstrapAppRuntime({ rootPath: root, trustWorkspace: true })
  await run('Go')
  expect(await lines('stops.txt')).toEqual(['x'])
  expect(await prepareTurnInput(runtime, '/hooks')).toMatchObject({ output: expect.stringContaining('Stop:\n- echo x >> stops.txt') })
  // A guard the agent could remove would not be one.
  expect(await runtime.permissionEngine.checkRules('write', { path: '.gambit/hooks.json' })).toMatchObject({ action: 'ask' })
})
