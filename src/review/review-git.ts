import path from 'node:path'

import { getChildEnvObject } from '../lib/env'
import { collectBoundedText } from '../lib/process-output'
import type { ReviewTarget } from './review-types'

/** A change is small enough for one reviewer below these limits. */
export const REVIEW_SMALL_MAX_FILES = 2
export const REVIEW_SMALL_MAX_CHANGED_LINES = 150

const GIT_TIMEOUT_MS = 10_000
const MAX_GIT_OUTPUT_CHARS = 1_000_000
const MAX_COUNTED_FILE_BYTES = 256 * 1024

interface GitResult {
  ok: boolean
  stdout: string
  stderr: string
  exitCode: number
}

export type ReviewTargetResolution =
  | { kind: 'ok'; target: ReviewTarget }
  | { kind: 'not-repo' }
  | { kind: 'unknown-ref'; ref: string }
  | { kind: 'nothing'; reason?: string }

export async function runGit(root: string, args: string[]): Promise<GitResult> {
  try {
    const child = Bun.spawn(
      ['git', '--no-optional-locks', '-c', 'core.quotepath=off', ...args],
      {
        cwd: root,
        stdout: 'pipe',
        stderr: 'pipe',
        env: getChildEnvObject(),
        timeout: GIT_TIMEOUT_MS,
      },
    )
    const [stdout, stderr, exitCode] = await Promise.all([
      collectBoundedText(child.stdout, MAX_GIT_OUTPUT_CHARS),
      collectBoundedText(child.stderr, 4_000),
      child.exited,
    ])
    return { ok: exitCode === 0, stdout: stdout.text, stderr: stderr.text, exitCode }
  } catch (error) {
    return { ok: false, stdout: '', stderr: error instanceof Error ? error.message : String(error), exitCode: -1 }
  }
}

function lines(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

function parseNumstat(text: string): number {
  let total = 0
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [added, removed] = line.split('\t')
    if (added && /^\d+$/.test(added)) total += Number(added)
    if (removed && /^\d+$/.test(removed)) total += Number(removed)
  }
  return total
}

async function countLinesInFile(root: string, relativePath: string): Promise<number> {
  try {
    const file = Bun.file(path.join(root, relativePath))
    if (file.size > MAX_COUNTED_FILE_BYTES) return MAX_COUNTED_FILE_BYTES / 4
    const text = await file.text()
    if (!text) return 0
    const newlineCount = text.split('\n').length - 1
    return text.endsWith('\n') ? newlineCount : newlineCount + 1
  } catch {
    return 0
  }
}

async function diffInfo(root: string, args: string[]): Promise<{ files: string[]; changedLines: number }> {
  const [filesResult, numstatResult] = await Promise.all([
    runGit(root, ['diff', '--name-only', '--relative', ...args]),
    runGit(root, ['diff', '--numstat', '--relative', ...args]),
  ])
  return {
    files: filesResult.ok ? lines(filesResult.stdout) : [],
    changedLines: numstatResult.ok ? parseNumstat(numstatResult.stdout) : 0,
  }
}

function makeTarget(input: Omit<ReviewTarget, 'large'>): ReviewTarget {
  const hasEntries = input.files.length > 0 || input.newFiles.length > 0
  return {
    ...input,
    large: hasEntries && (
      input.files.length > REVIEW_SMALL_MAX_FILES
      || input.changedLines > REVIEW_SMALL_MAX_CHANGED_LINES
    ),
  }
}

async function resolveUncommitted(root: string): Promise<ReviewTarget | null> {
  const hasHead = (await runGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).ok
  const tracked = hasHead
    ? await diffInfo(root, ['HEAD'])
    : await (async () => {
        const [cached, working] = await Promise.all([
          diffInfo(root, ['--cached']),
          diffInfo(root, []),
        ])
        return {
          files: unique([...cached.files, ...working.files]),
          changedLines: cached.changedLines + working.changedLines,
        }
      })()
  const untracked = await runGit(root, ['ls-files', '--others', '--exclude-standard'])
  const newFiles = untracked.ok ? lines(untracked.stdout) : []
  const files = unique([...tracked.files, ...newFiles])
  if (files.length === 0) return null

  let changedLines = tracked.changedLines
  for (const file of newFiles) changedLines += await countLinesInFile(root, file)

  return makeTarget({
    kind: 'uncommitted',
    label: 'uncommitted changes',
    diffCommand: hasHead ? 'git diff --relative HEAD' : 'git diff --relative --cached; git diff --relative',
    files,
    newFiles,
    changedLines,
  })
}

async function resolveDefaultRef(root: string): Promise<string | null> {
  const symbolic = await runGit(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
  if (symbolic.ok && symbolic.stdout.trim()) return symbolic.stdout.trim()
  for (const [ref, name] of [
    ['refs/remotes/origin/main', 'origin/main'],
    ['refs/remotes/origin/master', 'origin/master'],
    ['refs/heads/main', 'main'],
    ['refs/heads/master', 'master'],
  ] as const) {
    if ((await runGit(root, ['rev-parse', '--verify', '--quiet', ref])).ok) return name
  }
  return null
}

async function resolveCommitsNotInDefault(root: string): Promise<ReviewTarget | null> {
  const defaultRef = await resolveDefaultRef(root)
  if (!defaultRef) return null
  const range = `${defaultRef}...HEAD`
  const info = await diffInfo(root, [range])
  if (info.files.length === 0) return null
  const countResult = await runGit(root, ['rev-list', '--count', `${defaultRef}..HEAD`])
  const count = countResult.ok ? Number.parseInt(countResult.stdout.trim(), 10) : Number.NaN
  const label = Number.isFinite(count) && count > 0
    ? `${count} commit${count === 1 ? '' : 's'} on this branch not in ${defaultRef} (${range})`
    : `commits on this branch not in ${defaultRef} (${range})`
  return makeTarget({
    kind: 'commits',
    label,
    diffCommand: `git diff --relative ${range}`,
    files: info.files,
    newFiles: [],
    changedLines: info.changedLines,
    range,
  })
}

function parseRange(target: string): { range: string; revisions: string[] } | null {
  if (target.startsWith('-')) return null
  const parts = target.split(/(\.\.\.|\.\.)/)
  if (parts.length === 1) {
    return { range: `${target}...HEAD`, revisions: [target] }
  }
  if (parts.length !== 3) return null
  const [left = '', separator = '..', right = ''] = parts
  if (!left && !right) return null
  const from = left || 'HEAD'
  const to = right || 'HEAD'
  if (from.startsWith('-') || to.startsWith('-')) return null
  return { range: `${from}${separator}${to}`, revisions: [from, to] }
}

async function revExists(root: string, rev: string): Promise<boolean> {
  const result = await runGit(root, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`])
  return result.ok
}

async function resolveRequestedTarget(
  root: string,
  requested: string,
): Promise<{ kind: 'ok'; target: ReviewTarget } | { kind: 'unknown-ref' } | { kind: 'nothing' }> {
  const parsed = parseRange(requested)
  if (!parsed) return { kind: 'unknown-ref' }
  for (const revision of parsed.revisions) {
    if (!(await revExists(root, revision))) return { kind: 'unknown-ref' }
  }
  const info = await diffInfo(root, [parsed.range])
  if (info.files.length === 0) return { kind: 'nothing' }
  return {
    kind: 'ok',
    target: makeTarget({
      kind: 'range',
      label: `the range ${parsed.range}`,
      diffCommand: `git diff --relative ${parsed.range}`,
      files: info.files,
      newFiles: [],
      changedLines: info.changedLines,
      range: parsed.range,
    }),
  }
}

export async function resolveReviewTarget(root: string, requested: string): Promise<ReviewTargetResolution> {
  const inside = await runGit(root, ['rev-parse', '--is-inside-work-tree'])
  if (!inside.ok || inside.stdout.trim() !== 'true') return { kind: 'not-repo' }

  if (requested.trim()) {
    const resolved = await resolveRequestedTarget(root, requested.trim())
    if (resolved.kind === 'unknown-ref') return { kind: 'unknown-ref', ref: requested.trim() }
    if (resolved.kind === 'nothing') return { kind: 'nothing', reason: `Nothing to review for ${requested.trim()}: it has no file changes.` }
    return resolved
  }

  const uncommitted = await resolveUncommitted(root)
  if (uncommitted) return { kind: 'ok', target: uncommitted }

  const commits = await resolveCommitsNotInDefault(root)
  if (commits) return { kind: 'ok', target: commits }

  return { kind: 'nothing', reason: 'Nothing to review: there are no uncommitted changes and no commits on this branch that are not in the default branch.' }
}
