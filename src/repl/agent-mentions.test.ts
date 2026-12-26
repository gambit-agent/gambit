import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { setAgentDirectoriesForTesting } from '../agents/agent-files'
import type { AppRuntime } from '../app/bootstrap'
import { prepareTurnInput } from '../app/turn-input'
import { setupTempWorkspace, type TempWorkspace } from '../lib/test-workspace'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import type { TaskRecord } from '../tasks/task-types'
import { fakeTask } from '../tools/test-fixtures'
import { findAgentMentions, getMentionMatches } from './agent-mentions'

let workspace: TempWorkspace

beforeEach(async () => {
  workspace = await setupTempWorkspace('gambit-agent-mentions-')
  setUserGambitDirectoryForTesting(path.join(workspace.dir, 'home'))
  const agents = path.join(workspace.dir, '.gambit', 'agents')
  setAgentDirectoriesForTesting([{ path: agents, scope: 'project' }])
  await write('.gambit/agents/reviewer.md', '---\ndescription: Reviews diffs\n---\nReview.')
  await write('notes.txt', 'some notes')
})

afterEach(async () => {
  setAgentDirectoriesForTesting(null)
  setUserGambitDirectoryForTesting(null)
  await workspace.cleanup()
})

async function write(file: string, content: string): Promise<void> {
  const target = path.join(workspace.dir, file)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, content)
}

async function prepare(input: string, tasks: TaskRecord[] = []) {
  // Only the parts a plain message touches.
  const runtime = {
    conversationStore: { getSnapshot: () => ({ conversationId: 'c', messages: [] }) },
    taskRuntime: { getSnapshot: () => ({ tasks }) },
  } as unknown as AppRuntime
  const prepared = await prepareTurnInput(runtime, input)
  return prepared.kind === 'run' ? prepared : { ...prepared, prompt: undefined, hiddenContext: undefined }
}

test('finds agents by name wherever a mention can stand', () => {
  const agents = [{ id: 'reviewer' }, { id: 'agent-smith' }, { id: 'v2.1' }]
  const find = (text: string, taken?: string[]) => findAgentMentions(text, agents, new Set(taken)).map(({ id }) => id)
  expect(find('@reviewer: look, then (@v2.1).')).toEqual(['reviewer', 'v2.1'])
  expect(find('ask @Reviewer and @reviewer again')).toEqual(['reviewer'])
  expect(find('@agent-reviewer @agent-smith')).toEqual(['reviewer', 'agent-smith'])
  // Addresses, paths, packages and other names.
  expect(find('me@reviewer @reviewer/src @reviewer.md @reviewers @types/node')).toEqual([])
  // The name is a file here; the prefix still means the agent.
  expect(find('@reviewer', ['reviewer'])).toEqual([])
  expect(find('@agent-reviewer', ['reviewer'])).toEqual(['reviewer'])
})

test('a mention keeps the message as typed and tells the model whom to delegate to', async () => {
  for (const input of ['@reviewer check the parser', 'check the parser with @reviewer']) {
    const { prompt, hiddenContext } = await prepare(input)
    expect(prompt).toBe(input)
    expect(hiddenContext).toContain('- @reviewer: role "reviewer"\n')
    expect(hiddenContext).toContain('not written by the user')
  }
  expect((await prepare('have @explorer look')).hiddenContext).toContain('role "explorer"')
  expect((await prepare('check the parser')).hiddenContext).toBeUndefined()
})

test('files can be attached in the same message', async () => {
  const { prompt, hiddenContext } = await prepare('@reviewer check @notes.txt')
  expect(prompt).toContain('some notes')
  expect(hiddenContext).toContain('role "reviewer"')
})

test('an earlier run is offered for follow-ups, but not one that is out of reach', async () => {
  const run = (id: string, overrides: Partial<TaskRecord>, startedBy?: string) =>
    fakeTask({ id, title: 'Review', sessionId: 'c', metadata: { agentRole: 'reviewer', startedBy }, ...overrides })
  const { hiddenContext } = await prepare('@reviewer again', [
    run('nested', {}, 'another-agent'),
    run('elsewhere', { sessionId: 'other' }),
    run('newest', {}),
    run('older', {}),
  ])
  expect(hiddenContext).toContain('last used in task newest ("Review", completed)')
  for (const id of ['nested', 'elsewhere', 'older']) expect(hiddenContext).not.toContain(id)
})

test('a prompt template of the same name still wins at the start of a message', async () => {
  await write('.gambit/prompts/reviewer.md', 'Template: {{ARGUMENTS}}')
  expect(await prepare('@reviewer x')).toMatchObject({ prompt: 'Template: x', hiddenContext: undefined })
  expect((await prepare('@agent-reviewer x')).hiddenContext).toContain('role "reviewer"')
  expect((await prepare('@reviewer ask @explorer')).hiddenContext).toContain('role "explorer"')
  // So the picker inserts the name that reaches the agent.
  expect((await getMentionMatches('revi'))[0]).toMatchObject({ kind: 'agent', insertText: 'agent-reviewer' })
})

test('an unknown name says what was looked for', async () => {
  expect(await prepare('@reviwer x')).toMatchObject({ kind: 'local', isError: true, output: expect.stringContaining('/agents') })
})

test('a name that starts with what was typed comes first', async () => {
  await write('.gambit/agents/a-reviewer.md', '---\ndescription: d\n---\n')
  await write('src/reviewer-notes.txt', '')
  expect((await getMentionMatches('rev')).map(({ label }) => label)).toEqual(['reviewer', 'a-reviewer', 'src/reviewer-notes.txt'])
})

test('the picker offers agents and files together', async () => {
  const labels = async (query: string) => (await getMentionMatches(query)).map(({ kind, label }) => `${kind}:${label}`)
  expect((await labels(''))[0]).toBe('agent:reviewer')
  expect(await labels('')).toContain('file:notes.txt')
  expect(await labels('')).not.toContain('agent:worker')
  expect(await labels('work')).toContain('agent:worker')
  expect(await labels('notes')).toEqual(['file:notes.txt'])
  expect(await labels('agent-rev')).toContain('agent:reviewer')
})
