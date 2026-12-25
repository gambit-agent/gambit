import { existsSync } from 'node:fs'
import path from 'node:path'

/** Avoid the System32 WSL launcher for native Windows workspaces. */
export function bashExecutable(): string {
  if (process.platform !== 'win32') return 'bash'
  const git = Bun.which('git')
  if (!git) return 'bash'
  const bundled = path.resolve(path.dirname(git), '../usr/bin/bash.exe')
  return existsSync(bundled) ? bundled : 'bash'
}
