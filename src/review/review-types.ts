export type ReviewKind = 'important' | 'minor' | 'existing'
export type ReviewVerdict = 'confirmed' | 'undecided'
export type ReviewSkipReason = 'lock' | 'generated' | 'binary'

export interface ReviewTarget {
  kind: 'uncommitted' | 'branch' | 'range' | 'commit' | 'path'
  /** Human wording for the change, such as "uncommitted changes". */
  label: string
  /** Command a reviewer can run to see the diff. */
  diffCommand: string
  /** Reviewed files in the workspace. */
  files: string[]
  /** New untracked files, which git diff does not show until they are added. */
  newFiles: string[]
  changedLines: number
  large: boolean
  /** Git range (or base commit) the diff is against. */
  range?: string
  /** Commit-ish the diff is against, for the reviewer's diff command. */
  base?: string
  /** Path filter the change was limited to. */
  path?: string
  /** Files left out of the review because nobody reads them. */
  skippedFiles?: Array<{ file: string; reason: ReviewSkipReason }>
  /** Largest changed files, for a change that is too large to review at once. */
  largestFiles?: Array<{ file: string; changedLines: number }>
  /** Set when a word was both a git ref and a path. */
  understoodAs?: 'path' | 'ref'
}

export interface ReviewRules {
  agentsMd?: string
  reviewMd?: string
  /** Where the rules were read from, such as "main" or "HEAD". */
  source: string
  /** REVIEW.md is itself changed by the target. */
  reviewMdChanged: boolean
}

export interface ReviewPlan {
  target: ReviewTarget
  fix: boolean
  /** Show minor and existing findings too (`/review all`). */
  showAll: boolean
  /** Look further with more reviewers (`/review deep`). */
  deep: boolean
  /** What the user wrote earlier in this conversation, if anything. */
  userRequest?: string
  rules?: ReviewRules
  /** Fingerprints of findings already shown in this conversation. */
  seenFindings?: string[]
}

export interface ReviewFinding {
  file: string
  line?: number
  kind: ReviewKind
  security: boolean
  /** What goes wrong, in plain words. */
  problem: string
  /** For which input or condition it goes wrong. */
  input: string
  /** Command run and its output, or the exact path through the code. */
  proof: string
  verdict: ReviewVerdict
  /** Why the check could not decide, when the verdict is undecided. */
  reason?: string
  /** Reviewers that found it. */
  reviewers: string[]
}

/** A finding draft before the check, still carrying its internal id. */
export interface ReviewDraftFinding {
  id: string
  file: string
  line?: number
  kind: ReviewKind
  security: boolean
  problem: string
  input: string
  proof: string
  reviewers: string[]
}

export interface ReviewResult {
  kind: 'review'
  target: ReviewTarget
  fix: boolean
  deep: boolean
  showAll: boolean
  /** True only when every reviewer and every check ran to the end. */
  complete: boolean
  incompleteReason?: string
  /** Shown findings: important and security ones, or all with `showAll`. At most 20. */
  findings: ReviewFinding[]
  refutedCount: number
  /** Findings the reviewers returned that could not be read. */
  unreadableCount: number
  /** Findings that are still there but were reported in full earlier in this conversation. */
  alreadySeen: Array<Pick<ReviewFinding, 'file' | 'line' | 'problem'>>
  /** Findings left out because the report shows at most 20. */
  omittedCount: number
  /** Counts of kept findings by kind, before showing only important ones. */
  counts: { important: number; minor: number; existing: number }
  /** Counts of real minor and existing findings not listed in the report. */
  hidden: { minor: number; existing: number }
  /** Those findings in short, for when the user asks. */
  notShown: Array<Pick<ReviewFinding, 'kind' | 'file' | 'line' | 'problem'>>
  reviewers: {
    total: number
    completed: number
    failed: number
    failedLabels: string[]
  }
  check: {
    ran: boolean
    failed: boolean
    groups: number
    confirmed: number
    undecided: number
    refuted: number
  }
  /** Files that changed in the working tree while the review ran. */
  changedDuringReview: string[]
  skippedFiles: Array<{ file: string; reason: ReviewSkipReason }>
  /** REVIEW.md is part of the change; the rules came from the default branch. */
  reviewMdChanged: boolean
  /** What this review did not look at. */
  notLookedAt: string[]
}

/** Returned when a user message ends the wait before the review finished. */
export interface ReviewPending {
  kind: 'review-pending'
  target: ReviewTarget
  note: string
}

export type ReviewOutcome = ReviewResult | ReviewPending

export interface ReviewVerificationInput {
  reviewMessageId: string
  target: ReviewTarget
  findings: Array<{
    id: string
    file: string
    line?: number
    problem: string
    input: string
    proof: string
  }>
}

export type ReviewFixStatus = 'fixed' | 'not-fixed' | 'not-applicable'

export interface ReviewVerification {
  kind: 'review-verify'
  reviewMessageId: string
  complete: boolean
  incompleteReason?: string
  results: Array<{
    file: string
    line?: number
    problem: string
    status: ReviewFixStatus
    reason: string
  }>
  /** Anything the fix broke, if the check found some. */
  broke?: string
}
