/**
 * Test-only helpers for environment and workspace isolation.
 *
 * Import from tests only — never from production code.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { deleteEnv, getEnv, setEnv } from './env'

/**
 * Run `fn` with `vars` applied to the process environment, restoring every
 * key afterwards (even when `fn` throws). A value of `undefined` deletes the
 * key for the duration.
 *
 * In Bun, `process.env` and `Bun.env` are the same object, so this covers
 * both spellings.
 */
export async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T | Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {}
  for (const key of Object.keys(vars)) {
    saved[key] = getEnv(key)
    const value = vars[key]
    if (value === undefined) deleteEnv(key)
    else setEnv(key, value)
  }
  try {
    return await fn()
  } finally {
    for (const key of Object.keys(vars)) {
      const value = saved[key]
      if (value === undefined) deleteEnv(key)
      else setEnv(key, value)
    }
  }
}

export interface TempWorkspace {
  dir: string
  cleanup: () => Promise<void>
}

/**
 * Create a temp workspace directory and point both the environment and the
 * config module at it. Both updates are needed because `config.ts` snapshots
 * `WORKSPACE_ROOT` into a module-level `let` at import time: setting the env
 * var alone does nothing at runtime, and calling the setter alone leaves the
 * environment inconsistent for code that reads `process.env` directly.
 */
export async function setupTempWorkspace(prefix = 'gambit-test-'): Promise<TempWorkspace> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix))
  const savedEnv = getEnv('WORKSPACE_ROOT')
  const savedValue = workspaceRoot
  setEnv('WORKSPACE_ROOT', dir)
  setWorkspaceRootForTesting(dir)
  let cleaned = false
  return {
    dir,
    cleanup: async () => {
      if (cleaned) return
      cleaned = true
      await rm(dir, { recursive: true, force: true })
      if (savedEnv === undefined) deleteEnv('WORKSPACE_ROOT')
      else setEnv('WORKSPACE_ROOT', savedEnv)
      setWorkspaceRootForTesting(savedValue)
    },
  }
}

/** Wrapper-style variant of `setupTempWorkspace`: run `fn(dir)`, then clean up. */
export async function withTempWorkspace<T>(fn: (dir: string) => T | Promise<T>, prefix?: string): Promise<T> {
  const workspace = await setupTempWorkspace(prefix)
  try {
    return await fn(workspace.dir)
  } finally {
    await workspace.cleanup()
  }
}
