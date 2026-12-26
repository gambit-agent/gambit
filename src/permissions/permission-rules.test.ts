import { expect, test } from 'bun:test'

import { evaluatePermissionMode } from './permission-rules'

test('plan mode keeps read-only tools available without prompting', () => {
  for (const toolId of ['read', 'readFile', 'glob', 'globFiles', 'grep', 'grepFiles', 'searchFiles']) {
    expect(evaluatePermissionMode('Plan', { toolId, subject: toolId })).toBe('allow')
  }
})

test('plan mode allows read-only shell inspection commands', () => {
  for (const command of [
    'ls -la',
    'cat src/index.ts',
    'git status',
    'git log --oneline -5',
    'git diff',
    'rg "plan mode" src',
    'find src -name "*.ts"',
    'ls src | head -20',
  ]) {
    expect(
      evaluatePermissionMode('Plan', {
        toolId: 'bash',
        subject: `Run shell command: ${command}`,
        metadata: { command },
      }),
    ).toBe('allow')
  }
})

test('plan mode blocks workspace-mutating shell commands', () => {
  for (const command of [
    'rm -rf build',
    'touch new-file.txt',
    'mv a.txt b.txt',
    'cp a.txt b.txt',
    'mkdir tmp',
    'cat src/index.ts > out.txt',
    'sed -i "s/a/b/" file.txt',
    'git commit -m "nope"',
    'git checkout -- file.txt',
    'npm install',
    'echo hi && rm file.txt',
  ]) {
    expect(
      evaluatePermissionMode('Plan', {
        toolId: 'bash',
        subject: `Run shell command: ${command}`,
        metadata: { command },
      }),
    ).toBe('deny')
  }
})

test('plan mode blocks workspace-mutating file tools', () => {
  for (const toolId of ['write', 'writeFile', 'edit', 'editFile', 'patchFile']) {
    expect(evaluatePermissionMode('Plan', { toolId, subject: toolId })).toBe('deny')
  }
})

test('plan mode allows plan file writes', () => {
  for (const toolId of ['write', 'writeFile', 'edit', 'editFile', 'patchFile']) {
    expect(
      evaluatePermissionMode('Plan', {
        toolId,
        subject: 'Write the plan',
        metadata: { isPlanFileWrite: true },
      }),
    ).toBe('allow')
  }
})

test('plan mode runs explorer subagents without prompting', () => {
  expect(evaluatePermissionMode('Plan', { toolId: 'spawnAgent', subject: 'Explore' })).toBe('allow')
  expect(evaluatePermissionMode('Plan', { toolId: 'runAgents', subject: 'Explore' })).toBe('allow')
  expect(evaluatePermissionMode('Plan', { toolId: 'workflow', subject: 'Explore' })).toBe('allow')
})

test('exitPlanMode asks so the approval overlay can open', () => {
  expect(evaluatePermissionMode('Plan', { toolId: 'exitPlanMode', subject: 'Review plan' })).toBe('ask')
})

test('normal mode still asks before running shell commands and file edits', () => {
  expect(
    evaluatePermissionMode('Normal', {
      toolId: 'bash',
      subject: 'Run shell command: ls',
      metadata: { command: 'ls' },
    }),
  ).toBe('ask')
  expect(evaluatePermissionMode('Normal', { toolId: 'write', subject: 'Write file' })).toBe('ask')
})

test('accept-edits runs edits and read-only commands but not other commands', () => {
  const bash = (command: string) =>
    evaluatePermissionMode('Accept-edits', { toolId: 'bash', subject: command, metadata: { command } })
  for (const toolId of ['edit', 'write', 'patchFile', 'editFile', 'read', 'spawnAgent']) {
    expect(evaluatePermissionMode('Accept-edits', { toolId, subject: toolId })).toBe('allow')
  }
  expect(bash('git status')).toBe('allow')
  expect(bash('rm -rf build')).toBe('ask')
  expect(bash('npm publish')).toBe('ask')
  expect(evaluatePermissionMode('Accept-edits', { toolId: 'mcp__db__drop', subject: 'drop' })).toBe('ask')
})
