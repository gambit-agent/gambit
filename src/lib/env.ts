/**
 * Low-level typed readers for `process.env`.
 *
 * `src/config.ts` stays the high-level home for parsed/validated values;
 * this module is the single low-level import site so future `Bun.env` vs
 * `process.env` questions have one answer. (In Bun they are the same object,
 * but the indirection documents intent and gives tests a seam.)
 *
 * Spawn `env:` passthroughs hand children `getChildEnvObject()` rather than
 * `process.env`: inheriting the user's environment is correct, but variables
 * this process synthesized for itself (see `markSyntheticEnv`) must not leak
 * into the child.
 */

/** Raw read; returns the raw value (possibly '') or undefined when unset. */
export function getEnv(name: string): string | undefined {
  return process.env[name]
}

/** Read with fallback when unset. */
export function getEnvOr(name: string, fallback: string): string {
  return process.env[name] ?? fallback
}

/** Trimmed read; empty/whitespace-only counts as unset. */
export function getTrimmedEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim()
  return raw ? raw : undefined
}

/** Trimmed read with default fallback. */
export function getTrimmedEnvOr(name: string, fallback: string): string {
  return getTrimmedEnv(name) ?? fallback
}

/** Direct handle to the process environment (for spawn passthroughs/tests). */
export function getEnvObject(): NodeJS.ProcessEnv {
  return process.env
}

/** Test seam: set a variable in the process environment. */
export function setEnv(name: string, value: string): void {
  process.env[name] = value
}

/** Test seam: delete a variable from the process environment. */
export function deleteEnv(name: string): void {
  delete process.env[name]
}

/**
 * Variables this process set on *itself* to configure its own in-process
 * libraries, rather than inheriting them from the user's shell.
 *
 * Children must not see them. `NODE_ENV=production` is the motivating case:
 * it exists only so React picks its production build at import time, but a
 * child that inherits it gets an `npm install` without devDependencies and a
 * `vite`/`next` build silently switched into production mode.
 */
const syntheticEnv = new Map<string, string>()

/**
 * Records that this process synthesized `name` with `value`, so children do
 * not inherit it.
 */
export function markSyntheticEnv(name: string, value: string): void {
  syntheticEnv.set(name, value)
}

/**
 * The environment to hand to spawned children: a copy of the live process env
 * minus every variable this process synthesized for its own use. Callers that
 * genuinely want the raw environment still use {@link getEnvObject}.
 *
 * A key is stripped only while it still holds the value we wrote — anything
 * that deliberately sets it afterwards is a real value and reaches children.
 */
export function getChildEnvObject(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const [key, value] of syntheticEnv) {
    if (env[key] === value) {
      delete env[key]
    }
  }
  return env
}
