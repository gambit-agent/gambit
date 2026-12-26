import type { ReasoningEffort } from './model'

/**
 * Which reasoning efforts directly-connected models accept. The picker offers
 * these, and requests are clamped to them: an effort can also arrive from a
 * previous model, a saved selection or an ACP client.
 */

export interface ReasoningSupport {
  efforts: readonly ReasoningEffort[]
  defaultEffort: ReasoningEffort
}

const EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const

/** The closest supported effort: the strongest one not above the request, else the weakest. */
export function clampReasoningEffort(
  requested: ReasoningEffort,
  supported: readonly ReasoningEffort[],
): ReasoningEffort | null {
  if (supported.includes(requested)) return requested
  const rank = (effort: ReasoningEffort) => (EFFORT_ORDER as readonly string[]).indexOf(effort)
  if (rank(requested) === -1) return null
  const ranked = [...supported].sort((left, right) => rank(left) - rank(right))
  return ranked.findLast((effort) => rank(effort) <= rank(requested)) ?? ranked[0] ?? null
}

function parseClaudeVersion(modelId: string): { family: string; major: number; minor: number } | null {
  // The lookahead keeps a release date (claude-sonnet-4-20250514) out of the minor version.
  // OpenRouter writes versions with a dot (claude-haiku-4.5).
  const current = /claude-([a-z]+)-(\d+)(?:[-.](\d{1,2})(?!\d))?/i.exec(modelId)
  if (current) return { family: current[1]!.toLowerCase(), major: Number(current[2]), minor: Number(current[3] ?? 0) }
  const legacy = /claude-(\d+)[-.](\d+)-([a-z]+)/i.exec(modelId)
  return legacy ? { family: legacy[3]!.toLowerCase(), major: Number(legacy[1]), minor: Number(legacy[2]) } : null
}

export function getAnthropicReasoningSupport(modelId: string): ReasoningSupport | null {
  const version = parseClaudeVersion(modelId)
  if (!version) return null
  const { family, major, minor } = version
  if (major >= 5 || (major === 4 && minor >= 7)) {
    return {
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      // Matches what the API does when no effort is sent.
      defaultEffort: family === 'opus' && major === 5 && minor === 5 ? 'medium' : 'high',
    }
  }
  if (major === 4 && minor === 6) return { efforts: ['low', 'medium', 'high', 'max'], defaultEffort: 'high' }
  // These think only when given a budget, which the SDK derives from the effort.
  if (major === 4 || (major === 3 && minor === 7)) {
    return { efforts: ['none', 'low', 'medium', 'high'], defaultEffort: 'none' }
  }
  return null
}

/** Lets Claude think between tool calls. Newer models do so without being asked. */
export const INTERLEAVED_THINKING_BETA = 'interleaved-thinking-2025-05-14'

export function needsInterleavedThinkingBeta(modelId: string, effort: ReasoningEffort | null | undefined): boolean {
  if (!effort || effort === 'none') return false
  const version = parseClaudeVersion(modelId)
  return version?.major === 4 && version.minor <= 5
}

/**
 * Whether a model makes use of its reasoning from earlier turns. Older Claude
 * models and local ones drop it, so it would only count against the context.
 */
export function usesEarlierReasoning(modelId: string): boolean {
  if (modelId.startsWith('lmstudio:')) return false
  const version = parseClaudeVersion(modelId)
  if (!version) return true
  const { family, major, minor } = version
  return major >= 5 || (major === 4 && (minor >= 6 || (minor === 5 && family === 'opus')))
}

/** GLM 5.3 replaced the on/off switch with an effort that cannot be turned off. */
function usesGlmEffort(modelId: string): boolean | null {
  const match = /^glm-(\d+)(?:\.(\d+))?/i.exec(modelId)
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2] ?? 0)
  if (major < 4 || (major === 4 && minor < 5)) return null
  return major > 5 || (major === 5 && minor >= 3)
}

export function getZaiReasoningSupport(modelId: string): ReasoningSupport | null {
  switch (usesGlmEffort(modelId)) {
    case true:
      return { efforts: ['low', 'high', 'max'], defaultEffort: 'max' }
    case false:
      return { efforts: ['none', 'high'], defaultEffort: 'high' }
    default:
      return null
  }
}

/** Request fields for Z.AI, in the shape the OpenAI-compatible provider forwards. */
export function buildZaiReasoningOptions(modelId: string, requested: ReasoningEffort): Record<string, unknown> | null {
  const support = getZaiReasoningSupport(modelId)
  if (!support) return null
  if (usesGlmEffort(modelId)) {
    // `medium` rounds up: there is no step between low and high.
    const effort = requested === 'medium' ? 'high' : requested === 'xhigh' ? 'max' : clampReasoningEffort(requested, support.efforts)
    return effort ? { reasoningEffort: effort } : null
  }
  return { thinking: { type: requested === 'none' ? 'disabled' : 'enabled' } }
}

export const LM_STUDIO_EFFORTS = ['none', 'low', 'medium', 'high'] as const

/** LM Studio does not report which local models reason, so only offer it where known. */
export function getLmStudioReasoningSupport(modelId: string): ReasoningSupport | null {
  return /gpt-oss/i.test(modelId) ? { efforts: ['low', 'medium', 'high'], defaultEffort: 'medium' } : null
}
