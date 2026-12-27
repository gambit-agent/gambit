import type { ReviewDraftFinding, ReviewFinding, ReviewKind } from './review-types'

/**
 * One parser for what a reviewer model answers, shared by the review workflow
 * script (through a workflow helper) and by the TypeScript that finishes an
 * interrupted run. Nothing else parses reviewer output.
 */

export interface NormalizedReviewerAnswer {
  findings: Array<Omit<ReviewDraftFinding, 'id' | 'reviewers'>>
  /** Entries in the answer that could not be used. */
  unreadable: number
}

export interface ReviewFindingDraft {
  file: string
  line?: number
  kind: ReviewKind
  security: boolean
  problem: string
  input: string
  proof: string
}

const KIND_ORDER: Record<ReviewKind, number> = { important: 0, minor: 1, existing: 2 }

/** An older answer may still use a severity word. */
const SEVERITY_TO_KIND: Record<string, ReviewKind> = {
  critical: 'important',
  high: 'important',
  medium: 'important',
  low: 'minor',
}

function textValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const result = textValue(value)
    if (result) return result
  }
  return ''
}

function parseLine(value: unknown): number | undefined {
  const raw = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(raw)) return undefined
  const line = Math.floor(raw)
  return line >= 1 ? line : undefined
}

function parseKind(item: Record<string, unknown>): ReviewKind {
  const rawKind = textValue(item.kind).toLowerCase()
  if (rawKind === 'important' || rawKind === 'minor' || rawKind === 'existing') return rawKind
  const legacy = SEVERITY_TO_KIND[textValue(item.severity).toLowerCase()]
  return legacy ?? 'important'
}

function parseSecurity(item: Record<string, unknown>): boolean {
  const raw = item.security
  if (raw === true) return true
  if (typeof raw === 'string') return /^(?:true|yes|security)$/i.test(raw.trim())
  const category = textValue(item.category).toLowerCase()
  return category === 'security'
}

export function parseFindingDraft(raw: unknown): ReviewFindingDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const item = raw as Record<string, unknown>
  const file = firstText(item.file, item.path)
  const problem = firstText(item.problem, item.description, item.whatGoesWrong, item.title)
  const input = firstText(item.input, item.trigger, item.condition)
  const proof = firstText(item.proof, item.evidence)
  // A finding is usable with file, problem, input and proof; the line is optional.
  if (!file || !problem || !input || !proof) return null
  return {
    file,
    line: parseLine(item.line),
    kind: parseKind(item),
    security: parseSecurity(item),
    problem,
    input,
    proof,
  }
}

/**
 * Read a reviewer's structured answer. Null when the answer has no findings
 * list at all; otherwise every usable finding is kept and the rest counted.
 */
export function normalizeReviewerAnswer(value: unknown): NormalizedReviewerAnswer | null {
  const rawFindings = Array.isArray(value)
    ? value
    : (value && typeof value === 'object' && !Array.isArray(value)
        ? (value as { findings?: unknown }).findings
        : null)
  if (!Array.isArray(rawFindings)) return null
  const findings: ReviewFindingDraft[] = []
  let unreadable = 0
  for (const raw of rawFindings) {
    const parsed = parseFindingDraft(raw)
    if (parsed) findings.push(parsed)
    else unreadable += 1
  }
  return { findings, unreadable }
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'when', 'what', 'which', 'does', 'not', 'are', 'was', 'were',
  'has', 'have', 'can', 'will', 'but', 'into', 'its', 'it', 'is', 'on', 'in', 'to', 'of', 'a', 'an', 'or', 'be',
  'by', 'as', 'at', 'so', 'if', 'then', 'than', 'too', 'also', 'only', 'any', 'all', 'no', 'yes', 'use', 'used',
])

function signatureWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
}

function sameProblem(left: ReviewFindingDraft, right: ReviewFindingDraft): boolean {
  if (left.file.replace(/^\.\//, '') !== right.file.replace(/^\.\//, '')) return false
  if (left.line !== undefined && right.line !== undefined && Math.abs(left.line - right.line) > 8) return false
  const leftWords = new Set(signatureWords(left.problem))
  const rightWords = new Set(signatureWords(right.problem))
  if (leftWords.size === 0 || rightWords.size === 0) return left.problem.toLowerCase() === right.problem.toLowerCase()
  let shared = 0
  for (const word of leftWords) if (rightWords.has(word)) shared += 1
  return shared / Math.min(leftWords.size, rightWords.size) >= 0.6
}

/**
 * Merge the same problem found by more than one reviewer into one finding,
 * keeping the more serious kind and security mark. Ids are assigned here.
 */
export function dedupeFindings(
  items: Array<ReviewFindingDraft & { reviewer?: string; reviewers?: string[] }>,
): ReviewDraftFinding[] {
  const merged: Array<ReviewDraftFinding> = []
  for (const item of items) {
    const reviewers = [...new Set([...(item.reviewers ?? []), ...(item.reviewer ? [item.reviewer] : [])])]
    const existing = merged.find((candidate) => sameProblem(candidate, item))
    if (!existing) {
      merged.push({
        id: `F${merged.length + 1}`,
        file: item.file,
        line: item.line,
        kind: item.kind,
        security: item.security,
        problem: item.problem,
        input: item.input,
        proof: item.proof,
        reviewers,
      })
      continue
    }
    if (kindRank(item.kind) < kindRank(existing.kind)) existing.kind = item.kind
    existing.security = existing.security || item.security
    existing.line = existing.line ?? item.line
    if (!existing.input && item.input) existing.input = item.input
    if (!existing.proof && item.proof) existing.proof = item.proof
    for (const reviewer of reviewers) {
      if (!existing.reviewers.includes(reviewer)) existing.reviewers.push(reviewer)
    }
  }
  return merged
}

const CHECK_BATCH_SIZE = 5

export interface ReviewCheckGroup {
  label: string
  findings: ReviewDraftFinding[]
}

/**
 * Split findings among checkers: about `maxPerGroup` each, with findings about
 * the same file kept together.
 */
export function groupForCheck(findings: readonly ReviewDraftFinding[], maxPerGroup = CHECK_BATCH_SIZE): ReviewCheckGroup[] {
  const byFile = new Map<string, ReviewDraftFinding[]>()
  for (const finding of findings) {
    const key = finding.file.replace(/^\.\//, '')
    const list = byFile.get(key) ?? []
    list.push(finding)
    byFile.set(key, list)
  }
  const groups: ReviewDraftFinding[][] = []
  let current: ReviewDraftFinding[] = []
  for (const list of byFile.values()) {
    if (current.length > 0 && current.length + list.length > maxPerGroup) {
      groups.push(current)
      current = []
    }
    current.push(...list)
  }
  if (current.length > 0) groups.push(current)
  return groups.map((group, index) => ({ label: `Checker ${index + 1}`, findings: group }))
}

/** Stable key for a finding across reviews in one conversation. */
export function findingKey(finding: Pick<ReviewFinding, 'file' | 'problem'>): string {
  const words = [...new Set(signatureWords(finding.problem))].sort()
  return `${finding.file.replace(/^\.\//, '')}|${words.join(' ')}`
}

export function kindRank(kind: ReviewKind): number {
  return KIND_ORDER[kind]
}
