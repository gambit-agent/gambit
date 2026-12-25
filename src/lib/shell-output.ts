/** Shell convention: a process killed by signal N reports exit code 128 + N. */
const SIGNAL_EXIT_CODES: Record<string, number> = {
  SIGHUP: 1,
  SIGINT: 2,
  SIGQUIT: 3,
  SIGILL: 4,
  SIGTRAP: 5,
  SIGABRT: 6,
  SIGBUS: 7,
  SIGFPE: 8,
  SIGKILL: 9,
  SIGUSR1: 10,
  SIGSEGV: 11,
  SIGUSR2: 12,
  SIGPIPE: 13,
  SIGALRM: 14,
  SIGTERM: 15,
}

function signalExitCode(signal: string): number {
  const normalized = signal.trim().toUpperCase()
  const signalNumber = SIGNAL_EXIT_CODES[normalized.startsWith('SIG') ? normalized : `SIG${normalized}`]
  return signalNumber === undefined ? 1 : 128 + signalNumber
}

export interface ShellResultFormatOptions {
  /** Signal that terminated the process (the child process `close` event's signal). */
  signal?: string | null
}

/**
 * Renders shell output for the model. A process killed by a signal (timeout,
 * cancellation) has no exit code; report that as a failure — 128 + signal
 * number plus the signal name — rather than letting it collapse to exit code 0.
 *
 * `stdout`/`stderr` must already be bounded (see `collectBoundedText`). They are
 * emitted verbatim: truncating again here would cut off the capture-time
 * truncation notice and report only the notice's own length as missing.
 */
export function formatShellResult(
  exitCode: number | null | undefined,
  stdout: string,
  stderr: string,
  options: ShellResultFormatOptions = {},
): string {
  const signal = options.signal?.trim() ? options.signal.trim() : null
  // A missing exit code with no signal (e.g. a Windows taskkill with no
  // signal reported) is still a failure, never a success.
  const reportedExitCode = typeof exitCode === 'number' ? exitCode : signal ? signalExitCode(signal) : 1
  const outputParts = [`exit_code: ${reportedExitCode}`]
  if (signal) {
    outputParts.push(`signal: ${signal}`)
  }
  outputParts.push(stdout ? `stdout:\n${stdout}` : 'stdout: <empty>')
  outputParts.push(stderr ? `stderr:\n${stderr}` : 'stderr: <empty>')
  return outputParts.join('\n\n')
}
