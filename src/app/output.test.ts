import { describe, expect, test } from 'bun:test'

import { createOutputWriter } from './output'
import { runUpdate } from './update'

function captureStreams(): {
  stdoutChunks: string[]
  stderrChunks: string[]
  out: ReturnType<typeof createOutputWriter>
} {
  const stdoutChunks: string[] = []
  const stderrChunks: string[] = []
  const out = createOutputWriter(
    { write: (chunk: string) => { stdoutChunks.push(chunk); return true } },
    { write: (chunk: string) => { stderrChunks.push(chunk); return true } },
  )
  return { stdoutChunks, stderrChunks, out }
}

describe('output writer routing', () => {
  test('runUpdate usage errors go to the injected stderr stream', async () => {
    const { stdoutChunks, stderrChunks, out } = captureStreams()

    const exitCode = await runUpdate(['--bad-flag'], out)

    expect(exitCode).toBe(1)
    expect(stdoutChunks.join('')).toBe('')
    expect(stderrChunks.join('')).toContain('Unknown update option: --bad-flag')
    expect(stderrChunks.join('')).toContain('gambit update --help')
  })

  test('info goes to stdout, warn/error go to stderr', () => {
    const { stdoutChunks, stderrChunks, out } = captureStreams()

    out.info('hello install')
    out.warn('a warning')
    out.error('a failure')

    expect(stdoutChunks).toEqual(['hello install\n'])
    expect(stderrChunks).toEqual(['a warning\n', 'a failure\n'])
  })
})
