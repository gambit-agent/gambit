import { AsyncLocalStorage } from 'node:async_hooks'

import { workspaceRoot } from '../config'

/**
 * The workspace a tool call operates on. Normally the process-wide root, but an
 * agent running in its own git worktree must read and write there instead.
 * Scoping it to the call keeps every path helper correct without passing the
 * root through each of them.
 */
const activeRoot = new AsyncLocalStorage<string>()

export function getActiveWorkspaceRoot(): string {
  return activeRoot.getStore() ?? workspaceRoot
}

export function runInWorkspace<T>(root: string, task: () => T): T {
  return activeRoot.run(root, task)
}
