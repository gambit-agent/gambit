import { expect, test } from 'bun:test'

import { mapPermissionMode, NO_MODEL_SELECTED_ERROR, resolveHeadlessTurnOutcome } from './headless-runner'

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

test('the missing-model error points at /model', () => {
  expect(NO_MODEL_SELECTED_ERROR).toContain('with /model <model-id>')
  expect(NO_MODEL_SELECTED_ERROR).not.toContain(':model')
})
