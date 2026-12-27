import { existsSync } from 'node:fs'
import path from 'node:path'

import { builtInSlashCommands } from '../repl/slash-completions'
import { getUserGambitDirectory } from '../session/user-data-paths'

/**
 * Git Bash (MSYS) rewrites an argument that starts with `/` into a Windows
 * path, so `gambit -p "/review"` arrives as `C:/Program Files/Git/review`.
 * When MSYSTEM is set and the prompt starts with the root of Git for Windows
 * followed by the name of a command that exists, put the slash back.
 */

export interface GitBashPromptContext {
  env?: NodeJS.ProcessEnv
  /** Path of the git executable, when known. */
  gitPath?: string | null
  cwd?: string
}

function toSlashes(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+$/, '')
}

function candidateRoots(env: NodeJS.ProcessEnv, gitPath: string | null): string[] {
  const roots = new Set<string>()
  if (gitPath) roots.add(path.resolve(path.dirname(gitPath), '..'))
  if (env.EXEPATH) roots.add(toSlashes(env.EXEPATH).replace(/\/usr\/bin$/i, ''))
  for (const base of [env.ProgramFiles, env.ProgramW6432]) {
    if (base) roots.add(path.join(base, 'Git'))
  }
  if (env.LOCALAPPDATA) roots.add(path.join(env.LOCALAPPDATA, 'Programs', 'Git'))
  return [...roots].map(toSlashes).filter(Boolean)
}

function isKnownSlashCommand(name: string, cwd: string): boolean {
  if (!name) return false
  if (builtInSlashCommands.some((command) => command.name === name)) return true
  if (!/^[\w./-]+$/.test(name) || name.includes('..')) return false
  const project = path.join(cwd, '.gambit', 'commands', `${name}.md`)
  const user = path.join(getUserGambitDirectory(), 'commands', `${name}.md`)
  return existsSync(project) || existsSync(user)
}

/** Fix a slash command rewritten by Git Bash, or return the prompt unchanged. */
export function fixGitBashPrompt(prompt: string, context: GitBashPromptContext = {}): string {
  const env = context.env ?? process.env
  if (!env.MSYSTEM) return prompt
  const cwd = context.cwd ?? process.cwd()
  const promptSlashes = toSlashes(prompt)
  const promptLower = promptSlashes.toLowerCase()
  for (const root of candidateRoots(env, context.gitPath ?? Bun.which('git'))) {
    const prefix = `${root}/`.toLowerCase()
    if (!promptLower.startsWith(prefix)) continue
    // From the original text: backslashes further on belong to the user.
    const rest = prompt.slice(root.length + 1)
    const match = rest.match(/^([^\s]+)([\s\S]*)$/)
    if (!match) continue
    const name = match[1]!
    if (!isKnownSlashCommand(name, cwd)) continue
    return `/${name}${match[2] ?? ''}`
  }
  return prompt
}
