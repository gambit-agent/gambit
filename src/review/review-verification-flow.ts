import type { AppRuntime } from '../app/bootstrap'
import type { ConversationMessage } from '../conversation/conversation-types'
import { appendRuntimeNotice } from '../conversation/turn-finalization'
import { describeError } from '../lib/diagnostics'
import { generateId } from '../lib/id'
import type { ReasoningEffort } from '../lib/model'
import { findingsToFix } from './review-report'
import type { ReviewResult, ReviewVerification } from './review-types'

export interface VerifyFixOptions {
  apiKey: string
  modelId: string
  reasoningEffort?: ReasoningEffort | null
  providerSlug?: string | null
  signal?: AbortSignal
}

/** Reviews whose check could not run. Trying again after every turn would not help. */
const failedChecks = new Set<string>()

/**
 * After a `/review fix` turn, have a fresh agent check each fixed finding. One
 * round only: a review whose fixes were already checked is skipped.
 */
export async function verifyFixedReviewIfNeeded(
  runtime: AppRuntime,
  options: VerifyFixOptions,
): Promise<ReviewVerification | null> {
  // A review that has just finished in the background has not been answered yet.
  if (runtime.agentReports.getSnapshot().pending.length > 0) return null
  const messages = runtime.conversationStore.getSnapshot().messages
  const verified = new Set<string>()
  for (const message of messages) {
    if (message.role !== 'tool' || message.metadata?.toolName !== 'reviewVerify') continue
    const verification = message.metadata.toolResult as ReviewVerification | undefined
    if (verification?.kind === 'review-verify' && verification.reviewMessageId) {
      verified.add(verification.reviewMessageId)
    }
  }

  let candidate: ConversationMessage | undefined
  let reviewResult: ReviewResult | undefined
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!
    if (message.role !== 'tool' || message.metadata?.toolName !== 'review') continue
    const result = message.metadata.toolResult as ReviewResult | undefined
    if (!result || result.kind !== 'review' || !result.fix || verified.has(message.id) || failedChecks.has(message.id)) continue
    if (findingsToFix(result).length === 0) continue
    candidate = message
    reviewResult = result
    break
  }
  if (!candidate || !reviewResult) return null

  const findings = findingsToFix(reviewResult).map((finding, index) => ({
    id: `V${index + 1}`,
    file: finding.file,
    ...(finding.line !== undefined ? { line: finding.line } : {}),
    problem: finding.problem,
    input: finding.input,
    proof: finding.proof,
  }))

  try {
    const defaults = await runtime.conversationRunner.getDelegationDefaults(options)
    const executed = await runtime.conversationRunner.executeToolCall(
      {
        toolCallId: generateId(),
        toolId: 'reviewVerify',
        input: { reviewMessageId: candidate.id, target: reviewResult.target, findings },
      },
      { ...defaults, signal: options.signal },
    )
    return executed.output as ReviewVerification
  } catch (error) {
    failedChecks.add(candidate.id)
    await appendRuntimeNotice(
      runtime.conversationStore,
      `The fixes for the code review of ${reviewResult.target.label} could not be checked: ${describeError(error)}`,
    )
    return null
  }
}
