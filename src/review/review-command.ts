import type { PreparedTurnInput } from '../app/turn-input'
import { workspaceRoot } from '../config'
import type { ConversationMessage } from '../conversation/conversation-types'
import type { AppRuntime } from '../app/bootstrap'
import { resolveReviewTarget } from './review-git'
import { findingKey } from './review-parse'
import { buildReviewHiddenContext } from './review-report'
import type { ReviewPlan, ReviewResult, ReviewTarget } from './review-types'

export type ReviewCommand =
  | { action: 'help' }
  | { action: 'review'; fix: boolean; deep: boolean; showAll: boolean; target: string }

export function parseReviewCommand(argument: string): ReviewCommand {
  const trimmed = argument.trim()
  if (!trimmed) return { action: 'review', fix: false, deep: false, showAll: false, target: '' }
  let fix = false
  let deep = false
  let showAll = false
  let rest = trimmed
  for (;;) {
    const match = rest.match(/^(fix|deep|all)(?=\s|$)/i)
    if (!match) break
    const option = match[1]!.toLowerCase()
    if (option === 'fix') fix = true
    else if (option === 'deep') deep = true
    else showAll = true
    rest = rest.slice(match[0].length).replace(/^\s+/, '')
  }
  if (/^(?:help|\?|-h|--help)$/i.test(rest)) return { action: 'help' }
  return { action: 'review', fix, deep, showAll, target: rest }
}

export function formatReviewHelp(): string {
  return [
    'Usage: /review [fix] [deep] [all] [target]',
    '',
    'Reviews a change with independent reviewer agents, has other agents try to refute each finding, then reports what held up. Findings carry file, line, what goes wrong, for whom and when, and proof.',
    '',
    'Targets:',
    '- /review - Everything not in the default branch yet: the commits of this branch and the uncommitted changes, new files included. On the default branch itself: the commits not pushed yet and the uncommitted changes.',
    '- /review uncommitted - Only what is not committed.',
    '- /review <ref> - Commits of this branch not in that branch, for example /review main.',
    '- /review <commit> - That single commit, for example /review HEAD~1.',
    '- /review <range> - That range, for example /review abc123..HEAD.',
    '- /review <path> - The changes limited to a path, for example /review src/teams. When a word is both a ref and a path, the report says how it was understood.',
    '',
    'Options:',
    '- fix - Also have the conversation fix the confirmed important findings, then have another agent check each one.',
    '- all - Show minor and existing findings too; normally only important and security problems are listed.',
    '- deep - Use more reviewers that look further; the normal review is cheaper and says what it did not look at.',
    '- help - Show this help.',
    '',
    'Findings are important (the change adds the problem or makes it worse), minor (real, but harms little or breaks a project rule) or existing (there before the change). Reviewers read AGENTS.md and REVIEW.md from the default branch. Lock files, generated code and binary files are left out and named. A change over about 8,000 changed lines is not reviewed in part: the largest files are listed and a smaller target suggested.',
    '',
    'Without fix, /review only reports and changes nothing. Refuted findings are dropped and counted; undecided ones are marked. If a reviewer fails, a finding cannot be read or the review is interrupted, the findings that were found are kept and the review is reported as incomplete. When you write while a review runs, it goes on in the background and its result arrives as a report.',
  ].join('\n')
}

/** What the user asked for earlier in this conversation, without what the author said about it. */
export function collectReviewUserRequest(messages: readonly ConversationMessage[]): string | undefined {
  const parts: string[] = []
  for (const message of messages) {
    if (message.role !== 'user' || message.hidden) continue
    const content = message.content.trim()
    if (!content || /^\/review(?:\s|$)/i.test(content)) continue
    parts.push(content)
  }
  if (parts.length === 0) return undefined
  const joined = parts.join('\n\n---\n\n')
  const maxChars = 6_000
  return joined.length > maxChars ? `…(earlier messages omitted)…\n\n${joined.slice(-maxChars)}` : joined
}

/** Fingerprints of findings already shown in this conversation. */
export function collectSeenFindings(messages: readonly ConversationMessage[]): string[] {
  const seen = new Set<string>()
  for (const message of messages) {
    if (message.role !== 'tool' || message.metadata?.toolName !== 'review') continue
    const result = message.metadata.toolResult as ReviewResult | undefined
    if (!result || result.kind !== 'review' || !Array.isArray(result.findings)) continue
    for (const finding of result.findings) seen.add(findingKey(finding))
  }
  return [...seen]
}

export function describeTargetFiles(target: ReviewTarget): string[] {
  const maxFiles = 200
  const files = target.files.slice(0, maxFiles).map((file) => `- ${file}`)
  if (target.files.length > maxFiles) {
    files.push(`- ... and ${target.files.length - maxFiles} more (run the diff command or git diff --name-only)`)
  }
  if (target.newFiles.length > 0) {
    files.push('', 'New untracked files (not shown by git diff; read them directly):', ...target.newFiles.map((file) => `- ${file}`))
  }
  return files
}

function describeTooLarge(target: ReviewTarget): string {
  const changedLines = target.changedLines.toLocaleString('en-US')
  const files = `${target.files.length} file${target.files.length === 1 ? '' : 's'}`
  const lines = [
    `This change is too large to review at once: ${changedLines} changed lines across ${files} (the limit is about 8,000).`,
  ]
  const largest = target.largestFiles ?? []
  if (largest.length > 0) {
    lines.push('', 'Largest changed files:', ...largest.map((file) => `- ${file.file}: ${file.changedLines.toLocaleString('en-US')} changed lines`))
  }
  const suggestion = target.path ? `${target.path}/<folder>` : '<folder or file>'
  lines.push('', `Review a smaller target instead, for example /review ${suggestion} or /review <commit>..HEAD.`)
  return lines.join('\n')
}

export async function prepareReviewInput(
  runtime: AppRuntime,
  argument: string,
  raw: string,
): Promise<PreparedTurnInput> {
  const command = parseReviewCommand(argument)
  if (command.action === 'help') {
    return { kind: 'local', output: formatReviewHelp() }
  }

  if (command.fix && runtime.permissionEngine?.getSnapshot?.().mode === 'Plan') {
    return {
      kind: 'local',
      output: 'Plan mode is read-only, so /review fix cannot change files. Use /review to see the findings, or switch permission mode first.',
      isError: true,
    }
  }

  const resolved = await resolveReviewTarget(workspaceRoot, command.target)
  if (resolved.kind === 'not-repo') {
    return {
      kind: 'local',
      output: `/review needs a git repository. ${workspaceRoot} is not inside one.`,
      isError: true,
    }
  }
  if (resolved.kind === 'git-error') {
    return {
      kind: 'local',
      output: `Could not read the change to review: ${resolved.message}`,
      isError: true,
    }
  }
  if (resolved.kind === 'unknown-ref') {
    return {
      kind: 'local',
      output: `Unknown git ref, range or path: ${resolved.ref}. /review help explains the targets.`,
      isError: true,
    }
  }
  if (resolved.kind === 'nothing') {
    return { kind: 'local', output: resolved.reason ?? 'Nothing to review.' }
  }
  if (resolved.kind === 'too-large') {
    return { kind: 'local', output: describeTooLarge(resolved.target) }
  }

  const messages = runtime.conversationStore?.getSnapshot?.().messages ?? []
  const plan: ReviewPlan = {
    target: resolved.target,
    fix: command.fix,
    showAll: command.showAll,
    deep: command.deep,
    userRequest: collectReviewUserRequest(messages),
    rules: resolved.rules,
    seenFindings: collectSeenFindings(messages),
  }
  return {
    kind: 'run',
    prompt: raw,
    hiddenContext: buildReviewHiddenContext(plan),
    review: plan,
    sessionRun: { kind: 'review', title: plan.target.label },
  }
}
