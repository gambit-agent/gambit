import { getEnvObject, markSyntheticEnv } from '../lib/env'

/**
 * React and its reconciler pick their development or production build from
 * `process.env.NODE_ENV` the moment they are first imported. `bun run` leaves
 * the variable unset, so every launch through the npm shim or `bun run
 * src/gambit.tsx` was rendering the TUI with React's development build, which
 * carries extra validation on every render and commit. The CLI entry imports
 * this module before anything that pulls in React.
 *
 * Only an unset variable is touched: an explicit `NODE_ENV=development` (or
 * the `test` value `bun test` sets) is left alone.
 *
 * Reads/writes go through the shared env accessor (`getEnvObject()` returns
 * the live `process.env` object); the parameter default is evaluated lazily
 * so tests can pass a fake env.
 *
 * The value is for *this* process only. Setting it on `process.env` would
 * otherwise be inherited by every shell command and MCP server the agent
 * spawns — turning a user's `npm install` into one without devDependencies —
 * so a value we synthesized is registered with `markSyntheticEnv` and stripped
 * from the child environment by `getChildEnvObject()`.
 */
export function ensureProductionEnv(env: { NODE_ENV?: string } = getEnvObject()): void {
  if (env.NODE_ENV === undefined || env.NODE_ENV === '') {
    env.NODE_ENV = 'production'
    if (env === getEnvObject()) {
      markSyntheticEnv('NODE_ENV', 'production')
    }
  }
}

ensureProductionEnv()
