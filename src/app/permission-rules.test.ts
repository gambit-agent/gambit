import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import type { PermissionRequestHandler } from '../permissions/permission-engine'
import { getUserRulesPath } from '../permissions/user-rules'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import type { ToolExecutionContext } from '../tools/tool-types'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import { prepareTurnInput } from './turn-input'

const originalRoot = workspaceRoot
let root = ''
let runtime: AppRuntime

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-rules-app-')))
  await mkdir(path.join(root, 'src'))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
})
afterEach(async () => {
  await runtime.taskRuntime.stopAll()
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const start = async (handler?: PermissionRequestHandler) => {
  runtime = await bootstrapAppRuntime({ rootPath: root, permissionRequestHandler: handler })
}
const command = async (input: string) => {
  const prepared = await prepareTurnInput(runtime, input)
  if (prepared.kind !== 'local') throw new Error('expected a local command')
  return prepared.output
}
/** Runs a tool the way the model's calls do, permissions included. */
const call = async (tool: string, input: object) => {
  const { createRuntimeToolSuite } = await import('../tools/index')
  const { executor } = await createRuntimeToolSuite({ workspaceRoot: root })
  const context: Partial<ToolExecutionContext> = {
    workspaceRoot: root, taskRuntime: runtime.taskRuntime, shellTaskRunner: runtime.shellTaskRunner, permissionEngine: runtime.permissionEngine,
  }
  return String((await executor.execute(tool, input, context)).output)
}

test('a deny rule holds in Auto, for commands, files and searches', async () => {
  await start()
  runtime.permissionEngine.setMode('Auto-accept')
  await Bun.write(path.join(root, '.env'), 'TOKEN=secret')
  await Bun.write(path.join(root, 'src/a.ts'), 'TOKEN used here')
  await Bun.write(path.join(root, 'src/token.pem'), 'TOKEN=secret')
  await command('/permissions deny Bash(git push:*)')
  await command('/permissions deny Read(.env)')
  await command('/permissions deny Read(*.pem) everywhere')

  await expect(call('bash', { command: 'cd src && git push' })).rejects.toThrow('by the rule "Bash(git push:*)"')
  await expect(call('read', { path: '.env' })).rejects.toThrow('by the rule "Read(.env)"')
  expect(await call('bash', { command: 'echo fine' })).toContain('fine')
  const found = await call('grep', { pattern: 'TOKEN', path: 'src' })
  expect(found).toContain('a.ts')
  expect(found).not.toContain('secret')
  expect(await call('glob', { pattern: '*.pem' })).toBe('No files found.')
})

test('an ask rule asks in Auto, an allow rule saves asking in Normal, and Plan stays read-only', async () => {
  const asked: string[] = []
  await start(async ({ subject }) => {
    asked.push(subject)
    return 'deny'
  })
  await command('/permissions ask Bash(npm publish:*)')
  await command('/permissions allow Bash(echo:*)')
  runtime.permissionEngine.setMode('Auto-accept')
  await expect(call('bash', { command: 'npm publish' })).rejects.toThrow('Permission denied')
  expect(asked).toHaveLength(1)
  runtime.permissionEngine.setMode('Normal')
  expect(await call('bash', { command: 'echo hi' })).toContain('hi')
  await expect(call('bash', { command: 'echo hi > a.txt' })).rejects.toThrow('Permission denied')
  expect(asked).toHaveLength(2)
  await command('/permissions allow Edit')
  runtime.permissionEngine.setMode('Plan')
  await expect(call('write', { path: 'a.txt', content: 'x' })).rejects.toThrow('Permission denied')
  expect(asked).toHaveLength(2)
})

test('"always allow" remembers the offered rule and answers everyone who waits for it', async () => {
  await start()
  runtime.permissionEngine.setMode('Normal')
  const first = call('write', { path: 'a.txt', content: 'a' })
  const second = call('write', { path: 'b.txt', content: 'b' })
  const other = call('bash', { command: 'echo a; echo b' })
  other.catch(() => undefined)
  const active = () => runtime.permissionEngine.getSnapshot().activeRequest
  while (runtime.permissionEngine.getSnapshot().requests.filter(({ state }) => state !== 'resolved').length < 3) await Bun.sleep(5)
  while (active()?.metadata?.suggestedRule !== 'Edit') {
    // The command has no rule to offer, so asking for one must not run it.
    await runtime.permissionEngine.resolveAlways(active()!.id)
    expect(active()?.metadata?.toolId).toBe('bash')
    await runtime.permissionEngine.resolve(active()!.id, 'deny')
  }
  await runtime.permissionEngine.resolveAlways(active()!.id)
  await Promise.all([first, second])
  if (active()) await runtime.permissionEngine.resolve(active()!.id, 'deny')
  await expect(other).rejects.toThrow('Permission denied')
  await call('write', { path: 'c.txt', content: 'c' })
  expect(await command('/permissions')).toContain('- allow: Edit')
  expect(await command('/permissions remove Edit')).toBe('Removed the rule Edit.')
})

test('when the rules cannot be read, nothing runs unasked', async () => {
  const asked: unknown[] = []
  await start(async ({ metadata }) => {
    asked.push(metadata?.askedBecause)
    return 'deny'
  })
  runtime.permissionEngine.setMode('Auto-accept')
  await Bun.write(getUserRulesPath(), '{ broken')
  await expect(call('bash', { command: 'echo hi' })).rejects.toThrow('Permission denied')
  expect(asked[0]).toContain('Could not read the permission rules')
})
