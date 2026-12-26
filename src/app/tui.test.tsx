import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { TextareaRenderable } from '@opentui/core'
import { createMockKeys } from '@opentui/core/testing'
import { testRender } from '@opentui/react/test-utils'
import { act } from 'react'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import type { ConversationMessage } from '../conversation/conversation-types'
import { readGitChanges } from '../lib/git-changes'
import { getTodos } from '../lib/todos'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { createRuntimeToolSuite } from '../tools/index'
import { AppShell } from './AppShell'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'

const originalRoot = workspaceRoot
let root = ''
let runtime: AppRuntime
let view: Awaited<ReturnType<typeof testRender>>
let keys: ReturnType<typeof createMockKeys>

const settle = async (ms = 20) => {
  await act(async () => {
    await Bun.sleep(ms)
  })
  await act(async () => {
    await view.renderOnce()
  })
  // The app may start another frame by itself; the screen cannot be read while one is drawn.
  while (view.renderer.getSchedulerState().isRendering) await Bun.sleep(1)
}
/** Waits for something that takes a moment, such as reading files. */
const until = async (text: string) => {
  await settle()
  for (let attempt = 0; attempt < 100 && !frame().includes(text); attempt += 1) await settle()
  expect(frame()).toContain(text)
}
const press = async (run: () => unknown) => {
  await act(async () => {
    await run()
  })
  await settle()
}
const frame = () => view.captureCharFrame()
const composer = () => (view.renderer.currentFocusedRenderable as TextareaRenderable | null)?.plainText

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-tui-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
  runtime = await bootstrapAppRuntime({ rootPath: root })
  runtime.permissionEngine.setMode('Auto-accept')
  view = await testRender(<AppShell runtime={runtime} launchOptions={{ mode: 'new' }} />, { width: 140, height: 40, kittyKeyboard: true, exitOnCtrlC: false })
  keys = createMockKeys(view.renderer, { kittyKeyboard: true })
  await settle(50)
})
afterEach(async () => {
  await act(async () => {
    view.renderer.destroy()
  })
  await runtime.taskRuntime.stopAll()
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const log = Array.from({ length: 50 }, (_, index) => `log line ${index}`).join('\n')

/** Runs a tool and records it like a turn does. */
async function call(toolName: string, toolArgs: Record<string, unknown>): Promise<void> {
  const { executor } = await createRuntimeToolSuite({ workspaceRoot: root })
  const { output } = await executor.execute(toolName, toolArgs, { workspaceRoot: root, fileHistory: runtime.fileHistory })
  const message: ConversationMessage = {
    id: crypto.randomUUID(), role: 'tool', content: '', timestamp: new Date().toISOString(),
    metadata: { toolName, toolArgs, toolResult: output, toolStatus: 'completed' },
  }
  await act(async () => {
    await runtime.conversationStore.appendMessage(message)
  })
}

test('a long paste goes where the cursor is, as one piece that can be viewed, removed or edited', async () => {
  // Wide characters take two columns, which must not shift the position.
  await press(() => keys.typeText('你好 look  now'))
  for (let step = 0; step < 4; step += 1) await press(() => keys.pressArrow('left'))
  await press(() => keys.pasteBracketedText(log))
  expect(composer()).toBe('你好 look [Pasted text #1 +50 lines] now')
  expect(frame()).toContain('Ctrl+Y or click to view')

  await press(() => keys.pressKey('y', { ctrl: true }))
  expect(frame()).toContain('50 lines')
  expect(frame()).toContain('log line 20')
  await press(() => keys.pressKey('e'))
  expect(composer()).toBe(`你好 look ${log} now`)

  await press(() => keys.pressKey('c', { ctrl: true }))
  await press(() => keys.typeText('x '))
  await press(() => keys.pasteBracketedText(log))
  await press(() => keys.pressBackspace())
  expect(composer()).toBe('x ')
})

test('files dropped on the terminal become mentions', async () => {
  await Bun.write(path.join(root, 'src/a.ts'), 'a')
  await press(() => keys.pasteBracketedText(`"${path.join(root, 'src/a.ts')}"`))
  expect(composer()).toBe('@src/a.ts ')
})

test('todos and changes show next to the conversation, or above the message when it is narrow', async () => {
  expect(frame()).toContain('What are we working on?')
  await Bun.write(path.join(root, 'app.ts'), 'one\ntwo\nthree\n')
  await call('updateTodos', { todos: [{ content: 'Find it', status: 'completed' }, { content: 'Fix it', status: 'in_progress' }] })
  await call('edit', { path: 'app.ts', oldString: 'two', newString: 'TWO' })
  await call('write', { path: 'new.ts', content: 'export {}\n' })
  await until('Changes')
  for (const text of ['Todos', '1/2', '▸ Fix it', '+2 -1', 'new.ts']) expect(frame()).toContain(text)

  await press(() => keys.pressKey('g', { ctrl: true }))
  expect(frame()).toContain('Changes in this conversation')
  expect(frame()).toMatch(/2 - two\s+/)
  expect(frame()).toMatch(/2 \+ TWO\s+/)
  await press(() => keys.pressArrow('right'))
  expect(frame()).toContain('1 + export {}')
  await press(() => keys.pressEscape())
  await settle(80)
  expect(frame()).not.toContain('Changes in this conversation')

  await press(() => view.resize(80, 30))
  expect(frame()).not.toContain('▸ Fix it')
  expect(frame()).toContain('Todos 1/2 done · Fix it')
})

test('the todo list survives compaction', async () => {
  await call('updateTodos', { todos: [{ content: 'Keep going', status: 'in_progress' }] })
  await act(async () => {
    await runtime.conversationStore.appendMessages(Array.from({ length: 12 }, (_, index): ConversationMessage => ({
      id: `m${index}`, role: index % 2 ? 'assistant' : 'user', content: 'word '.repeat(4_000), timestamp: new Date().toISOString(),
    })))
    expect((await runtime.conversationRunner.compact({ force: true })).compacted).toBe(true)
  })
  const { messages } = runtime.conversationStore.getSnapshot()
  expect(messages.some(({ metadata }) => metadata?.toolName === 'updateTodos')).toBe(false)
  expect(getTodos(messages)).toEqual([{ content: 'Keep going', status: 'in_progress' }])
  // Also after a restart.
  expect(getTodos(await runtime.conversationStore.loadMessages())).toHaveLength(1)
})

test('undoing takes the changes off the list', async () => {
  await Bun.write(path.join(root, 'app.ts'), 'one\n')
  const before = Date.now()
  await call('edit', { path: 'app.ts', oldString: 'one', newString: 'two' })
  expect(await runtime.fileHistory.listChanges(before, root)).toMatchObject([{ path: 'app.ts', additions: 1, removals: 1, status: 'modified' }])
  expect(await runtime.fileHistory.listChanges(Date.now() + 1, root)).toEqual([])
  await runtime.fileHistory.undoSince(before)
  expect(await runtime.fileHistory.listChanges(before, root)).toEqual([])
})

test('asking to edit shows what would change', async () => {
  await Bun.write(path.join(root, 'app.ts'), Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join('\n'))
  runtime.permissionEngine.setMode('Normal')
  const input = { path: 'app.ts', oldString: 'line 20', newString: 'line twenty' }
  const answer = runtime.permissionEngine.request({ toolId: 'edit', subject: 'Edit file: app.ts', metadata: { input } })
  await until('20 + line twenty')
  expect(frame()).toContain('20 - line 20')
  // The keys of the message field do not reach the dialog, nor the other way round.
  await press(() => keys.pressKey('g', { ctrl: true }))
  expect(frame()).not.toContain('Changes in this conversation')
  await press(() => keys.pressKey('n'))
  expect(await answer).toBe('deny')
})

test('uncommitted changes include new files and work before the first commit', async () => {
  const git = (...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root })
  git('init', '-q')
  await Bun.write(path.join(root, 'a.txt'), 'one\n')
  const names = async () => (await readGitChanges(root))?.map(({ path: name, status, additions, removals }) => [name, status, additions, removals])
  expect(await names()).toContainEqual(['a.txt', 'added', 1, 0])
  git('add', 'a.txt')
  git('commit', '-qm', 'first')
  await Bun.write(path.join(root, 'a.txt'), 'two\n')
  await Bun.write(path.join(root, 'ü b.txt'), 'new\n')
  expect(await names()).toContainEqual(['a.txt', 'modified', 1, 1])
  expect(await names()).toContainEqual(['ü b.txt', 'added', 1, 0])
})
