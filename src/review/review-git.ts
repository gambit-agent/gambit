import { statSync } from 'node:fs'
import path from 'node:path'

import { getChildEnvObject } from '../lib/env'
import { collectBoundedText } from '../lib/process-output'
import type { ReviewRules, ReviewSkipReason, ReviewTarget } from './review-types'

/** A change is small enough for one reviewer below these limits. */
export const REVIEW_SMALL_MAX_FILES = 2
export const REVIEW_SMALL_MAX_CHANGED_LINES = 150
/** A change larger than this is not reviewed in part; the user is told instead. */
export const REVIEW_MAX_CHANGED_LINES = 8_000

const GIT_TIMEOUT_MS = 10_000
const MAX_GIT_OUTPUT_CHARS = 1_000_000
const MAX_COUNTED_FILE_BYTES = 2 * 1024 * 1024
const MAX_BINARY_CHECK_BYTES = 8 * 1024
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const GIT_QUOTED_PATH = /^"(.*)"$/
const MAX_RULE_CHARS = 20_000

let gitOutputLimitOverride: number | null = null

/** Test seam for cut-off git output: makes the limit small for the next calls. */
export function setReviewGitOutputLimitForTesting(limit: number | null): void {
  gitOutputLimitOverride = limit
}

export interface GitResult {
  ok: boolean
  stdout: string
  stderr: string
  exitCode: number
  /** Output was cut off at the bound. */
  truncated: boolean
}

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
      collectBoundedText(child.stdout, gitOutputLimitOverride ?? MAX_GIT_OUTPUT_CHARS),
      collectBoundedText(child.stderr, 4_000),
      child.exited,
    ])
    // A command stopped by the timeout has no answer; it must not read as a "no".
    const stopped = child.signalCode !== null
    return {
      ok: exitCode === 0 && !stopped,
      stdout: stdout.text,
      stderr: stopped ? 'the command took too long' : stderr.text,
      exitCode: stopped ? -1 : exitCode,
      truncated: stdout.truncated,
    }
  } catch (error) {
    return {
      ok: false,
      stdout: '',
      stderr: error instanceof Error ? error.message : String(error),
      exitCode: -1,
      truncated: false,
    }
  }
}

export type ReviewTargetResolution =
  | { kind: 'ok'; target: ReviewTarget; rules: ReviewRules }
  | { kind: 'not-repo' }
  | { kind: 'unknown-ref'; ref: string }
  | { kind: 'nothing'; reason?: string }
  | { kind: 'git-error'; message: string }
  | { kind: 'too-large'; target: ReviewTarget }

/** A git failure the user has to see, never a silent empty change. */
class GitCommandError extends Error {}

function lastDetail(result: GitResult): string {
  return result.stderr.trim().split(/\r?\n/).filter(Boolean).at(-1)
    ?? (result.exitCode < 0 ? 'the command did not finish' : `git exited with code ${result.exitCode}`)
}

function failureMessage(args: string[], result: GitResult): string {
  return result.truncated
    ? `git ${args.join(' ')} failed and its output was cut off: ${lastDetail(result)}`
    : `git ${args.join(' ')} failed: ${lastDetail(result)}`
}

/** Probe git for a yes/no answer: only a spawn failure or timeout throws. */
async function gitProbe(root: string, args: string[]): Promise<GitResult> {
  const result = await runGit(root, args)
  if (result.exitCode === -1 || result.truncated) throw new GitCommandError(failureMessage(args, result))
  return result
}

function lines(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)]
}

interface NumstatEntry {
  file: string
  changedLines: number
  binary: boolean
}

function parseNumstat(text: string): NumstatEntry[] {
  const entries: NumstatEntry[] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const [added = '', removed = '', ...rest] = line.split('\t')
    const file = rest.join('\t')
    if (!file) continue
    const binary = added === '-' || removed === '-'
    const changedLines = (!binary && /^\d+$/.test(added) ? Number(added) : 0)
      + (!binary && /^\d+$/.test(removed) ? Number(removed) : 0)
    entries.push({ file, changedLines, binary })
  }
  return entries
}

async function countLinesInFile(root: string, relativePath: string): Promise<number> {
  try {
    const file = Bun.file(path.join(root, relativePath))
    if (file.size > MAX_COUNTED_FILE_BYTES) return 0
    const text = await file.text()
    if (!text) return 0
    const newlineCount = text.split('\n').length - 1
    return text.endsWith('\n') ? newlineCount : newlineCount + 1
  } catch {
    return 0
  }
}

async function readFileHead(root: string, relativePath: string): Promise<{ text: string; binary: boolean; missing: boolean }> {
  try {
    const file = Bun.file(path.join(root, relativePath))
    if (!(await file.exists())) return { text: '', binary: false, missing: true }
    const bytes = new Uint8Array(await file.slice(0, MAX_BINARY_CHECK_BYTES).arrayBuffer())
    const binary = bytes.includes(0)
    const text = binary ? '' : new TextDecoder().decode(bytes)
    return { text, binary, missing: false }
  } catch {
    return { text: '', binary: false, missing: true }
  }
}

const LOCK_FILES = new Set([
  'bun.lock', 'bun.lockb', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml',
  'cargo.lock', 'poetry.lock', 'pipfile.lock', 'gemfile.lock', 'composer.lock', 'go.sum', 'flake.lock',
  'uv.lock', 'pubspec.lock', 'packages.lock.json', 'gradle.lockfile', 'podfile.lock', 'mix.lock',
  'deno.lock', 'pdm.lock', 'conda-lock.yml', 'berksfile.lock', 'paket.lock', 'shrinkwrap.yaml',
])

// Not build/, out/ or gen/: projects keep code they write themselves there.
const GENERATED_PATH = /(?:^|\/)(?:dist|coverage|__generated__|__snapshots__)\//i
const GENERATED_NAME = /\.(?:min\.(?:js|css)|map|pb\.(?:go|ts)|generated\.[a-z]+)$/i
/** A comment line at the top that generators write. Code that merely mentions one does not count. */
const GENERATED_MARKER = /^\s*(?:\/\/|\/?\*+|#|--|;|<!--)\s*(?:@generated\b|.*\bgenerated\b.*\bdo not (?:edit|modify)\b|.*\bdo not (?:edit|modify)\b.*\bgenerated\b)/i
const GENERATED_MARKER_LINES = 5

function hasGeneratedMarker(head: string): boolean {
  return head.split('\n', GENERATED_MARKER_LINES).some((line) => GENERATED_MARKER.test(line))
}

function lockReason(filePath: string): boolean {
  const name = path.posix.basename(filePath.replace(/\\/g, '/')).toLowerCase()
  return LOCK_FILES.has(name) || name.endsWith('.lock') || /-lock\.(?:json|ya?ml)$/.test(name)
}

/** Why a file is left out of a review because nobody reads it, or null. */
export function skipReasonForFile(
  filePath: string,
  options: { binary?: boolean; headText?: string } = {},
): ReviewSkipReason | null {
  const normalized = filePath.replace(/\\/g, '/')
  if (options.binary) return 'binary'
  if (lockReason(normalized)) return 'lock'
  if (GENERATED_PATH.test(normalized) || GENERATED_NAME.test(normalized)) return 'generated'
  if (options.headText && hasGeneratedMarker(options.headText)) return 'generated'
  return null
}

interface ChangeInfo {
  allFiles: string[]
  newFiles: string[]
  perFile: Map<string, number>
  binary: string[]
}

function mergeDiffInto(
  root: string,
  args: string[],
  extraArgs: string[],
  target: { tracked: Set<string>; perFile: Map<string, number>; binary: Set<string> },
): Promise<string | null> {
  return Promise.all([
    runGit(root, ['diff', '--name-only', '--relative', ...args, ...extraArgs]),
    runGit(root, ['diff', '--numstat', '--relative', ...args, ...extraArgs]),
  ]).then(([filesResult, numstatResult]) => {
    if (!filesResult.ok || filesResult.truncated) {
      return failureMessage(['diff', '--name-only', ...args], filesResult)
    }
    if (!numstatResult.ok || numstatResult.truncated) {
      return failureMessage(['diff', '--numstat', ...args], numstatResult)
    }
    for (const file of lines(filesResult.stdout)) target.tracked.add(file)
    for (const entry of parseNumstat(numstatResult.stdout)) {
      target.perFile.set(entry.file, (target.perFile.get(entry.file) ?? 0) + entry.changedLines)
      if (entry.binary) target.binary.add(entry.file)
    }
    return null
  })
}

/**
 * Read the changed files for a diff against `rangeArgs` (or staged + working
 * when there is no HEAD), plus untracked files. Errors are thrown as
 * GitCommandError.
 */
async function readChange(
  root: string,
  rangeArgs: string[] | null,
  extraArgs: string[],
  includeUntracked = true,
): Promise<ChangeInfo> {
  const collector = { tracked: new Set<string>(), perFile: new Map<string, number>(), binary: new Set<string>() }
  if (rangeArgs === null) {
    const cached = await mergeDiffInto(root, ['--cached'], extraArgs, collector)
    if (cached) throw new GitCommandError(cached)
    const working = await mergeDiffInto(root, [], extraArgs, collector)
    if (working) throw new GitCommandError(working)
  } else {
    const failure = await mergeDiffInto(root, rangeArgs, extraArgs, collector)
    if (failure) throw new GitCommandError(failure)
  }
  if (!includeUntracked) {
    return {
      allFiles: [...collector.tracked],
      newFiles: [],
      perFile: collector.perFile,
      binary: [...collector.binary],
    }
  }
  const untrackedResult = await runGit(root, ['ls-files', '--others', '--exclude-standard', ...extraArgs])
  if (!untrackedResult.ok || untrackedResult.truncated) {
    throw new GitCommandError(
      untrackedResult.truncated
        ? `git ls-files failed and its output was cut off: ${lastDetail(untrackedResult)}`
        : `git ls-files failed: ${lastDetail(untrackedResult)}`,
    )
  }
  const newFiles = lines(untrackedResult.stdout).map((line) => line.replace(GIT_QUOTED_PATH, '$1'))
  for (const file of newFiles) {
    collector.perFile.set(file, await countLinesInFile(root, file))
  }
  return {
    allFiles: unique([...collector.tracked, ...newFiles]),
    newFiles,
    perFile: collector.perFile,
    binary: [...collector.binary],
  }
}

interface SplitChange {
  files: string[]
  newFiles: string[]
  skippedFiles: Array<{ file: string; reason: ReviewSkipReason }>
  changedLines: number
}

async function splitSkipped(root: string, change: ChangeInfo): Promise<SplitChange> {
  const binarySet = new Set(change.binary)
  const reviewed: string[] = []
  const skippedFiles: Array<{ file: string; reason: ReviewSkipReason }> = []
  for (const file of change.allFiles) {
    let reason = skipReasonForFile(file, { binary: binarySet.has(file) })
    if (!reason) {
      const head = await readFileHead(root, file)
      if (head.binary) reason = 'binary'
      else if (!head.missing && hasGeneratedMarker(head.text)) reason = 'generated'
    }
    if (reason) {
      skippedFiles.push({ file, reason })
      continue
    }
    reviewed.push(file)
  }
  const reviewedSet = new Set(reviewed)
  let changedLines = 0
  for (const file of reviewed) changedLines += change.perFile.get(file) ?? 0
  return {
    files: reviewed,
    newFiles: change.newFiles.filter((file) => reviewedSet.has(file)),
    skippedFiles,
    changedLines,
  }
}

interface TargetDraft {
  kind: ReviewTarget['kind']
  label: string
  diffCommand: string
  range?: string
  base?: string
  path?: string
  understoodAs?: 'path' | 'ref'
}

type TargetOutcome =
  | { kind: 'ok'; target: ReviewTarget }
  | { kind: 'nothing'; reason?: string }
  | { kind: 'too-large'; target: ReviewTarget }

async function buildTarget(root: string, change: ChangeInfo, draft: TargetDraft): Promise<TargetOutcome> {
  const split = await splitSkipped(root, change)
  const optional = {
    ...(draft.range ? { range: draft.range } : {}),
    ...(draft.base ? { base: draft.base } : {}),
    ...(draft.path ? { path: draft.path } : {}),
    ...(draft.understoodAs ? { understoodAs: draft.understoodAs } : {}),
    ...(split.skippedFiles.length > 0 ? { skippedFiles: split.skippedFiles } : {}),
  }
  if (split.files.length === 0 && split.skippedFiles.length === 0) return { kind: 'nothing' }
  const target: ReviewTarget = {
    kind: draft.kind,
    label: draft.label,
    diffCommand: draft.diffCommand,
    files: split.files,
    newFiles: split.newFiles,
    changedLines: split.changedLines,
    large: split.files.length > REVIEW_SMALL_MAX_FILES || split.changedLines > REVIEW_SMALL_MAX_CHANGED_LINES,
    ...optional,
  }
  if (split.changedLines > REVIEW_MAX_CHANGED_LINES) {
    const reviewed = new Set(split.files)
    const largestFiles = [...change.perFile.entries()]
      .filter(([file, count]) => reviewed.has(file) && count > 0)
      .sort((left, right) => right[1] - left[1])
      .slice(0, 10)
      .map(([file, changedLines]) => ({ file, changedLines }))
    return { kind: 'too-large', target: { ...target, largestFiles } }
  }
  return { kind: 'ok', target }
}

async function detectDefaultBranch(root: string): Promise<string | null> {
  const symbolic = await gitProbe(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
  if (symbolic.ok && symbolic.stdout.trim()) return symbolic.stdout.trim()
  for (const [ref, name] of [
    ['refs/remotes/origin/main', 'origin/main'],
    ['refs/remotes/origin/master', 'origin/master'],
    ['refs/heads/main', 'main'],
    ['refs/heads/master', 'master'],
  ] as const) {
    if ((await gitProbe(root, ['rev-parse', '--verify', '--quiet', ref])).ok) return name
  }
  return null
}

async function currentBranch(root: string): Promise<string | null> {
  const symbolic = await gitProbe(root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  return symbolic.ok && symbolic.stdout.trim() ? symbolic.stdout.trim() : null
}

function stripRemote(defaultRef: string): string {
  return defaultRef.replace(/^[^/]+\//, '')
}

interface BaseContext {
  hasHead: boolean
  base: string | null
  commitsLabel: string | null
  commitCount: number
  branch: string | null
  defaultRef: string | null
  onDefault: boolean
}

async function defaultBase(root: string): Promise<BaseContext> {
  const branch = await currentBranch(root)
  const defaultRef = await detectDefaultBranch(root)
  const onDefault = branch !== null && (defaultRef === null
    ? branch === 'main' || branch === 'master'
    : branch === stripRemote(defaultRef))
  const head = await gitProbe(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])
  const common = { branch, defaultRef, onDefault }
  if (!head.ok) return { hasHead: false, base: null, commitsLabel: null, commitCount: 0, ...common }

  let base: string | null = null
  let commitsLabel: string | null = null
  let commitCount = 0
  if (onDefault) {
    const upstream = await gitProbe(root, ['rev-parse', '--verify', '--quiet', '@{upstream}'])
    if (upstream.ok && upstream.stdout.trim()) base = upstream.stdout.trim()
    else {
      const remote = await gitProbe(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`])
      if (remote.ok && remote.stdout.trim()) base = remote.stdout.trim()
    }
    if (!base) return { hasHead: true, base: 'HEAD', commitsLabel: null, commitCount: 0, ...common }
    const count = await gitProbe(root, ['rev-list', '--count', `${base}..HEAD`])
    commitCount = count.ok ? Number.parseInt(count.stdout.trim(), 10) || 0 : 0
    if (commitCount > 0) commitsLabel = `${commitCount} commit${commitCount === 1 ? '' : 's'} not pushed yet on ${branch}`
    else base = 'HEAD'
  } else if (defaultRef) {
    const mergeBase = await gitProbe(root, ['merge-base', defaultRef, 'HEAD'])
    base = mergeBase.ok && mergeBase.stdout.trim() ? mergeBase.stdout.trim() : defaultRef
    const count = await gitProbe(root, ['rev-list', '--count', `${defaultRef}..HEAD`])
    commitCount = count.ok ? Number.parseInt(count.stdout.trim(), 10) || 0 : 0
    if (commitCount > 0) {
      commitsLabel = `${commitCount} commit${commitCount === 1 ? '' : 's'} on ${branch ?? 'HEAD'} not in ${defaultRef}`
    }
  } else {
    base = 'HEAD'
  }
  return { hasHead: true, base, commitsLabel, commitCount, ...common }
}

function diffCommandFor(base: string | null, pathArg?: string): string {
  const suffix = pathArg ? ` -- ${/^[\w./@-]+$/.test(pathArg) ? pathArg : `'${pathArg.replaceAll("'", `'\\''`)}'`}` : ''
  if (base === null) return `git diff --relative --cached${suffix}; git diff --relative${suffix}`
  if (base === 'HEAD') return `git diff --relative HEAD${suffix}`
  return `git diff --relative ${base}${suffix}`
}

async function resolveScope(
  root: string,
  options: { path?: string; describedAs?: string } = {},
): Promise<TargetOutcome> {
  const ctx = await defaultBase(root)
  const extraArgs = options.path ? ['--', options.path] : []
  const rangeArgs = ctx.base === null ? null : [ctx.base]
  const change = await readChange(root, rangeArgs, extraArgs)

  // Is anything uncommitted? A branch's commits alone need no "and uncommitted changes".
  const uncommittedTracked = await readChange(root, ctx.hasHead ? ['HEAD'] : null, extraArgs)
  const uncommittedFiles = uncommittedTracked.allFiles.length
  const hasUncommitted = uncommittedFiles > 0
  const hasCommits = ctx.commitsLabel !== null

  if (change.allFiles.length === 0) return { kind: 'nothing' }
  if (hasCommits && hasUncommitted) {
    const label = `${ctx.commitsLabel} and uncommitted changes${options.path ? ` in ${options.path}` : ''}`
    return buildTarget(root, change, {
      kind: options.path ? 'path' : 'branch',
      label,
      diffCommand: diffCommandFor(ctx.base, options.path),
      ...(ctx.base ? { range: ctx.base, base: ctx.base } : {}),
      ...(options.path ? { path: options.path } : {}),
      ...(options.describedAs ? { understoodAs: options.describedAs as 'path' } : {}),
    })
  }
  if (hasCommits) {
    const label = `${ctx.commitsLabel}${options.path ? ` in ${options.path}` : ''}`
    return buildTarget(root, change, {
      kind: options.path ? 'path' : 'branch',
      label,
      diffCommand: diffCommandFor(ctx.base, options.path),
      ...(ctx.base ? { range: ctx.base, base: ctx.base } : {}),
      ...(options.path ? { path: options.path } : {}),
      ...(options.describedAs ? { understoodAs: options.describedAs as 'path' } : {}),
    })
  }
  const label = `uncommitted changes${options.path ? ` in ${options.path}` : ''}`
  return buildTarget(root, change, {
    kind: options.path ? 'path' : 'uncommitted',
    label,
    diffCommand: diffCommandFor(ctx.hasHead ? 'HEAD' : null, options.path),
    ...(options.path ? { path: options.path } : {}),
    ...(options.describedAs ? { understoodAs: options.describedAs as 'path' } : {}),
  })
}

function parseRange(target: string): { range: string; revisions: string[] } | null {
  if (target.startsWith('-')) return null
  const parts = target.split(/(\.\.\.|\.\.)/)
  if (parts.length === 1) return null
  if (parts.length !== 3) return null
  const [left = '', separator = '..', right = ''] = parts
  if (!left && !right) return null
  const from = left || 'HEAD'
  const to = right || 'HEAD'
  if (from.startsWith('-') || to.startsWith('-')) return null
  return { range: `${from}${separator}${to}`, revisions: [from, to] }
}

async function revExists(root: string, rev: string): Promise<boolean> {
  return (await gitProbe(root, ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`])).ok
}

async function branchRefExists(root: string, ref: string): Promise<boolean> {
  for (const full of [`refs/heads/${ref}`, `refs/remotes/${ref}`]) {
    if ((await gitProbe(root, ['rev-parse', '--verify', '--quiet', full])).ok) return true
  }
  return false
}

async function resolveRangeTarget(root: string, range: string, revisions: string[]): Promise<TargetOutcome | 'unknown'> {
  for (const revision of revisions) {
    if (!(await revExists(root, revision))) return 'unknown'
  }
  const change = await readChange(root, [range], [], false)
  if (change.allFiles.length === 0) return { kind: 'nothing', reason: `Nothing to review for ${range}: it has no file changes.` }
  return buildTarget(root, change, {
    kind: 'range',
    label: `the range ${range}`,
    diffCommand: `git diff --relative ${range}`,
    range,
  })
}

async function resolveCommitTarget(root: string, ref: string): Promise<TargetOutcome> {
  const parent = await gitProbe(root, ['rev-parse', '--verify', '--quiet', `${ref}^`])
  const parentSha = parent.ok && parent.stdout.trim() ? parent.stdout.trim() : null
  const range = parentSha ? `${parentSha}..${ref}` : `${EMPTY_TREE}..${ref}`
  const change = await readChange(root, parentSha ? [parentSha, ref] : [EMPTY_TREE, ref], [], false)
  if (change.allFiles.length === 0) return { kind: 'nothing', reason: `Nothing to review for ${ref}: the commit has no file changes.` }
  const described = await gitProbe(root, ['log', '-1', '--format=%h %s', ref])
  const subject = described.ok && described.stdout.trim() ? described.stdout.trim() : ref
  return buildTarget(root, change, {
    kind: 'commit',
    label: `commit ${subject}`,
    diffCommand: `git diff --relative ${parentSha ?? EMPTY_TREE} ${ref}`,
    range,
  })
}

async function resolveRequestedTarget(
  root: string,
  requested: string,
): Promise<TargetOutcome | 'unknown'> {
  const range = parseRange(requested)
  if (range) return resolveRangeTarget(root, range.range, range.revisions)

  const candidatePath = path.join(root, requested)
  const pathExists = (() => {
    try {
      const stat = statSync(candidatePath)
      return stat.isFile() || stat.isDirectory()
    } catch {
      return false
    }
  })()
  const isBranch = await branchRefExists(root, requested)
  const isCommit = await revExists(root, requested)

  if (pathExists) {
    const ambiguous = isBranch || isCommit
    const outcome = await resolveScope(root, {
      path: requested,
      ...(ambiguous ? { describedAs: 'path' } : {}),
    })
    if (outcome.kind === 'nothing') {
      return {
        kind: 'nothing',
        reason: `Nothing to review for ${requested}${ambiguous ? ' (read as a path, though it is also a git ref)' : ''}: it has no file changes.`,
      }
    }
    return outcome
  }
  if (isBranch) return resolveRangeTarget(root, `${requested}...HEAD`, [requested, 'HEAD'])
  if (isCommit) return resolveCommitTarget(root, requested)
  return 'unknown'
}

async function readGitFile(root: string, ref: string, relativePath: string): Promise<string | undefined> {
  const result = await runGit(root, ['show', `${ref}:${relativePath}`])
  if (result.exitCode === -1) throw new GitCommandError(failureMessage(['show', `${ref}:${relativePath}`], result))
  if (!result.ok) return undefined
  return result.stdout.length > MAX_RULE_CHARS ? result.stdout.slice(0, MAX_RULE_CHARS) : result.stdout
}

/** AGENTS.md and REVIEW.md as they are on the default branch, not in the change. */
export async function loadReviewRules(root: string, target: ReviewTarget): Promise<ReviewRules> {
  const branch = await currentBranch(root)
  const defaultRef = await detectDefaultBranch(root)
  const onDefault = branch !== null && defaultRef !== null && branch === stripRemote(defaultRef)
  let source = 'HEAD'
  if (defaultRef !== null && !onDefault) {
    source = defaultRef
  } else if (onDefault && branch !== null) {
    // On the default branch, use the pushed tip so unpushed rule changes are reviewed too.
    const upstream = await gitProbe(root, ['rev-parse', '--verify', '--quiet', '@{upstream}'])
    if (upstream.ok && upstream.stdout.trim()) source = upstream.stdout.trim()
    else {
      const remote = await gitProbe(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`])
      if (remote.ok && remote.stdout.trim()) source = remote.stdout.trim()
    }
  }
  const prefixResult = await runGit(root, ['rev-parse', '--show-prefix'])
  const prefix = prefixResult.ok ? prefixResult.stdout.trim() : ''
  const agentsPath = `${prefix}AGENTS.md`
  const reviewPath = `${prefix}REVIEW.md`
  const [agentsMd, reviewMd] = await Promise.all([
    readGitFile(root, source, agentsPath),
    readGitFile(root, source, reviewPath),
  ])
  const changed = new Set([...target.files, ...target.newFiles, ...(target.skippedFiles ?? []).map((item) => item.file)])
  const reviewMdChanged = changed.has(reviewPath) || changed.has('REVIEW.md')
  return {
    ...(agentsMd?.trim() ? { agentsMd: agentsMd.trim() } : {}),
    ...(reviewMd?.trim() ? { reviewMd: reviewMd.trim() } : {}),
    source,
    reviewMdChanged,
  }
}

export async function resolveReviewTarget(root: string, requested: string): Promise<ReviewTargetResolution> {
  try {
    const inside = await gitProbe(root, ['rev-parse', '--is-inside-work-tree'])
    if (!inside.ok || inside.stdout.trim() !== 'true') return { kind: 'not-repo' }

    const trimmed = requested.trim()
    let outcome: TargetOutcome | 'unknown'
    if (!trimmed) outcome = await resolveScope(root)
    else if (trimmed === 'uncommitted') {
      const change = await readChange(root, (await gitProbe(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).ok ? ['HEAD'] : null, [])
      if (change.allFiles.length === 0) {
        return { kind: 'nothing', reason: 'Nothing to review: there are no uncommitted changes.' }
      }
      outcome = await buildTarget(root, change, {
        kind: 'uncommitted',
        label: 'uncommitted changes',
        diffCommand: diffCommandFor((await gitProbe(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])).ok ? 'HEAD' : null),
      })
    } else {
      outcome = await resolveRequestedTarget(root, trimmed)
    }

    if (outcome === 'unknown') return { kind: 'unknown-ref', ref: trimmed || requested }
    if (outcome.kind === 'nothing') return outcome
    if (outcome.kind === 'too-large') return outcome
    const rules = await loadReviewRules(root, outcome.target)
    return { kind: 'ok', target: outcome.target, rules }
  } catch (error) {
    if (error instanceof GitCommandError) return { kind: 'git-error', message: error.message }
    throw error
  }
}

export interface TreeSnapshot {
  head: string | null
  /** Path → content hash (or '<missing>'). */
  files: Map<string, string>
}

async function hashFile(root: string, relativePath: string): Promise<string> {
  try {
    const file = Bun.file(path.join(root, relativePath))
    if (!(await file.exists())) return '<missing>'
    const hasher = new Bun.CryptoHasher('sha256')
    hasher.update(new Uint8Array(await file.arrayBuffer()))
    return hasher.digest('hex')
  } catch {
    return '<unreadable>'
  }
}

function parseStatusPaths(status: string): string[] {
  const entries = status.split('\0').filter(Boolean)
  const paths: string[] = []
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!
    const code = entry.slice(0, 2)
    const file = entry.slice(3)
    if (file) paths.push(file)
    // Renames and copies carry the source path as the next token.
    if (code.includes('R') || code.includes('C')) index += 1
  }
  return paths
}

async function snapshotWorkingTreeInternal(root: string): Promise<TreeSnapshot | null> {
  // Git names these files from the top of the repository, which can be above the workspace.
  const top = await runGit(root, ['rev-parse', '--show-toplevel'])
  if (!top.ok) return null
  const status = await runGit(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])
  if (!status.ok || status.truncated) return null
  const head = await runGit(root, ['rev-parse', 'HEAD'])
  const files = new Map<string, string>()
  for (const file of unique(parseStatusPaths(status.stdout))) {
    files.set(file, await hashFile(top.stdout.trim(), file))
  }
  return { head: head.ok ? head.stdout.trim() : null, files }
}

/** Working-tree state before a review, to notice files that changed meanwhile. */
export async function snapshotWorkingTree(root: string): Promise<TreeSnapshot | null> {
  try {
    return await snapshotWorkingTreeInternal(root)
  } catch {
    return null
  }
}

/** Files whose state differs between two snapshots, content compared. */
export async function compareWorkingTree(root: string, before: TreeSnapshot | null): Promise<string[]> {
  if (!before) return []
  let after: TreeSnapshot | null
  try {
    after = await snapshotWorkingTreeInternal(root)
  } catch {
    return []
  }
  if (!after) return []
  const changed = new Set<string>()
  const paths = new Set([...before.files.keys(), ...after.files.keys()])
  for (const file of paths) {
    if (before.files.get(file) !== after.files.get(file)) changed.add(file)
  }
  if (before.head !== after.head && before.head && after.head) {
    const diff = await runGit(root, ['diff', '--name-only', before.head, after.head])
    if (diff.ok) for (const file of lines(diff.stdout)) changed.add(file)
  }
  return [...changed].sort()
}
