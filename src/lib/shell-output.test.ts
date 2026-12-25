import { describe, expect, test } from 'bun:test'

import { MAX_SHELL_OUTPUT } from '../config'
import { appendTruncationNotice } from './process-output'
import { formatShellResult } from './shell-output'

describe('formatShellResult', () => {
  test('reports a numeric exit code with stdout and stderr', () => {
    const output = formatShellResult(2, 'out', 'err')

    expect(output).toContain('exit_code: 2')
    expect(output).toContain('stdout:\nout')
    expect(output).toContain('stderr:\nerr')
    expect(output).not.toContain('signal:')
  })

  test('reports exit code 0 as success', () => {
    const output = formatShellResult(0, 'ok', '')

    expect(output).toContain('exit_code: 0')
    expect(output).toContain('stderr: <empty>')
  })

  test('reports a signalled process as a failure, not exit code 0', () => {
    const output = formatShellResult(null, '', '', { signal: 'SIGTERM' })

    expect(output).toContain('exit_code: 143')
    expect(output).toContain('signal: SIGTERM')
    expect(output).not.toContain('exit_code: 0')
  })

  test('accepts a signal name without the SIG prefix', () => {
    const output = formatShellResult(undefined, '', '', { signal: 'kill' })

    expect(output).toContain('exit_code: 137')
    expect(output).toContain('signal: kill')
  })

  test('reports a missing exit code without a signal as a failure', () => {
    const output = formatShellResult(null, '', '')

    expect(output).toContain('exit_code: 1')
    expect(output).not.toContain('exit_code: 0')
    expect(output).toContain('stdout: <empty>')
  })

  test('keeps the capture-time truncation notice of bounded output', () => {
    const bounded = appendTruncationNotice({ text: 'x'.repeat(MAX_SHELL_OUTPUT), truncated: true }, 'stdout')
    const output = formatShellResult(0, bounded, '')

    expect(output).toContain('[stdout truncated]')
    expect(output).not.toContain('[truncated 20 characters]')
  })
})
