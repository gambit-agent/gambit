import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { CommandHooks, getUnfinishedWork, readHookResult } from './command-hooks'
import { loadHookConfigs, matchesSubject, matchesTool, parseHookConfig } from './hook-config'

let root = ''

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-command-hooks-')))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const parse = (hooks: object) => {
  const problems: string[] = []
  return { hooks: parseHookConfig({ hooks }, 'hooks.json', (problem) => problems.push(problem)), problems }
}
const create = (event: string, handler: object, matcher?: string) => {
  const { hooks, problems } = parse({ [event]: [{ matcher, hooks: [{ type: 'command', ...handler }] }] })
  expect(problems).toEqual([])
  return new CommandHooks(hooks, { root, describeSession: () => ({ session_id: 's1' }) })
}
const bash = (command: string) => ({ tool: { id: 'bash', input: { command } } })

test('reads what it can use, and names what it cannot', () => {
  const { hooks, problems } = parse({
    PreToolUse: [
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'check', if: 'Bash(git commit:*)', timeout: 5, onFailure: 'block' }, { type: 'prompt', prompt: 'x' }, { command: ' ' }] },
      { matcher: '(', hooks: [{ command: 'x' }] },
      { hooks: [{ command: 'x', if: 'Bash(' }] },
      { command: 'x' },
    ],
    Stop: [{ hooks: [{ command: 'x', if: 'Bash' }, { command: 'npm test', async: true }] }],
    BeforeLunch: [],
  })
  expect(hooks).toMatchObject([
    { event: 'PreToolUse', matcher: 'Bash', condition: 'Bash(git commit:*)', command: 'check', timeoutMs: 5_000, blocksOnFailure: true, isAsync: false },
    { event: 'Stop', command: 'npm test', isAsync: true, timeoutMs: 600_000 },
  ])
  expect(problems).toHaveLength(7)
  for (const part of ['only "command" is supported', 'has no command', 'matcher "("', 'is not of the form', 'needs a list of "hooks"', 'only tool events', 'no event "BeforeLunch"']) {
    expect(problems.join('\n')).toContain(part)
  }
  expect(parseHookConfig({ hooks: {}, disableAllHooks: true }, 'f', () => undefined)).toEqual([])
})

test('files are merged, the same hook runs once, and a broken file is reported', async () => {
  const [a, b, c] = ['a.json', 'b.json', 'c.json'].map((name) => path.join(root, name)) as [string, string, string]
  const stop = (command: string) => JSON.stringify({ hooks: { Stop: [{ hooks: [{ command }] }] } })
  await Promise.all([Bun.write(a, stop('one')), Bun.write(b, stop('one').replace('[{"hooks"', `[{"hooks":[{"command":"two"}]},{"hooks"`)), Bun.write(c, '{')])
  const problems: string[] = []
  const hooks = await loadHookConfigs([a, b, c, path.join(root, 'none.json')], (file, problem) => problems.push(`${path.basename(file)} ${problem}`))
  expect(hooks.map(({ command }) => command)).toEqual(['one', 'two'])
  expect(problems).toHaveLength(1)
  expect(problems[0]).toStartWith('c.json it is not valid JSON')
})

test('matchers know the names of Gambit, of Claude Code and of MCP tools', () => {
  const input = { serverName: 'github', toolName: 'create_issue' }
  for (const [matcher, id, expected] of [
    [undefined, 'bash', true], ['*', 'bash', true], ['Bash', 'bash', true], ['bash', 'executeShell', true], ['Bash', 'read', false],
    ['Edit|Write', 'patchFile', true], ['Edit, Write', 'edit', true], ['Write', 'edit', false], ['^Bash$', 'bash', true], ['Agent', 'runAgents', true],
    ['mcp__github', 'mcp__github__create_issue', true], ['mcp__github__.*', 'mcp__github__create_issue', true], ['mcp__git', 'mcp__github__create_issue', false],
    // The generic caller must not be a way around a hook.
    ['mcp__github__create_issue', 'call-mcp-tool', true],
  ] as const) expect([matcher, id, matchesTool(matcher, id, input)]).toEqual([matcher, id, expected])
  expect(matchesSubject('startup|resume', 'resume')).toBe(true)
  expect(matchesSubject('startup|resume', 'clear')).toBe(false)
  expect(matchesSubject('^my-', 'my-agent')).toBe(true)
})

test('exit codes and JSON mean what they mean in Claude Code', () => {
  const read = (event: Parameters<typeof readHookResult>[0], exitCode: number, output: object | string = '', stderr = '') =>
    readHookResult(event, { exitCode, stdout: typeof output === 'string' ? output : JSON.stringify(output), stderr })
  const decide = (permissionDecision: string) => ({ hookSpecificOutput: { permissionDecision, permissionDecisionReason: 'because', additionalContext: 'note' } })

  expect(read('PreToolUse', 2, '', 'no commits today')).toMatchObject({ blocked: 'no commits today' })
  expect(read('PreToolUse', 2, decide('allow'), 'still no').blocked).toBe('because')
  expect(read('PreToolUse', 0, decide('deny'))).toMatchObject({ blocked: 'because', context: ['note'] })
  expect(read('PreToolUse', 0, decide('ask'))).toEqual({ permission: 'ask', permissionReason: 'because', context: ['note'] })
  expect(read('PreToolUse', 0, 'just text')).toEqual({ context: [] })
  expect(read('PostToolUse', 2, '', 'lint failed')).toEqual({ context: ['lint failed'] })
  expect(read('PostToolUse', 0, { decision: 'block', reason: 'lint failed' })).toEqual({ context: ['lint failed'] })
  expect(read('UserPromptSubmit', 0, 'branch: main')).toEqual({ context: ['branch: main'] })
  expect(read('UserPromptSubmit', 0, { continue: false, stopReason: 'secret' }).blocked).toBe('secret')
  expect(read('Stop', 0, { decision: 'block', reason: 'tests fail' }).blocked).toBe('tests fail')
  expect(getUnfinishedWork(read('Stop', 2, { continue: false }, 'more'), 0)).toBeNull()
  expect(getUnfinishedWork({ blocked: 'more', context: [] }, 7)).toContain('more')
  expect(getUnfinishedWork({ blocked: 'more', context: [] }, 8)).toBeNull()
  expect(getUnfinishedWork({ context: [] }, 0)).toBeNull()
  expect(read('SessionStart', 0, 'x'.repeat(20_000)).context[0]!.length).toBeLessThan(10_100)
})

test('a hook gets the call on its input, and runs in the project', async () => {
  const hooks = create('PreToolUse', { command: 'cat > "$GAMBIT_PROJECT_DIR/seen.json"; pwd > where.txt; [ "$CLAUDE_PROJECT_DIR" = "$GAMBIT_PROJECT_DIR" ]' })
  expect(await hooks.run('PreToolUse', { tool: { id: 'edit', input: { path: 'a.ts', oldString: 'x', newString: 'y' } }, data: { tool_use_id: 't1' }, agent: { id: 'a1', type: 'worker' } })).toMatchObject({ context: [] })
  expect(await Bun.file(path.join(root, 'seen.json')).json()).toEqual({
    session_id: 's1', cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Edit', gambit_tool: 'edit', tool_use_id: 't1', agent_id: 'a1', agent_type: 'worker',
    tool_input: { path: 'a.ts', file_path: 'a.ts', oldString: 'x', old_string: 'x', newString: 'y', new_string: 'y' },
  })
  expect(await Bun.file(path.join(root, 'where.txt')).text()).toContain(path.basename(root))
})

test('changed arguments come back under the names the tool knows', async () => {
  const output = JSON.stringify({ hookSpecificOutput: { updatedInput: { path: 'a.ts', file_path: 'b.ts' } } })
  const hooks = create('PreToolUse', { command: `echo '${output}'` })
  expect((await hooks.run('PreToolUse', { tool: { id: 'read', input: { path: 'a.ts' } } })).updatedInput).toEqual({ path: 'b.ts' })
  // This tool has an argument of that name itself.
  expect((await hooks.run('PreToolUse', { tool: { id: 'mcp__x__y', input: { file_path: 'a.ts' } } })).updatedInput).toEqual({ path: 'a.ts', file_path: 'b.ts' })
})

test('a condition finds the command wherever it stands', async () => {
  const hooks = create('PreToolUse', { command: 'echo "not yet" >&2; exit 2', if: 'Bash(git commit:*)' }, 'Bash')
  for (const command of ['git commit -m x', 'npm test && git commit -am x']) expect((await hooks.run('PreToolUse', bash(command))).blocked).toBe('not yet')
  expect((await hooks.run('PreToolUse', bash('git status'))).blocked).toBeUndefined()
})

test('the strictest of several hooks wins', async () => {
  const say = (permissionDecision: string) => ({ command: `echo '${JSON.stringify({ hookSpecificOutput: { permissionDecision } })}'` })
  const { hooks } = parse({ PreToolUse: [{ hooks: [say('allow'), say('ask')] }] })
  expect((await new CommandHooks(hooks, { root }).run('PreToolUse', bash('ls'))).permission).toBe('ask')
})

test('one that hangs is stopped with everything it started, and an abort does not wait', async () => {
  const slow = create('PreToolUse', { command: 'sleep 30 & sleep 30', timeout: 0.3 })
  const started = performance.now()
  expect((await slow.run('PreToolUse', bash('ls'))).blocked).toBeUndefined()
  const strict = create('PreToolUse', { command: 'sleep 30', timeout: 0.3, onFailure: 'block' })
  expect((await strict.run('PreToolUse', bash('ls'))).blocked).toContain('stopped after 0.3 seconds')

  const controller = new AbortController()
  setTimeout(() => controller.abort(), 200)
  await expect(create('Stop', { command: 'sleep 30' }).run('Stop', { signal: controller.signal })).rejects.toThrow()
  expect(performance.now() - started).toBeLessThan(10_000)
}, 20_000)

test('a hook that fails is passed over unless it says otherwise', async () => {
  expect((await create('PreToolUse', { command: 'exit 1' }).run('PreToolUse', bash('ls'))).blocked).toBeUndefined()
  expect((await create('PreToolUse', { command: 'echo broken >&2; exit 1', onFailure: 'block' }).run('PreToolUse', bash('ls'))).blocked).toContain('exit code 1: broken')
  expect((await create('PreToolUse', { command: 'no-such-program-here', args: ['x'], onFailure: 'block' }).run('PreToolUse', bash('ls'))).blocked).toContain('could not be started')
  // Python answers 2 when a script is missing, which is not a "keep working".
  expect((await create('Stop', { command: `echo "can't open file" >&2; exit 2` }).run('Stop')).blocked).toBeUndefined()
})

test('stopping one hook leaves those that start right after it alone', async () => {
  const slow = create('PreToolUse', { command: 'sleep 30', timeout: 0.1 })
  const next = create('PreToolUse', { command: 'sleep 1.5; echo alive >&2; exit 2' })
  await slow.run('PreToolUse', bash('ls'))
  const outcomes = await Promise.all(Array.from({ length: 4 }, () => next.run('PreToolUse', bash('ls'))))
  expect(outcomes.map(({ blocked }) => blocked)).toEqual(['alive', 'alive', 'alive', 'alive'])
}, 20_000)

test('nobody waits for a hook in the background', async () => {
  const hooks = create('Notification', { command: 'sleep 1; echo done > done.txt', async: true }, 'question')
  const started = performance.now()
  await hooks.run('Notification', { subject: 'question' })
  expect(performance.now() - started).toBeLessThan(500)
  for (let attempt = 0; attempt < 100 && !(await Bun.file(path.join(root, 'done.txt')).exists()); attempt += 1) await Bun.sleep(50)
  expect(await Bun.file(path.join(root, 'done.txt')).exists()).toBe(true)
}, 15_000)
