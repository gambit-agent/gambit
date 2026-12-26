import { expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { mapPermissionMode, resolveHeadlessTurnOutcome, runHeadless } from './headless-runner'

test('resolveHeadlessTurnOutcome surfaces an interrupted turn as an error with exit code 130', () => {
  // A SIGINT/SIGTERM abort returns normally from runTurn with interrupted set;
  // headless must not report the truncated answer as a clean success.
  const outcome = resolveHeadlessTurnOutcome({ assistantOutput: 'partial answer', interrupted: true })

  expect(outcome.finalAssistant).toBe('partial answer')
  expect(outcome.errorMessage).toBe('interrupted')
  expect(outcome.exitCode).toBe(130)
  // The result events for both json and stream-json derive is_error from the
  // error message.
  expect(Boolean(outcome.errorMessage)).toBe(true)
})

test('resolveHeadlessTurnOutcome reports completed turns as success', () => {
  const outcome = resolveHeadlessTurnOutcome({ assistantOutput: 'full answer' })

  expect(outcome).toEqual({ finalAssistant: 'full answer', exitCode: 0 })
})

test('--permission-mode acceptEdits does not turn into full auto-accept', () => {
  expect(mapPermissionMode('acceptEdits')).toBe('Accept-edits')
  expect(mapPermissionMode('Auto-accept')).toBe('Auto-accept')
})

test('gambit -p without a model tells the user to pick one with /model', async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-headless-no-model-')))
  const originalRoot = workspaceRoot
  let stdout = ''
  let stderr = ''
  const out = { write: (text: string) => { stdout += text; return true } } as unknown as NodeJS.WriteStream
  const err = { write: (text: string) => { stderr += text; return true } } as unknown as NodeJS.WriteStream
  try {
    setWorkspaceRootForTesting(root)
    setUserGambitDirectoryForTesting(path.join(root, 'home'))
    const code = await runHeadless({
      sessionMode: 'new',
      stdout: out,
      stderr: err,
      headless: { prompt: 'hello', outputFormat: 'text', verbose: false, includePartialMessages: false },
    })
    expect(code).toBe(1)
    expect(stdout).toBe('')
    expect(stderr).toContain('Error: no model selected.')
    expect(stderr).toContain('with /model <model-id>')
    expect(stderr).not.toContain(':model')
  } finally {
    setWorkspaceRootForTesting(originalRoot)
    setUserGambitDirectoryForTesting(null)
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
