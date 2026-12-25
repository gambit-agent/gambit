/** Render an unknown thrown value as a single message. */
export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The one sink for non-fatal problems the user should be able to see.
 *
 * Direct `console.*` calls are unsafe here: stderr writes corrupt the TUI's
 * alternate screen, and stdout is a protocol channel for `gambit acp` and
 * `--output-format stream-json`. `process.emitWarning` is captured by the
 * runtime-warning guard in the TUI (shown as a notice and logged) and goes to
 * stderr everywhere else.
 */
export function reportWarning(message: string, error?: unknown): void {
  process.emitWarning(error === undefined ? message : `${message} ${describeError(error)}`, {
    type: 'GambitWarning',
  })
}
