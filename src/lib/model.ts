import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createOpenRouter, type OpenRouterChatSettings } from '@openrouter/ai-sdk-provider'
import type { LanguageModel } from 'ai'

import { refererHeader, titleHeader } from '../config'
import { isCodexModel, modelRequiresApiKey } from './codex-auth'
import { createCodexLanguageModel } from './codex-model'
import { resolveChatGptAuthToken } from './chatgpt-oauth'
import { meterModel } from './model-meter'
import type { UsageMeter } from './usage-types'
import { getProviderCredential, setProviderCredential } from './provider-credentials'
import {
  getDirectProviderDefinition,
  isDirectProviderModelId,
  parseDirectProviderModelId,
  type DirectProviderId,
} from './providers'
import {
  buildZaiReasoningOptions,
  clampReasoningEffort,
  getAnthropicReasoningSupport,
  INTERLEAVED_THINKING_BETA,
  LM_STUDIO_EFFORTS,
  needsInterleavedThinkingBeta,
} from './reasoning-support'
import { writeProviderCredential } from '../session/user-config'

export const reasoningEfforts = ['ultra', 'max', 'xhigh', 'high', 'medium', 'low', 'minimal', 'none'] as const
export type KnownReasoningEffort = (typeof reasoningEfforts)[number]
export type ReasoningEffort = KnownReasoningEffort | (string & {})

export const openRouterReasoningEfforts = ['xhigh', 'high', 'medium', 'low', 'minimal', 'none'] as const
export type OpenRouterReasoningEffort = (typeof openRouterReasoningEfforts)[number]

export const codexReasoningEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

export interface ModelRuntimeOptions {
  reasoningEffort?: ReasoningEffort | null
  providerSlug?: string | null
}

export type ModelRuntimeSettings = ModelRuntimeOptions

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(value)
}

export function isOpenRouterReasoningEffort(value: unknown): value is OpenRouterReasoningEffort {
  return typeof value === 'string' && openRouterReasoningEfforts.includes(value as OpenRouterReasoningEffort)
}

export function normalizeProviderSlug(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim().toLowerCase().replace(/^provider\s*[:=]\s*/, '')
  if (!trimmed) {
    return null
  }
  if (!/^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/.test(trimmed)) {
    return null
  }
  return trimmed
}

export function buildModelRuntimeSettings(options: ModelRuntimeOptions): ModelRuntimeSettings | undefined {
  return options.reasoningEffort || options.providerSlug ? options : undefined
}

export function buildOpenRouterModelSettings(options: ModelRuntimeOptions): OpenRouterChatSettings | undefined {
  const settings: OpenRouterChatSettings = {}
  if (isOpenRouterReasoningEffort(options.reasoningEffort)) {
    settings.reasoning = { enabled: true, effort: options.reasoningEffort }
  }
  if (options.providerSlug) {
    settings.provider = {
      order: [options.providerSlug],
      allow_fallbacks: false,
    }
  }
  return Object.keys(settings).length > 0 ? settings : undefined
}

export { modelRequiresApiKey }

/**
 * Whether running `modelId` requires an OpenRouter API key. Codex models use a
 * subscription token instead, and direct-provider models (`openai:`, `chatgpt:`,
 * `anthropic:`, `lmstudio:`, `zai:`) use their own connected credential (see `/connect`).
 */
export function modelNeedsOpenRouterApiKey(modelId: string): boolean {
  return modelRequiresApiKey(modelId) && !isDirectProviderModelId(modelId)
}

export interface ModelProvider {
  getModel(modelId: string, settings?: ModelRuntimeSettings): LanguageModel
}

class RuntimeModelProvider implements ModelProvider {
  private readonly openrouter: ReturnType<typeof createOpenRouter>

  constructor(apiKey: string) {
    this.openrouter = createOpenRouter({
      apiKey,
      baseURL: 'https://openrouter.ai/api/v1',
      headers: {
        'HTTP-Referer': refererHeader,
        'X-Title': titleHeader,
      },
    })
  }

  getModel(modelId: string, settings?: ModelRuntimeSettings): LanguageModel {
    const reasoningEffort = settings?.reasoningEffort ?? null
    if (isCodexModel(modelId)) {
      return createCodexLanguageModel({
        modelId,
        reasoningEffort,
      })
    }

    const directProviderRef = parseDirectProviderModelId(modelId)
    if (directProviderRef) {
      return buildDirectProviderModel(directProviderRef.providerId, directProviderRef.rawModelId, reasoningEffort)
    }

    const model = this.openrouter(modelId, buildOpenRouterModelSettings(settings ?? {}))
    return needsInterleavedThinkingBeta(modelId, reasoningEffort)
      ? withCallOptions(model, (options) => ({
          ...options,
          headers: { ...options.headers, 'x-anthropic-beta': INTERLEAVED_THINKING_BETA },
        }))
      : model
  }
}

function buildDirectProviderModel(
  providerId: DirectProviderId,
  rawModelId: string,
  reasoningEffort: ReasoningEffort | null,
): LanguageModel {
  const definition = getDirectProviderDefinition(providerId)
  const credential = getProviderCredential(providerId)
  if (!credential) {
    throw new Error(`${definition.name} is not connected. Run /connect to add it.`)
  }

  switch (providerId) {
    case 'openai': {
      const openai = createOpenAI({ apiKey: credential.apiKey ?? undefined, baseURL: credential.baseURL ?? undefined })
      return withProviderOptions(
        openai.responses(rawModelId),
        'openai',
        reasoningEffort ? { forceReasoning: true, reasoningEffort } : null,
      )
    }
    case 'chatgpt':
      return createCodexLanguageModel({
        modelId: rawModelId,
        reasoningEffort,
        authToken: async () => resolveChatGptAuthToken(
          getProviderCredential('chatgpt') ?? credential,
          async (refreshed) => {
            setProviderCredential('chatgpt', refreshed)
            await writeProviderCredential('chatgpt', refreshed)
          },
        ),
      })
    case 'anthropic': {
      const anthropic = createAnthropic({ apiKey: credential.apiKey ?? undefined, baseURL: credential.baseURL ?? undefined })
      return withAnthropicReasoning(anthropic(rawModelId), rawModelId, reasoningEffort)
    }
    case 'lmstudio':
    case 'zai': {
      const baseURL = credential.baseURL ?? definition.defaultBaseURL
      if (!baseURL) {
        throw new Error(`${definition.name} has no base URL configured. Run /connect to add it.`)
      }
      const compatible = createOpenAICompatible({
        name: providerId,
        baseURL,
        apiKey: credential.apiKey ?? 'placeholder',
      })
      if (!reasoningEffort) return compatible(rawModelId)
      const reasoningOptions = providerId === 'zai'
        ? buildZaiReasoningOptions(rawModelId, reasoningEffort)
        : { reasoningEffort: clampReasoningEffort(reasoningEffort, LM_STUDIO_EFFORTS) ?? undefined }
      return withProviderOptions(compatible(rawModelId), providerId, reasoningOptions)
    }
    default:
      throw new Error(`Unsupported provider: ${providerId}`)
  }
}

type ModelCallOptions = {
  reasoning?: string
  headers?: Record<string, string | undefined>
  providerOptions?: Record<string, Record<string, unknown>>
}

/** Adjust the options of every request a model makes. */
function withCallOptions(
  model: LanguageModel,
  adjust: (options: ModelCallOptions) => ModelCallOptions,
): LanguageModel {
  return new Proxy(model as object, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if ((property !== 'doGenerate' && property !== 'doStream') || typeof value !== 'function') {
        return value
      }
      return (options: ModelCallOptions) => value.call(target, adjust(options))
    },
  }) as LanguageModel
}

function withProviderOptions(
  model: LanguageModel,
  provider: string,
  extra: Record<string, unknown> | null,
): LanguageModel {
  if (!extra) return model
  return withCallOptions(model, (options) => ({
    ...options,
    providerOptions: {
      ...options.providerOptions,
      [provider]: { ...options.providerOptions?.[provider], ...extra },
    },
  }))
}

function withAnthropicReasoning(
  model: LanguageModel,
  modelId: string,
  reasoningEffort: ReasoningEffort | null,
): LanguageModel {
  const support = reasoningEffort ? getAnthropicReasoningSupport(modelId) : null
  const effort = support && reasoningEffort && clampReasoningEffort(reasoningEffort, support.efforts)
  // `reasoning` rather than `effort`: the SDK turns it into adaptive thinking or
  // a thinking budget, whichever this model understands.
  if (!effort) return model
  const reasoning = withCallOptions(model, (options) => ({ ...options, reasoning: effort }))
  return needsInterleavedThinkingBeta(modelId, effort)
    ? withProviderOptions(reasoning, 'anthropic', { anthropicBeta: [INTERLEAVED_THINKING_BETA] })
    : reasoning
}

/** Models that report to `meter` what each of their requests cost. */
export function createModelSelector(apiKey: string, meter?: UsageMeter): ModelProvider['getModel'] {
  const provider = new RuntimeModelProvider(apiKey)
  return (modelId, settings) => {
    const model = provider.getModel(modelId, settings)
    return meter ? meterModel(model, modelId, meter) : model
  }
}
