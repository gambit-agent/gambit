import { describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'

import { parseAllowedTools, parseFrontmatter } from '../lib/frontmatter'
import { setSkillDirectoriesForTesting } from '../lib/skills'
import { createRuntimeToolSuite } from './index'
import { DefaultToolExecutionPipeline } from './tool-execution-pipeline'
import { createToolRegistry } from './tool-registry'
import { ToolRestriction } from './tool-restriction'
import type { AnyToolDefinition } from './tool-types'

const bash = (command: string) => ({ command })

test('parses the list styles people write', () => {
  expect(parseAllowedTools('Bash(git add:*), Read Grep')).toEqual(['Bash(git add:*)', 'Read', 'Grep'])
  expect(parseAllowedTools('["Read", "Bash(npm test)"]')).toEqual(['Read', 'Bash(npm test)'])
  const { values } = parseFrontmatter('---\nallowed-tools:\n  - Read\n  - Bash(git add:*)\ndescription: x\n---\nbody')
  expect(parseAllowedTools(values['allowed-tools']!)).toEqual(['Read', 'Bash(git add:*)'])
  expect(values.description).toBe('x')
})

describe('restriction', () => {
  test('without a list nothing is limited', () => {
    expect(new ToolRestriction({ allowedTools: [] }).explainDenial('bash', bash('ls'))).toBeNull()
  })

  test('understands other clients\' tool names and never blocks control tools', () => {
    const limit = new ToolRestriction({ source: '/x', allowedTools: ['Read', 'Edit', 'mcp__github'] })
    for (const id of ['read', 'readFile', 'edit', 'patchFile', 'mcp__github__get_issue', 'waitForTasks']) {
      expect(limit.explainDenial(id, {})).toBeNull()
    }
    expect(limit.explainDenial('mcp__githubx__get', {})).toContain('/x')
    expect(limit.explainDenial('bash', bash('ls'))).toContain('not permitted')
  })

  test('a command rule admits only that one simple command', () => {
    const limit = new ToolRestriction({ allowedTools: ['Bash(git add:*)', 'Bash(git commit *)', 'Bash(npm test)'] })
    const denied = (command: string) => limit.explainDenial('bash', bash(command)) !== null
    for (const command of ['git add .', 'git add', 'git commit -m "a; b && c"', "git commit -m 'x | y'", 'npm test']) {
      expect([command, denied(command)]).toEqual([command, false])
    }
    for (const command of [
      'git address', 'git push', 'npm test -- --watch', 'git add . && rm -rf /', 'git add . ; ls', 'git add $(rm x)',
      'git commit -m "$(rm x)"', 'git add `rm x`', 'git add > x', 'git add .\nrm x', "git add \\'; rm x; \\'", 'git add x & rm x',
    ]) {
      expect([command, denied(command)]).toEqual([command, true])
    }
  })

  test('skills add up, but cannot widen what the user started', () => {
    const own = new ToolRestriction()
    own.activate('skill a', ['read'])
    expect(own.explainDenial('bash', bash('ls'))).not.toBeNull()
    own.activate('skill b', ['bash'])
    expect(own.explainDenial('bash', bash('ls'))).toBeNull()
    own.activate('skill c', undefined)
    expect(own.explainDenial('write', {})).toBeNull()

    const started = new ToolRestriction({ source: '/review', allowedTools: ['read'] })
    started.activate('skill c', undefined)
    expect(started.explainDenial('write', {})).toContain('/review')
    expect(new ToolRestriction({ parent: started }).explainDenial('write', {})).toContain('/review')
  })
})

test('the pipeline refuses a restricted tool, including one called from a workflow', async () => {
  let ran = 0
  const tool = (id: string, execute: AnyToolDefinition['execute']): AnyToolDefinition => ({
    id, displayName: id, description: id, readOnly: true, inputSchema: z.object({}), execute,
  })
  const pipeline = new DefaultToolExecutionPipeline(createToolRegistry([
    tool('write', async () => { ran += 1 }),
    tool('workflow', async (_input, context) => context.callTool!('write', {})),
  ]))
  const toolRestriction = new ToolRestriction({ allowedTools: ['workflow'] })
  await expect(pipeline.run('write', {}, { toolRestriction })).rejects.toThrow('not permitted')
  await expect(pipeline.run('workflow', {}, { toolRestriction })).rejects.toThrow('not permitted')
  expect(ran).toBe(0)
})

test('activating a skill limits the calls that follow it', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gambit-skill-limit-'))
  await mkdir(path.join(root, 'look'))
  await writeFile(path.join(root, 'look', 'SKILL.md'), '---\nname: look\ndescription: d\nallowed-tools: Read, Bash(git log:*)\n---\nLook.')
  setSkillDirectoriesForTesting({ project: [root], user: [] })
  try {
    const { executor } = await createRuntimeToolSuite({ includeMCPTools: false })
    const toolRestriction = new ToolRestriction()
    const activation = await executor.execute('activateSkill', { name: 'look' }, { toolRestriction })
    expect(activation.output).toContain('Allowed tools for the rest of this turn: Read, Bash(git log:*)')
    await expect(executor.execute('bash', { command: 'git push' }, { toolRestriction })).rejects.toThrow('skill "look"')
  } finally {
    setSkillDirectoriesForTesting({ project: null, user: null })
    await rm(root, { recursive: true, force: true })
  }
})
