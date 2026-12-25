import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4Content,
  LanguageModelV4FinishReason,
  LanguageModelV4FunctionTool,
  LanguageModelV4Message,
  LanguageModelV4StreamPart,
  LanguageModelV4ToolResultOutput,
  LanguageModelV4Usage,
} from '@ai-sdk/provider'
import { createNullLanguageModelUsage } from '@ai-sdk/provider-utils'

import { getCodexAuthToken, normalizeCodexModelId } from './codex-auth'
import type { ReasoningEffort } from './model'

const CODEX_BASE_URL = 'https://chatgpt.com/backend-api/codex/responses'
const OPENAI_BETA = 'responses=experimental'

type ResponsesInputItem = Record<string, unknown>
type ResponsesEvent = Record<string, unknown>

interface CodexLanguageModelOptions {
  modelId: string
  reasoningEffort?: ReasoningEffort | null
  authToken?: typeof getCodexAuthToken
}

export function createCodexLanguageModel(options: CodexLanguageModelOptions): LanguageModelV4 {
  const modelId = normalizeCodexModelId(options.modelId)
  const getAuthToken = options.authToken ?? getCodexAuthToken
  return {
    specificationVersion: 'v4',
    provider: 'openai-codex',
    modelId,
    supportedUrls: {},
    async doGenerate(callOptions) {
      const { stream } = await this.doStream(callOptions)
      const content: LanguageModelV4Content[] = []
      for await (const part of stream) {
        if (part.type === 'error') throw part.error
        if (part.type === 'text-delta' || part.type === 'reasoning-delta') {
          const type = part.type === 'text-delta' ? 'text' : 'reasoning'
          const last = content.at(-1)
          if (last?.type === type) last.text += part.delta
          else content.push({ type, text: part.delta })
        }
        if (part.type === 'tool-call') content.push(part)
        if (part.type === 'finish') {
          return { content, finishReason: part.finishReason, usage: part.usage, warnings: [] }
        }
      }
      throw new Error('Codex stream closed without a finish event.')
    },
    async doStream(callOptions) {
      const requestBody = buildRequestBody(modelId, callOptions, options.reasoningEffort)
      const { accessToken, accountId } = await getAuthToken()
      const response = await fetch(CODEX_BASE_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'chatgpt-account-id': accountId,
          originator: 'gambit',
          'OpenAI-Beta': OPENAI_BETA,
          accept: 'text/event-stream',
          'content-type': 'application/json',
          'User-Agent': 'gambit',
        },
        body: JSON.stringify(requestBody),
        signal: callOptions.abortSignal,
      })

      if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw new Error(formatCodexError(response.status, text || response.statusText))
      }

      return {
        stream: createResponseStream(response),
        request: { body: requestBody },
        response: { headers: filterResponseHeaders(response.headers) },
      }
    },
  }
}

export function buildRequestBody(
  modelId: string,
  options: LanguageModelV4CallOptions,
  reasoningEffort?: ReasoningEffort | null,
): Record<string, unknown> {
  const { instructions, input } = convertPrompt(options.prompt)
  const body: Record<string, unknown> = {
    model: modelId,
    store: false,
    stream: true,
    instructions: instructions || 'You are a helpful assistant.',
    input,
    tool_choice: 'auto',
    parallel_tool_calls: true,
    text: { verbosity: 'low' },
    include: ['reasoning.encrypted_content'],
  }

  if (typeof options.temperature === 'number') body.temperature = options.temperature
  if (typeof options.maxOutputTokens === 'number') body.max_output_tokens = options.maxOutputTokens
  if (reasoningEffort) body.reasoning = { effort: reasoningEffort, summary: 'auto' }
  if (options.tools?.length) body.tools = options.tools.filter(isFunctionTool).map(convertTool)

  // Stable per-conversation key improves prompt cache routing on the backend
  // (same mechanism as the official Codex CLI's session-scoped cache key).
  const promptCacheKey = options.providerOptions?.openai?.promptCacheKey
  if (typeof promptCacheKey === 'string' && promptCacheKey) body.prompt_cache_key = promptCacheKey

  return body
}

function convertPrompt(prompt: readonly LanguageModelV4Message[]): { instructions: string; input: ResponsesInputItem[] } {
  const instructions: string[] = []
  const input: ResponsesInputItem[] = []

  for (const message of prompt) {
    if (message.role === 'system') {
      instructions.push(message.content)
      continue
    }

    if (message.role === 'user') {
      input.push({ role: 'user', content: message.content.map(partToText).filter(Boolean).join('\n') })
      continue
    }

    if (message.role === 'assistant') {
      const text = message.content.filter((part) => part.type === 'text').map((part) => part.text).join('\n')
      if (text) input.push({ role: 'assistant', content: text })
      for (const part of message.content) {
        if (part.type === 'tool-call') {
          input.push({
            type: 'function_call',
            call_id: part.toolCallId,
            name: part.toolName,
            arguments: JSON.stringify(part.input ?? {}),
          })
        }
      }
      continue
    }

    for (const part of message.content) {
      if (part.type !== 'tool-result') continue
      input.push({
        type: 'function_call_output',
        call_id: part.toolCallId,
        output: toolOutputToString(part.output),
      })
    }
  }

  return { instructions: instructions.join('\n\n'), input }
}

function partToText(part: { type: string; text?: string; data?: unknown; mediaType?: string }): string {
  if (part.type === 'text') return part.text ?? ''
  if (part.type === 'file') return `[${part.mediaType ?? 'file'} omitted]`
  return ''
}

function toolOutputToString(output: LanguageModelV4ToolResultOutput): string {
  if (output.type === 'execution-denied') return output.reason ?? 'Tool execution denied.'
  if (output.type === 'text' || output.type === 'error-text') return String(output.value ?? '')
  return JSON.stringify(output.value ?? null)
}

function isFunctionTool(tool: NonNullable<LanguageModelV4CallOptions['tools']>[number]): tool is LanguageModelV4FunctionTool {
  return tool.type === 'function'
}

function convertTool(tool: LanguageModelV4FunctionTool): Record<string, unknown> {
  return {
    type: 'function',
    name: tool.name,
    description: tool.description,
    parameters: tool.inputSchema,
    strict: false,
  }
}

// Responses may deliver a summary as deltas, completed parts, or only on
// the final item. Reconcile each part separately so we never echo it twice.
function createSummaryReader(emit: (delta: string) => void) {
  const parts = new Map<string, string>()
  const itemKeys = new Map<string, string>()

  function append(event: ResponsesEvent, index: number, text: string | undefined, snapshot: boolean) {
    if (!text) return
    const id = stringValue(event.item_id)
    const position = `output-${numberValue(event.output_index) ?? 0}`
    const byPosition = event.output_index !== undefined || !id ? itemKeys.get(position) : undefined
    const item = (id && itemKeys.get(id)) || byPosition || id || position
    if (id) itemKeys.set(id, item)
    if (event.output_index !== undefined || !id) itemKeys.set(position, item)
    const key = `${item}:${index}`
    const previous = parts.get(key) ?? ''
    if (snapshot && !text.startsWith(previous)) return
    const delta = snapshot ? text.slice(previous.length) : text
    if (!delta) return
    const separator = !previous && parts.size > 0 ? '\n\n' : ''
    parts.set(key, previous + delta)
    emit(separator + delta)
  }

  function readItem(item: unknown, outputIndex: unknown) {
    if (!item || typeof item !== 'object') return
    const { type, id, summary } = item as ResponsesEvent
    if (type !== 'reasoning' || !Array.isArray(summary)) return
    for (const [index, part] of summary.entries()) {
      if (part?.type === 'summary_text') {
        append({ item_id: id, output_index: outputIndex }, index, stringValue(part.text), true)
      }
    }
  }

  return { append, readItem }
}

function createResponseStream(response: Response): ReadableStream<LanguageModelV4StreamPart> {
  return new ReadableStream<LanguageModelV4StreamPart>({
    async start(controller) {
      // Each in-flight function call is indexed under BOTH the output item id
      // (`fc_...`, carried by `response.function_call_arguments.*` events as
      // `item_id`) and the `call_id` so either identifier resolves it. The
      // emitted tool-call part always uses the true `call_id`.
      const toolCalls = new Map<string, ToolCallState>()
      let toolCallCount = 0
      let textStarted = false
      let reasoningStarted = false
      let usage = createNullLanguageModelUsage()
      let finishReason: LanguageModelV4FinishReason = { unified: 'interrupted', raw: undefined }

      const ensureText = () => {
        if (textStarted) return
        textStarted = true
        controller.enqueue({ type: 'text-start', id: 'text-0' })
      }
      const summaries = createSummaryReader((delta) => {
        if (!reasoningStarted) {
          reasoningStarted = true
          controller.enqueue({ type: 'reasoning-start', id: 'reasoning-0' })
        }
        controller.enqueue({ type: 'reasoning-delta', id: 'reasoning-0', delta })
      })

      controller.enqueue({ type: 'stream-start', warnings: [] })

      try {
        for await (const event of parseSSE(response)) {
          if (event.type === 'response.created') {
            const responseId = getNestedString(event, 'response', 'id')
            if (responseId) controller.enqueue({ type: 'response-metadata', id: responseId })
            continue
          }

          if (event.type === 'response.output_text.delta') {
            const delta = typeof event.delta === 'string' ? event.delta : ''
            if (delta) {
              ensureText()
              controller.enqueue({ type: 'text-delta', id: 'text-0', delta })
            }
            continue
          }

          if (event.type === 'response.reasoning_summary_text.delta') {
            summaries.append(event, numberValue(event.summary_index) ?? 0, stringValue(event.delta), false)
            continue
          }

          if (event.type === 'response.reasoning_summary_text.done' || event.type === 'response.reasoning_summary_part.done') {
            const text = stringValue(event.text) ?? getNestedString(event, 'part', 'text')
            summaries.append(event, numberValue(event.summary_index) ?? 0, text, true)
            continue
          }

          if (event.type === 'response.output_item.added') {
            const item = getRecord(event, 'item')
            if (item?.type === 'function_call') {
              const callId = stringValue(item.call_id)
              const itemId = stringValue(item.id)
              const id = callId || itemId || `call-${toolCallCount}`
              toolCallCount += 1
              const name = stringValue(item.name) || 'unknown'
              const call: ToolCallState = { id, name, input: stringValue(item.arguments) || '', emitted: false }
              toolCalls.set(id, call)
              if (itemId) toolCalls.set(itemId, call)
              controller.enqueue({ type: 'tool-input-start', id, toolName: name })
            }
            continue
          }

          if (event.type === 'response.function_call_arguments.delta') {
            const call = findToolCall(event, toolCalls)
            const delta = typeof event.delta === 'string' ? event.delta : ''
            if (call && delta) {
              call.input += delta
              controller.enqueue({ type: 'tool-input-delta', id: call.id, delta })
            }
            continue
          }

          if (event.type === 'response.function_call_arguments.done') {
            const call = findToolCall(event, toolCalls)
            if (call && !call.emitted) {
              call.emitted = true
              call.input = stringValue(event.arguments) || call.input
              controller.enqueue({ type: 'tool-input-end', id: call.id })
              controller.enqueue({ type: 'tool-call', toolCallId: call.id, toolName: call.name, input: call.input || '{}' })
            }
            continue
          }

          if (event.type === 'response.output_item.done') {
            const item = getRecord(event, 'item')
            summaries.readItem(item, event.output_index)
            if (item?.type === 'function_call') {
              const id = stringValue(item.call_id) || stringValue(item.id)
              const call = id ? toolCalls.get(id) : undefined
              if (call && !call.input) call.input = stringValue(item.arguments) || '{}'
              // Some backends omit `function_call_arguments.done`; make sure the
              // tool call is still surfaced exactly once.
              if (call && !call.emitted) {
                call.emitted = true
                controller.enqueue({ type: 'tool-input-end', id: call.id })
                controller.enqueue({ type: 'tool-call', toolCallId: call.id, toolName: call.name, input: call.input || '{}' })
              }
            }
            continue
          }

          if (event.type === 'response.completed' || event.type === 'response.done' || event.type === 'response.incomplete') {
            const responsePayload = getRecord(event, 'response')
            if (Array.isArray(responsePayload?.output)) {
              responsePayload.output.forEach(summaries.readItem)
            }
            usage = extractUsage(responsePayload?.usage)
            const raw = getNestedString(event, 'response', 'incomplete_details', 'reason')
            if (event.type === 'response.incomplete' || responsePayload?.status === 'incomplete') {
              finishReason = { unified: raw === 'content_filter' ? 'content-filter' : 'length', raw }
            } else {
              finishReason = { unified: toolCallCount ? 'tool-calls' : 'stop', raw }
            }
            break
          }

          if (event.type === 'error' || event.type === 'response.failed') {
            controller.enqueue({ type: 'error', error: formatEventError(event) })
            finishReason = { unified: 'error', raw: event.type }
            break
          }
        }

        if (reasoningStarted) controller.enqueue({ type: 'reasoning-end', id: 'reasoning-0' })
        if (textStarted) controller.enqueue({ type: 'text-end', id: 'text-0' })
        controller.enqueue({ type: 'finish', finishReason, usage })
        controller.close()
      } catch (error) {
        controller.error(error)
      }
    },
  })
}

async function* parseSSE(response: Response): AsyncGenerator<ResponsesEvent> {
  if (!response.body) return
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let boundary = findEventBoundary(buffer)
      while (boundary) {
        const chunk = buffer.slice(0, boundary.index)
        buffer = buffer.slice(boundary.index + boundary.length)
        const data = chunk
          .split('\n')
          .map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('\n')
          .trim()
        if (data && data !== '[DONE]') yield JSON.parse(data) as ResponsesEvent
        boundary = findEventBoundary(buffer)
      }
    }
  } finally {
    // Stream teardown is best-effort: cancel/releaseLock can throw when the
    // stream already closed or errored. Log at debug so teardown bugs stay
    // visible without masking the original stream error.
    try {
      await reader.cancel()
    } catch (error) {
      console.debug('Codex SSE reader.cancel() failed (non-fatal):', error instanceof Error ? error.message : String(error))
    }
    try {
      reader.releaseLock()
    } catch (error) {
      console.debug('Codex SSE reader.releaseLock() failed (non-fatal):', error instanceof Error ? error.message : String(error))
    }
  }
}

/** SSE events end at a blank line; tolerate both `\n\n` and `\r\n\r\n` framing. */
function findEventBoundary(buffer: string): { index: number; length: number } | null {
  const lf = buffer.indexOf('\n\n')
  const crlf = buffer.indexOf('\r\n\r\n')
  if (crlf !== -1 && (lf === -1 || crlf < lf)) return { index: crlf, length: 4 }
  if (lf !== -1) return { index: lf, length: 2 }
  return null
}

export function extractUsage(value: unknown): LanguageModelV4Usage {
  if (!value || typeof value !== 'object') return createNullLanguageModelUsage()
  const usage = value as Record<string, unknown>
  const input = numberValue(usage.input_tokens)
  const output = numberValue(usage.output_tokens)
  const inputDetails = getRecord(usage, 'input_tokens_details')
  const cacheRead = numberValue(inputDetails?.cached_tokens)
  const cacheWrite = numberValue(inputDetails?.cache_write_tokens)
  const reasoning = numberValue(getRecord(usage, 'output_tokens_details')?.reasoning_tokens)
  return {
    inputTokens: {
      total: input,
      noCache: input === undefined ? undefined : input - (cacheRead ?? 0) - (cacheWrite ?? 0),
      cacheRead,
      cacheWrite,
    },
    outputTokens: {
      total: output,
      text: output === undefined ? undefined : output - (reasoning ?? 0),
      reasoning,
    },
  }
}

const SAFE_RESPONSE_HEADERS = new Set(['content-type', 'x-request-id'])
const SAFE_RESPONSE_HEADER_PREFIXES = ['openai-', 'x-ratelimit-']

export function filterResponseHeaders(headers: Headers): Record<string, string> {
  const filtered: Record<string, string> = {}
  headers.forEach((value, key) => {
    const name = key.toLowerCase()
    if (SAFE_RESPONSE_HEADERS.has(name) || SAFE_RESPONSE_HEADER_PREFIXES.some((prefix) => name.startsWith(prefix))) {
      filtered[name] = value
    }
  })
  return filtered
}

function formatCodexError(status: number, body: string): string {
  let error: Record<string, unknown> | undefined
  try {
    error = getRecord(JSON.parse(body) as Record<string, unknown>, 'error')
  } catch {
    // Not JSON (e.g. a proxy error page); reported verbatim below.
  }
  const limit = error && formatUsageLimit(error)
  if (limit) return limit
  const message = stringValue(error?.message)
  if (status === 429) return `ChatGPT is rate limiting requests (429). ${message ?? 'Wait a moment and try again.'}`
  return message || `Codex request failed (${status}): ${body}`
}

function formatEventError(event: ResponsesEvent): Error {
  // `error` events carry the details at the top level or under `error`;
  // `response.failed` nests them under `response.error`.
  const response = getRecord(event, 'response')
  const error = getRecord(event, 'error') ?? (response && getRecord(response, 'error')) ?? event
  return new Error(formatUsageLimit(error) ?? stringValue(error.message) ?? JSON.stringify(event))
}

/** Explain an exhausted ChatGPT plan, including when it resets, or return null for any other error. */
function formatUsageLimit(error: Record<string, unknown>): string | null {
  // The backend identifies this in `type`; `code` is checked for older payloads.
  if (![error.type, error.code].some((value) => stringValue(value)?.includes('usage_limit'))) return null
  const plan = stringValue(error.plan_type)
  const resetsAt = numberValue(error.resets_at)
  const resetsIn = numberValue(error.resets_in_seconds)
  const resetMs = resetsAt !== undefined ? resetsAt * 1000 : resetsIn !== undefined ? Date.now() + resetsIn * 1000 : undefined
  const reset = resetMs === undefined ? '' : ` It resets ${resetTimeFormatter.format(resetMs)}.`
  return `ChatGPT usage limit reached${plan ? ` (${plan} plan)` : ''}.${reset}`
}

const resetTimeFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

function getRecord(record: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  const value = record[key]
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
}

function getNestedString(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  let current: unknown = record
  for (const key of keys) {
    if (!current || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return stringValue(current)
}

interface ToolCallState {
  id: string
  name: string
  input: string
  emitted: boolean
}

function findToolCall(event: ResponsesEvent, toolCalls: Map<string, ToolCallState>): ToolCallState | undefined {
  const itemId = stringValue(event.item_id)
  if (itemId && toolCalls.has(itemId)) return toolCalls.get(itemId)
  const callId = stringValue(event.call_id)
  if (callId && toolCalls.has(callId)) return toolCalls.get(callId)
  const unique = new Set(toolCalls.values())
  if (unique.size === 1) return unique.values().next().value
  return undefined
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
