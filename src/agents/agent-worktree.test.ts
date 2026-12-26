import { afterEach, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { bootstrapAppRuntime } from '../app/bootstrap'
import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { clearProviderCredential, setProviderCredential } from '../lib/provider-credentials'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { createAgentWorktree, finishAgentWorktree } from './agent-worktree'

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
// Every test starts git a dozen times, which takes seconds on a busy Windows machine.
setDefaultTimeout(30_000)

let temp = ''
let repo = ''

function git(...args: string[]): string {
  const result = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo })
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}

beforeEach(async () => {
  temp = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-worktree-')))
  repo = path.join(temp, 'repo')
  await mkdir(path.join(repo, 'packages', 'api'), { recursive: true })
  await writeFile(path.join(repo, 'packages', 'api', 'a.txt'), 'original\n')
  git('init', '-b', 'main')
  git('config', 'core.autocrlf', 'false')
  git('add', '.')
  git('commit', '-m', 'first')
  setUserGambitDirectoryForTesting(path.join(temp, 'home'))
})

afterEach(async () => {
  globalThis.fetch = originalFetch
  clearProviderCredential('lmstudio')
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

test('an unused worktree disappears without a trace', async () => {
  const worktree = await createAgentWorktree(path.join(repo, 'packages', 'api'), 'aaaaaaaa-1')
  expect(worktree.workspaceRoot).toBe(path.join(worktree.path, 'packages', 'api'))
  expect(await finishAgentWorktree(worktree)).toBeNull()
  expect(git('worktree', 'list').split('\n')).toHaveLength(1)
  expect(git('branch', '--list', 'gambit/*')).toBe('')
})

test('changes, new files included, can be brought over with the command in the note', async () => {
  const worktree = await createAgentWorktree(repo, 'bbbbbbbb-1')
  await writeFile(path.join(worktree.workspaceRoot, 'packages', 'api', 'a.txt'), 'changed\n')
  await writeFile(path.join(worktree.workspaceRoot, 'new.txt'), 'new\n')
  const kept = await finishAgentWorktree(worktree)
  expect(kept?.changedFiles).toEqual(['new.txt', 'packages/api/a.txt'])
  expect(await Bun.file(path.join(repo, 'new.txt')).exists()).toBe(false)

  const command = /Bring over \(from the repository root\): (.+)/.exec(kept!.note)![1]!
  const { bashExecutable } = await import('../lib/bash')
  const applied = Bun.spawnSync([bashExecutable(), '-lc', command], { cwd: repo })
  expect(applied.stderr.toString()).toBe('')
  expect(await Bun.file(path.join(repo, 'new.txt')).text()).toBe('new\n')
  expect(await Bun.file(path.join(repo, 'packages', 'api', 'a.txt')).text()).toBe('changed\n')
})

test('needs a repository with a commit', async () => {
  const plain = path.join(temp, 'plain')
  await mkdir(plain)
  await expect(createAgentWorktree(plain, 'cccccccc-1')).rejects.toThrow('needs a git repository')
})

test('isolated agents edit the same file without touching the workspace or each other', async () => {
  // A provider that has each agent write a.txt, look around with bash, then stop.
  const systems: string[] = []
  const toolOutputs: string[] = []
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: Array<{ role: string; content: unknown }> }
    const results = body.messages.filter((message) => message.role === 'tool')
    const prompt = JSON.stringify(body.messages.find((message) => message.role === 'user')?.content)
    const name = prompt.includes('alpha') ? 'alpha' : 'beta'
    if (results.length === 0) systems.push(String(body.messages[0]?.content))
    if (results.length === 2) toolOutputs.push(JSON.stringify(results[1]?.content))
    const call = (tool: string, args: unknown) => ({
      delta: { tool_calls: [{ index: 0, id: `c${results.length}`, type: 'function', function: { name: tool, arguments: JSON.stringify(args) } }] },
      finish_reason: 'tool_calls',
    })
    const choice = [
      call('write', { path: 'packages/api/a.txt', content: `${name}\n` }),
      call('bash', { command: 'cat packages/api/a.txt && git branch --show-current' }),
      { delta: { content: `${name} finished` }, finish_reason: 'stop' },
    ][results.length]!
    const chunk = { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, ...choice }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as unknown as typeof fetch

  const runtime = await bootstrapAppRuntime({ rootPath: repo, deferConversationInitialization: true })
  runtime.permissionEngine.setMode('Auto-accept')
  // Bootstrapping loads the saved credentials, so this has to come after it.
  setProviderCredential('lmstudio', { apiKey: null, baseURL: 'http://localhost:1/v1' })
  const shared = { apiKey: '', modelId: 'lmstudio:m', baseSystemPrompt: 'base' }
  const { tasks } = await runtime.agentTaskRunner.runBatch({
    ...shared,
    agentExecutionOptions: shared,
    agents: ['alpha', 'beta'].map((prompt) => ({ role: 'worker' as const, prompt, isolation: 'worktree' as const })),
  })

  expect(tasks.map(({ task }) => [task.status, task.error])).toEqual([['completed', undefined], ['completed', undefined]])
  expect(await Bun.file(path.join(repo, 'packages', 'api', 'a.txt')).text()).toBe('original\n')
  expect(git('status', '--porcelain')).toBe('')
  const worktrees = path.join(temp, 'home', 'worktrees')
  const contents = await Promise.all((await readdir(worktrees)).map((entry) =>
    Bun.file(path.join(worktrees, entry, 'packages', 'api', 'a.txt')).text()))
  expect(contents.sort()).toEqual(['alpha\n', 'beta\n'])
  for (const output of toolOutputs) expect(output).toContain('gambit/agent-')
  for (const system of systems) expect(system).toContain('## Isolated worktree')
  for (const { output } of tasks) expect(output).toContain('Bring over')
}, 30_000)
