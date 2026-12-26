export type ReviewSeverity = 'critical' | 'high' | 'medium' | 'low'
export type ReviewVerdict = 'confirmed' | 'undecided'

export interface ReviewTarget {
  kind: 'uncommitted' | 'commits' | 'range'
  /** Human wording for the change, such as "uncommitted changes". */
  label: string
  /** Command a reviewer can run to see the diff. */
  diffCommand: string
  files: string[]
  /** Untracked new files, which git diff does not show until they are added. */
  newFiles: string[]
  changedLines: number
  large: boolean
  /** Git range for commits/range targets, such as "main...HEAD". */
  range?: string
}

export interface ReviewPlan {
  target: ReviewTarget
  fix: boolean
  /** What the user wrote earlier in this conversation, if anything. */
  userRequest?: string
}

export interface ReviewFinding {
  id: string
  file: string
  line: number
  severity: ReviewSeverity
  /** What goes wrong, in plain words. */
  problem: string
  /** For which input or condition it goes wrong. */
  input: string
  /** Command run and its output, or the exact path through the code. */
  proof: string
  verdict: ReviewVerdict
  /** Why the check could not decide, when the verdict is undecided. */
  reason?: string
  reviewer?: string
}

export interface ReviewResult {
  kind: 'review'
  target: ReviewTarget
  fix: boolean
  /** True only when every reviewer and the check ran to the end. */
  complete: boolean
  incompleteReason?: string
  /** Confirmed findings and those the check could not decide, most serious first. */
  findings: ReviewFinding[]
  /** Refuted findings are dropped from `findings` and only counted. */
  refutedCount: number
  reviewers: {
    total: number
    completed: number
    failed: number
    failedLabels: string[]
  }
  check: {
    ran: boolean
    failed: boolean
    confirmed: number
    undecided: number
    refuted: number
  }
}
