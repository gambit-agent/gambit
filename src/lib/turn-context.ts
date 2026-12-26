import { stat } from 'node:fs/promises'
import path from 'node:path'

import type { PermissionMode } from '../permissions/permission-rules'
import { formatLocalDate, runGit } from './environment-context'

/**
 * What can change between two messages. It is saved with the user's message
 * rather than put in the system prompt: a clock there would change the start of
 * every request and defeat prompt caching.
 */

const MAX_LISTED_FILES = 15
const MAX_LISTED_COMMITS = 5
const MAX_CHECKED_FILES = 500

interface GitSnapshot {
  commit: string
  branch: string
  /** Uncommitted files, with a signature that changes when the file does. */
  files: Map<string, { state: 'new' | 'modified' | 'deleted'; signature: string }>
}

/** Names used in the system prompt. */
const MODE_NAMES: Record<PermissionMode, string> = {
  'Auto-accept': 'Auto',
  'Accept-edits': 'Accept edits',
  Normal: 'Normal',
  Plan: 'Plan',
}

/** Local time as in `Saturday 2026-12-26 08:55 (America/Chicago, UTC-06:00)`. */
export function formatLocalTime(now: Date): string {
  const weekday = now.toLocaleDateString('en-US', { weekday: 'long' })
  const pad = (value: number) => String(value).padStart(2, '0')
  const offset = -now.getTimezoneOffset()
  const zone = `UTC${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
  return `${weekday} ${formatLocalDate(now)} ${pad(now.getHours())}:${pad(now.getMinutes())} (${timeZone}, ${zone})`
}

/** Parse `git status --porcelain=v2 --branch -z`. */
export function parseGitStatus(output: string): { commit: string; branch: string; files: Array<{ path: string; state: 'new' | 'modified' | 'deleted' }> } {
  const result: ReturnType<typeof parseGitStatus> = { commit: '', branch: '', files: [] }
  const entries = output.split('\0')
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!
    if (entry.startsWith('# branch.oid ')) result.commit = entry.slice('# branch.oid '.length)
    else if (entry.startsWith('# branch.head ')) result.branch = entry.slice('# branch.head '.length)
    else if (entry.startsWith('? ')) result.files.push({ path: entry.slice(2), state: 'new' })
    else if (/^[12u] /.test(entry)) {
      // Fixed fields come before the path, which may itself contain spaces.
      const fieldCount = { 1: 8, 2: 9, u: 10 }[entry[0] as '1' | '2' | 'u']
      const fields = entry.split(' ')
      result.files.push({
        path: fields.slice(fieldCount).join(' '),
        state: fields[1]!.includes('D') ? 'deleted' : fields[1]!.includes('A') ? 'new' : 'modified',
      })
      // A rename is followed by the old path.
      if (entry[0] === '2') index += 1
    }
  }
  return result
}

async function takeSnapshot(cwd: string): Promise<GitSnapshot | null> {
  const [root, status] = await Promise.all([
    runGit(cwd, ['rev-parse', '--show-toplevel']),
    runGit(cwd, ['status', '--porcelain=v2', '--branch', '-z']),
  ])
  if (root === null || status === null) return null
  const { commit, branch, files } = parseGitStatus(status)
  const signed = await Promise.all(files.slice(0, MAX_CHECKED_FILES).map(async ({ path: file, state }) => {
    // Git reports "modified" before and after a second edit; the time tells them apart.
    const info = await stat(path.join(root, file)).catch(() => null)
    return [file, { state, signature: `${state}:${info?.mtimeMs}:${info?.size}` }] as const
  }))
  return { commit, branch, files: new Map(signed) }
}

async function describeChanges(cwd: string, before: GitSnapshot, after: GitSnapshot): Promise<string[]> {
  const lines: string[] = []
  if (before.branch !== after.branch) lines.push(`- Branch: ${before.branch} -> ${after.branch}`)
  if (before.commit !== after.commit) {
    const log = await runGit(cwd, ['log', '--oneline', `-${MAX_LISTED_COMMITS + 1}`, `${before.commit}..${after.commit}`])
    const commits = log?.split('\n').filter(Boolean) ?? []
    lines.push(`- Latest commit: ${before.commit.slice(0, 7)} -> ${after.commit.slice(0, 7)}`)
    lines.push(...commits.slice(0, MAX_LISTED_COMMITS).map((commit) => `  ${commit}`))
    if (commits.length > MAX_LISTED_COMMITS) lines.push('  ... and more')
  }
  const files = [...after.files]
    .filter(([file, { signature }]) => before.files.get(file)?.signature !== signature)
    .map(([file, { state }]) => `- ${state}: ${file}`)
  if (before.commit === after.commit) {
    for (const file of before.files.keys()) if (!after.files.has(file)) files.push(`- back to the committed version: ${file}`)
  }
  lines.push(...files.slice(0, MAX_LISTED_FILES))
  if (files.length > MAX_LISTED_FILES) lines.push(`- and ${files.length - MAX_LISTED_FILES} more files`)
  return lines
}

export class TurnContext {
  /** The repository as the last turn left it. */
  private last: { conversationId: string; snapshot: Promise<GitSnapshot | null> } | null = null

  /** Large repositories answer slowly; neither a message nor a reply should wait long for them. */
  waitMs = 500

  constructor(private readonly cwd: string) {}

  /**
   * Call when a turn ends, so the next message can say what changed since.
   * Resolves once the repository has been read: what happens after that was
   * not part of the turn.
   */
  async remember(conversationId: string): Promise<void> {
    const snapshot = takeSnapshot(this.cwd).catch(() => null)
    this.last = { conversationId, snapshot }
    await withinTime(snapshot, this.waitMs)
  }

  async describe(
    conversationId: string,
    mode: PermissionMode,
    /** One line per background task. */
    running: readonly string[] = [],
    now: Date = new Date(),
  ): Promise<string> {
    // The first message needs no comparison: the system prompt has the state.
    const last = this.last?.conversationId === conversationId ? this.last : null
    const changes = last ? await withinTime(this.compare(last.snapshot), this.waitMs) ?? [] : []
    return [
      `Time: ${formatLocalTime(now)}`,
      `Permission mode: ${MODE_NAMES[mode]}`,
      ...(running.length > 0 ? ['Working in the background:', ...running] : []),
      ...(changes.length > 0 ? ['Changed in the repository since your last turn ended:', ...changes] : []),
    ].join('\n')
  }

  private async compare(snapshot: Promise<GitSnapshot | null>): Promise<string[]> {
    const [before, after] = await Promise.all([snapshot, takeSnapshot(this.cwd)])
    return before && after ? describeChanges(this.cwd, before, after) : []
  }
}

async function withinTime<T>(work: Promise<T>, milliseconds: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), milliseconds)
  })
  return Promise.race([work.catch(() => null), timeout]).finally(() => clearTimeout(timer))
}
