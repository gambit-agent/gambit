import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { evaluateRules, explainInvalidRule, getUserRulesPath, matchesPath, type PermissionRule, PermissionRuleStore, type RuleAction, suggestRule } from './user-rules'

const originalRoot = workspaceRoot
let root = ''

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-rules-')))
  await mkdir(path.join(root, 'src'))
  setWorkspaceRootForTesting(root)
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
})
afterEach(async () => {
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true })
})

const decide = (rules: Partial<Record<RuleAction, string[]>>, toolId: string, input: object = {}) => {
  const list = Object.entries(rules).flatMap(([action, texts]) =>
    texts.map((text): PermissionRule => ({ action: action as RuleAction, text, source: 'here' })))
  return evaluateRules(list, toolId, input)?.action ?? null
}

test('deny comes before ask, and ask before allow', () => {
  const rules = { allow: ['Bash(git:*)'], ask: ['Bash(git push:*)'], deny: ['Bash(git push --force:*)'] }
  const run = (command: string) => decide(rules, 'bash', { command })
  expect(['git status', 'git push', 'git push --force', 'npm test'].map(run)).toEqual(['allow', 'ask', 'deny', null])
  // Allowing covers simple commands; what is chained to them is not.
  expect(run('git status && npm test')).toBeNull()
  expect(run('git status && git push --force')).toBe('deny')
  expect(decide({ deny: ['Bash'] }, 'executeShell', { command: 'ls' })).toBe('deny')
})

test('a rule about editing covers every way to edit, one about reading every way to read', () => {
  for (const name of ['Edit', 'Write']) {
    for (const tool of ['edit', 'write', 'patchFile', 'writeFile']) expect(decide({ deny: [name] }, tool, { path: 'a' })).toBe('deny')
  }
  for (const tool of ['read', 'grep', 'glob']) expect(decide({ deny: ['Read(src/**)'] }, tool, { path: 'src/a.ts' })).toBe('deny')
  const patch = 'diff --git a/ok.ts b/ok.ts\n--- a/ok.ts\n+++ b/ok.ts\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/src/x.ts b/src/x.ts\n--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1 +1 @@\n-a\n+b\n'
  expect(decide({ deny: ['Edit(src/**)'] }, 'patchFile', { patch })).toBe('deny')
  // Allowed only when all of it is.
  expect(decide({ allow: ['Edit(src/**)'] }, 'patchFile', { patch })).toBeNull()
  expect(decide({ allow: ['Edit(src/**)'] }, 'edit', { path: 'src/deep/x.ts' })).toBe('allow')
  expect(decide({ allow: ['Edit(src/**)'] }, 'edit', { path: 'src/../a.ts' })).toBeNull()
})

test('paths match by name anywhere, or from the project', async () => {
  const cases: Array<[string, string, boolean]> = [
    ['.env', '.env', true], ['.env', 'apps/web/.env', true], ['.env', '.env.local', false], ['.env*', 'a/.env.local', true],
    ['*.pem', 'keys/a.pem', true], ['secrets', 'secrets/a/b.txt', true], ['secrets/', 'x/secrets/a', true],
    ['src/**', 'src/a.ts', true], ['./src/*.ts', 'src/a.ts', true], ['src/*.ts', 'src/deep/a.ts', false], ['src', 'lib/a.ts', false], ['src/**', '../src/a.ts', false], ['src/**', 'lib/src/a.ts', false],
    ['./a.ts', 'a.ts', true], ['./a.ts', 'lib/a.ts', false],
    ['.env', path.join(root, '.env'), true], [`${root.replaceAll('\\', '/')}/src/**`, 'src/a.ts', true],
  ]
  for (const [pattern, target, matches] of cases) expect([pattern, target, matchesPath(pattern, target)]).toEqual([pattern, target, matches])
  await Bun.write(path.join(root, '.env'), 'x')
  const linked = await symlink(path.join(root, '.env'), path.join(root, 'innocent.txt')).then(() => true, () => false)
  if (linked) expect(matchesPath('.env', 'innocent.txt')).toBe(true)
})

test('MCP tools, agents and slash commands', () => {
  const issue = { serverName: 'git.hub', toolName: 'create_issue' }
  expect(decide({ deny: ['mcp__github'] }, 'mcp__github__create_issue')).toBe('deny')
  expect(decide({ deny: ['mcp__git_hub'] }, 'call-mcp-tool', issue)).toBe('deny')
  expect(decide({ allow: ['mcp__git_hub__list'] }, 'call-mcp-tool', issue)).toBeNull()
  expect(decide({ deny: ['Agent(worker)'] }, 'spawnAgent', { role: 'worker' })).toBe('deny')
  expect(decide({ deny: ['Agent(worker)'] }, 'runAgents', { agents: [{ role: 'explorer' }, { role: 'worker' }] })).toBe('deny')
  expect(decide({ allow: ['Agent(explorer)'] }, 'runAgents', { agents: [{ role: 'explorer' }, { role: 'worker' }] })).toBeNull()
  // Commands inside a slash command are commands, but a rule for one does not approve the rest.
  const slash = { name: 'x', shellDirectives: ['git status', 'git push'] }
  expect(decide({ deny: ['Bash(git push:*)'] }, 'slashCommand', slash)).toBe('deny')
  expect(decide({ allow: ['Bash(git:*)'] }, 'slashCommand', slash)).toBeNull()
  // Approving a plan is the user's decision.
  expect(decide({ allow: ['exitPlanMode'] }, 'exitPlanMode')).toBeNull()
})

test('rules for web pages name a site', () => {
  const load = (rules: Parameters<typeof decide>[0], url: string) => decide(rules, 'webFetch', { url })
  const allow = { allow: ['WebFetch(python.org)', 'WebFetch(*.github.io)', 'WebFetch(domain:localhost:3000)'] }
  for (const url of ['https://python.org/3', 'http://www.python.org.', 'https://me.github.io/x', 'http://localhost:3000/a']) expect([url, load(allow, url)]).toEqual([url, 'allow'])
  // Allowing a site does not allow what others may run below it, or what only looks like it.
  for (const url of ['https://docs.python.org', 'https://github.io', 'https://python.org.evil.com', 'https://notpython.org', 'https://evil.com/python.org', 'https://python.org@evil.com', 'http://localhost:4000', 'nonsense']) {
    expect([url, load(allow, url)]).toEqual([url, null])
  }
  for (const url of ['https://python.org', 'https://docs.PYTHON.org']) expect(load({ deny: ['WebFetch(python.org)'] }, url)).toBe('deny')
  expect(load({ deny: ['WebFetch'] }, 'https://a.example')).toBe('deny')
  expect(decide({ allow: ['WebSearch'] }, 'webSearch', { query: 'x' })).toBe('allow')
  expect(suggestRule('webFetch', { url: 'https://www.python.org/a?b' })).toBe('WebFetch(python.org)')
  expect(suggestRule('webFetch', { url: 'http://localhost:3000' })).toBe('WebFetch(localhost:3000)')
  expect(suggestRule('webSearch', { query: 'x' })).toBe('WebSearch')
  for (const rule of ['WebFetch(https://python.org/3)', 'WebFetch(a b)', 'WebFetch(py*.org)', 'WebSearch(x)']) expect([rule, explainInvalidRule(rule) === null]).toEqual([rule, false])
})

test('the agent cannot quietly change the rules of the project', () => {
  expect(decide({ allow: ['Edit'] }, 'write', { path: '.gambit/permissions.json' })).toBe('ask')
})

test('offers a rule only where it is clear what it allows', () => {
  expect(suggestRule('bash', { command: 'npm test' })).toBe('Bash(npm test:*)')
  expect(suggestRule('bash', { command: 'npm test; rm x' })).toBeNull()
  expect(suggestRule('write', { path: 'a' })).toBe('Edit')
  expect(suggestRule('call-mcp-tool', { serverName: 'docs', toolName: 'search' })).toBe('mcp__docs__search')
  expect(suggestRule('exitPlanMode', {})).toBeNull()
})

test('rules are kept per project, and an untrusted repository cannot allow anything', async () => {
  const store = new PermissionRuleStore(root, false)
  await store.add('allow', 'Bash(npm test:*)')
  await store.add('deny', 'Bash(git push:*)', 'everywhere')
  await store.add('ask', 'Bash(npm test:*)')
  await Bun.write(path.join(root, '.gambit/permissions.json'), JSON.stringify({ allow: ['Bash'], deny: ['Read(.env)'] }))
  const texts = async (from: PermissionRuleStore) => (await from.load()).map(({ action, text, source }) => `${source} ${action} ${text}`)
  // Changing a rule replaces it.
  expect(await texts(store)).toEqual(['everywhere deny Bash(git push:*)', 'here ask Bash(npm test:*)', 'project deny Read(.env)'])
  expect(await texts(new PermissionRuleStore(root, true))).toContain('project allow Bash')

  const elsewhere = await mkdtemp(path.join(os.tmpdir(), 'gambit-rules-other-'))
  expect(await texts(new PermissionRuleStore(elsewhere, true))).toEqual(['everywhere deny Bash(git push:*)'])
  await rm(elsewhere, { recursive: true })
  expect([await store.remove('Bash(npm test:*)'), await store.remove('Bash(npm test:*)')]).toEqual([true, false])
})

test('rules that would not work are refused or named, and an unreadable file is an error', async () => {
  for (const rule of ['Bash(git push', 'Workflow(x)', '', 'mcp__github(x)']) expect(explainInvalidRule(rule)).not.toBeNull()
  for (const rule of ['Bash(echo (x))', 'Bash(*)', 'Read(a (1).txt)', 'mcp__github', 'Agent(worker)']) expect(explainInvalidRule(rule)).toBeNull()
  const store = new PermissionRuleStore(root, true)
  await expect(store.add('deny', 'Workflow(x)')).rejects.toThrow('only commands, files, agents and WebFetch')
  await Bun.write(getUserRulesPath(), '{ "everywhere": { "deny": [')
  await expect(store.load()).rejects.toThrow('Could not read the permission rules')
  // Adding a rule must not wipe the ones that could not be read.
  await expect(store.add('allow', 'Edit')).rejects.toThrow('Could not read')
})
