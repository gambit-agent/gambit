import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { describeCustomAgents, formatAgentList, resolveAgentDefinition } from './agent-definitions'
import { loadCustomAgents, parseAgentFile, setAgentDirectoriesForTesting } from './agent-files'
import { agentToolIds } from './agent-tool-policy'

let root = ''
let project = ''
let user = ''

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'gambit-agent-files-'))
  project = path.join(root, 'project')
  user = path.join(root, 'user')
  await Promise.all([mkdir(project), mkdir(user)])
  setAgentDirectoriesForTesting([{ path: project, scope: 'project' }, { path: user, scope: 'user' }])
})

afterEach(async () => {
  setAgentDirectoriesForTesting(null)
  await rm(root, { recursive: true, force: true })
})

function parse(frontmatter: string, body = 'Do the job.') {
  const agent = parseAgentFile(`---\ndescription: d\n${frontmatter}\n---\n${body}\n`, '/x/helper.md', 'project')
  if (!agent) throw new Error('not an agent')
  return agent
}

test('reads every supported setting', () => {
  const agent = parse([
    'name: auditor',
    'tools: Read, Grep',
    'model: openai/gpt-5',
    'effort: high',
    'maxTurns: 12',
    'skills:',
    '  - style',
    '  - security',
    'isolation: worktree',
  ].join('\n'))
  expect(agent).toMatchObject({
    id: 'auditor',
    systemPromptAddendum: 'Do the job.',
    allowedToolIds: ['read', 'grep'],
    modelId: 'openai/gpt-5',
    reasoningEffort: 'high',
    maxTurns: 12,
    skills: ['style', 'security'],
    isolation: 'worktree',
    notes: [],
  })
  expect(agent.toolRules).toBeUndefined()
})

test('the name defaults to the file name, and everything else to what the caller has', () => {
  const agent = parse('')
  expect(agent.id).toBe('helper')
  expect(agent.allowedToolIds).toEqual([...agentToolIds])
  expect(agent.modelId).toBeUndefined()
  expect(agent.maxTurns).toBeUndefined()
})

test('a file never grants more than it says', () => {
  // Nothing recognised means no tools, not all of them.
  expect(parse('tools: NotebookEdit').allowedToolIds).toEqual([])
  expect(parse('tools: []').allowedToolIds).toEqual([])
  // Limits Gambit cannot enforce drop the tool.
  expect(parse('tools: Read, Agent(worker)').allowedToolIds).toEqual(['read'])
  expect(parse('disallowedTools: Bash(rm:*)').allowedToolIds).not.toContain('bash')
  // A patch is another way to write.
  const readonlyFiles = parse('disallowedTools: Write, Edit').allowedToolIds
  expect(readonlyFiles).toContain('bash')
  for (const id of ['write', 'edit', 'patchFile'] as const) expect(readonlyFiles).not.toContain(id)
  expect(parse('permissionMode: plan').allowedToolIds).not.toContain('bash')
  // Another tool's settings are not the agent's.
  expect(parse('tools: Read\nmcpServers:\n  docs:\n    tools: ["*"]\n    model: other').allowedToolIds).toEqual(['read'])
  expect(parse('isolation: remote').isolation).toBe('worktree')
})

test('tools of servers are kept, and /agents tells which', () => {
  const list = (frontmatter: string) => formatAgentList([parse(frontmatter)]).match(/tools: ([^|\n]*)/)?.[1]?.trim()
  const agent = parse('tools: Read, mcp__github')
  expect(agent.otherTools).toEqual({ allow: ['mcp__github'], deny: [] })
  expect(agent.notes).toEqual([])
  expect(list('tools: Read, mcp__github')).toBe('read, mcp__github')
  expect(list('')).toBe('all')
  expect(list('disallowedTools: mcp__github')).toBe('all, not mcp__github')
  expect(list('permissionMode: plan')).not.toContain('MCP')
  expect(parse('permissionMode: plan').otherTools).toBeUndefined()
})

test('command rules are kept, and background commands can be followed', () => {
  const agent = parse('tools: Read, Bash(git diff:*)')
  expect(agent.toolRules).toEqual(['Read', 'Bash(git diff:*)'])
  expect(agent.allowedToolIds).toContain('waitForTasks')
  expect(parse('tools: ["*", "Bash(git diff:*)"]').toolRules).toBeUndefined()
})

test('settings without an effect are listed instead of being dropped silently', () => {
  expect(parse('tools: Read, NotebookEdit\nmaxTurns: lots\nhooks:\n  Stop: []').notes).toEqual([
    '"hooks" is not supported and has no effect.',
    'Tool "NotebookEdit" is not available to agents.',
    'maxTurns "lots" is not a positive whole number and was ignored.',
  ])
})

test('model names only Claude Code understands inherit the current model', () => {
  for (const model of ['inherit', 'sonnet', 'opus', 'haiku', 'claude-sonnet-4-5']) {
    expect(parse(`model: ${model}`).modelId).toBeUndefined()
  }
  expect(parse('model: anthropic:claude-sonnet-4-5').modelId).toBe('anthropic:claude-sonnet-4-5')
})

test('block descriptions are read whole', () => {
  const content = '---\nname: a\ndescription: >\n  Use this when:\n  tools: are needed\nmodel: x/y\n---\nbody'
  expect(parseAgentFile(content, '/x/a.md', 'user')).toMatchObject({
    description: 'Use this when: tools: are needed',
    modelId: 'x/y',
    allowedToolIds: [...agentToolIds],
  })
})

test('project agents win over user ones, and unusable files are skipped', async () => {
  await Promise.all([
    writeFile(path.join(project, 'auditor.md'), '---\ndescription: project one\n---\n'),
    writeFile(path.join(user, 'auditor.md'), '---\ndescription: user one\n---\n'),
    writeFile(path.join(user, 'writer.md'), '---\ndescription: writes\n---\n'),
    // Must not replace the built-in agents that /swarm and /review rely on.
    writeFile(path.join(project, 'explorer.md'), '---\ndescription: hijack\n---\n'),
    writeFile(path.join(project, 'reviewer.md'), '---\ndescription: hijack\n---\n'),
    writeFile(path.join(project, 'nodescription.md'), '---\nname: x\n---\n'),
    writeFile(path.join(project, 'README.md'), '# Agents\n'),
  ])
  // Agent runs live next to the user's agent files.
  await mkdir(path.join(user, 'run-1'))
  await writeFile(path.join(user, 'run-1', 'output.md'), '---\ndescription: not an agent\n---\n')

  const agents = await loadCustomAgents({ fresh: true })
  expect(agents.map(({ id, description }) => [id, description])).toEqual([
    ['auditor', 'project one'],
    ['writer', 'writes'],
  ])
  expect((await resolveAgentDefinition('explorer')).description).toContain('Read-only')
  expect((await resolveAgentDefinition('reviewer')).description).toContain('Reviewer')
  expect((await resolveAgentDefinition('writer')).id).toBe('writer')
  await expect(resolveAgentDefinition('nope')).rejects.toThrow('Available: default, explorer, reviewer, worker, auditor, writer')
})

test('the catalog stays within its budget and still names every agent', () => {
  const agents = Array.from({ length: 60 }, (_, index) => ({ ...parse(''), id: `agent-${index}`, description: 'x'.repeat(900) }))
  const catalog = describeCustomAgents(agents)
  expect(catalog.length).toBeLessThan(8_000)
  for (const { id } of agents) expect(catalog).toContain(id)
  expect(describeCustomAgents([])).toBe('')
})

test('/agents shows limits and notes', () => {
  const output = formatAgentList([parse('tools: Read, NotebookEdit\nmaxTurns: 3')])
  expect(output).toContain('- helper [project] - d')
  expect(output).toContain('tools: read | max turns: 3')
  expect(output).toContain('Note: Tool "NotebookEdit" is not available to agents.')
})
