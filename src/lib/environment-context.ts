import os from 'node:os'

import { appVersion } from '../app/version'
import { getChildEnvObject } from './env'

const GIT_TIMEOUT_MS = 3_000
const MAX_STATUS_LINES = 20
const RECENT_COMMITS = 5

const PLATFORM_NAMES: Partial<Record<NodeJS.Platform, string>> = {
  win32: 'Windows',
  darwin: 'macOS',
  linux: 'Linux',
}

export async function runGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    const child = Bun.spawn(
      // The folder may not be trusted: never start a repository-configured
      // fsmonitor, and take no locks that could disturb the user's own git.
      ['git', '--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
      { cwd, stdout: 'pipe', stderr: 'ignore', env: getChildEnvObject(), timeout: GIT_TIMEOUT_MS },
    )
    const [output, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited])
    return exitCode === 0 ? output.trimEnd() : null
  } catch {
    return null
  }
}

async function describeGit(cwd: string): Promise<string[]> {
  const [status, commits] = await Promise.all([
    runGit(cwd, ['status', '--short', '--branch']),
    runGit(cwd, ['log', '--oneline', `-${RECENT_COMMITS}`]),
  ])
  if (status === null) return ['- Git: not a git repository']

  const [branch = '', ...changes] = status.split('\n')
  const hidden = changes.length - MAX_STATUS_LINES
  return [
    `- Git branch: ${branch.replace(/^## /, '')}`,
    changes.length === 0 ? '- Git status: clean' : '- Git status:',
    ...changes.slice(0, MAX_STATUS_LINES).map((line) => `  ${line}`),
    ...(hidden > 0 ? [`  ... and ${hidden} more`] : []),
    ...(commits ? ['- Recent commits:', ...commits.split('\n').map((line) => `  ${line}`)] : []),
  ]
}

export function formatLocalDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** Facts about the machine and project the model would otherwise have to guess. */
export async function describeEnvironment(cwd: string, now: Date = new Date()): Promise<string> {
  const platform = PLATFORM_NAMES[process.platform] ?? process.platform
  return [
    '## Environment',
    '',
    `- Working directory: ${cwd}`,
    `- Platform: ${platform} ${os.release()} (${process.arch})`,
    `- Shell used by the bash tool: bash${process.platform === 'win32' ? ' (Git Bash; use POSIX syntax and forward slashes)' : ''}`,
    `- Today's date: ${formatLocalDate(now)}`,
    ...(await describeGit(cwd)),
    '',
    'The git details are a snapshot and do not update while you work.',
  ].join('\n')
}

/** Said separately from the environment, because an agent can run on another model. */
export function describeModel(modelId: string): string {
  return `You are Gambit ${appVersion}, running on the model \`${modelId}\`. If asked, say so; there is no need to look it up.`
}

/**
 * Caches the description per conversation and day. It is part of the system
 * prompt, so recomputing it every turn would defeat prompt caching.
 */
export function createEnvironmentDescriber(cwd: string): (conversationId: string) => Promise<string> {
  let cached: { key: string; description: Promise<string> } | null = null
  return (conversationId) => {
    const key = `${conversationId}:${formatLocalDate(new Date())}`
    if (cached?.key !== key) cached = { key, description: describeEnvironment(cwd) }
    return cached.description
  }
}
