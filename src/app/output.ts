/** Minimal writable-stream surface (satisfied by `process.stdout`/`stderr`). */
export interface OutputStream {
  write(chunk: string): unknown
}

export interface OutputWriter {
  info: (...args: unknown[]) => void
  warn: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
}

function formatPart(part: unknown): string {
  if (typeof part === 'string') return part
  if (part instanceof Error) return part.stack ?? part.message
  return String(part)
}

function formatArgs(args: unknown[]): string {
  return args.map(formatPart).join(' ')
}

function writeLine(stream: OutputStream, args: unknown[]): void {
  const text = formatArgs(args)
  stream.write(text.endsWith('\n') ? text : `${text}\n`)
}

/**
 * Build a writer over injectable streams. `info` goes to stdout, `warn` and
 * `error` to stderr — mirroring `console.log`/`warn`/`error` routing so CLI
 * commands stay testable without spying on globals.
 */
export function createOutputWriter(
  stdout: OutputStream = process.stdout,
  stderr: OutputStream = process.stderr,
): OutputWriter {
  return {
    info: (...args) => writeLine(stdout, args),
    warn: (...args) => writeLine(stderr, args),
    error: (...args) => writeLine(stderr, args),
  }
}

/** Default writer over the real stdout/stderr. */
export const output: OutputWriter = createOutputWriter()
