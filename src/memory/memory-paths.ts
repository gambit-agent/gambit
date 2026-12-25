import { existsSync } from 'node:fs'
import path from 'node:path'

import { getUserGambitDirectory } from '../session/user-data-paths'

export const MEMORY_INDEX_FILE = 'MEMORY.md'

export function getMemoryDirectory(): string {
  return path.join(getUserGambitDirectory(), 'memory')
}

export function getMemoryIndexPath(): string {
  return path.join(getMemoryDirectory(), MEMORY_INDEX_FILE)
}

/**
 * The project a workspace belongs to: its enclosing git repository, so that
 * starting Gambit in a subdirectory finds the same memories.
 */
export function findProjectRoot(workspaceRoot: string): string {
  const start = path.resolve(workspaceRoot)
  for (let current = start; ; ) {
    if (existsSync(path.join(current, '.git'))) {
      return current
    }
    const parent = path.dirname(current)
    if (parent === current) {
      return start
    }
    current = parent
  }
}

export function isSameProject(left: string, right: string): boolean {
  const normalize = (value: string) => {
    const resolved = path.resolve(value)
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved
  }
  return normalize(left) === normalize(right)
}
