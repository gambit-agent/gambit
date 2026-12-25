import { expect, test } from 'bun:test'
import { streamText, type Warning } from 'ai'
import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from '@ai-sdk/provider'

import { buildRequestBody, createCodexLanguageModel, filterResponseHeaders } from './codex-model'
import { consumeModelStream } from './streaming/stream-model-turn'

const baseOptions: LanguageModelV4CallOptions = {
  prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
}

function sseBody(events: Array<Record<string, unknown>>, separator = '\n\n'): string {
  return events.map((event) => `data: ${JSON.stringify(event)}${separator}`).join('')
}

function makeModel(modelId = 'codex/gpt-5.1-codex') {
  return createCodexLanguageModel({
    modelId,
    authToken: async () => ({ accessToken: 'token', accountId: 'account' }),
  })
}

async function withMockedFetch<T>(body: string, run: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })) as unknown as typeof fetch
  try {
    return await run()
  } finally {
    globalThis.fetch = originalFetch
  }
}

async function collectStreamParts(stream: ReadableStream<LanguageModelV4StreamPart>): Promise<LanguageModelV4StreamPart[]> {
  const parts: LanguageModelV4StreamPart[] = []
  const reader = stream.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
  }
  return parts
}

const parallelToolCallEvents: Array<Record<string, unknown>> = [
  { type: 'response.created', response: { id: 'resp_1' } },
  {
    type: 'response.output_item.added',
    item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'read_file', arguments: '' },
  },
  {
    type: 'response.output_item.added',
    item: { type: 'function_call', id: 'fc_2', call_id: 'call_2', name: 'write_file', arguments: '' },
  },
  { type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: '{"path":' },
  { type: 'response.function_call_arguments.delta', item_id: 'fc_2', delta: '{"file":' },
  { type: 'response.function_call_arguments.delta', item_id: 'fc_1', delta: '"a.txt"}' },
  { type: 'response.function_call_arguments.delta', item_id: 'fc_2', delta: '"b.txt"}' },
  { type: 'response.function_call_arguments.done', item_id: 'fc_1', arguments: '{"path":"a.txt"}' },
  { type: 'response.function_call_arguments.done', item_id: 'fc_2', arguments: '{"file":"b.txt"}' },
  {
    type: 'response.output_item.done',
    item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'read_file', arguments: '{"path":"a.txt"}' },
  },
  {
    type: 'response.output_item.done',
    item: { type: 'function_call', id: 'fc_2', call_id: 'call_2', name: 'write_file', arguments: '{"file":"b.txt"}' },
  },
  { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } } },
]

test('the AI SDK streams Codex without specification compatibility warnings', async () => {
  const warnings: Warning[] = []
  const events = [
    { type: 'response.output_text.delta', delta: 'ready' },
    { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 4 } } },
  ]
  await withMockedFetch(sseBody(events), async () => {
    const result = streamText({
      model: makeModel('codex/gpt-6.1-terra'),
      prompt: 'hello',
      onWarning: event => { warnings.push(...event.warnings) },
    })
    expect(await result.text).toBe('ready')
    expect(await result.finishReason).toBe('stop')
    expect((await result.usage).totalTokens).toBe(14)
    expect(warnings).toEqual([])
  })
})

test('preserves summary paragraphs and fills missing text without repeating streamed content', async () => {
  const item = {
    type: 'reasoning', id: 'rs_1',
    summary: [
      { type: 'summary_text', text: '**Branch check**' },
      { type: 'summary_text', text: 'The default branch is main.' },
      { type: 'summary_text', text: 'One commit is pending.' },
    ],
  }
  const events = [
    { type: 'response.reasoning_summary_text.delta', item_id: item.id, summary_index: 0, delta: '**Branch' },
    { type: 'response.reasoning_summary_text.done', item_id: item.id, summary_index: 0, text: '**Branch check**' },
    { type: 'response.reasoning_summary_part.done', item_id: item.id, summary_index: 1, part: item.summary[1] },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.output_text.delta', delta: 'Ready.' },
    { type: 'response.completed', response: {
      output: [item], usage: { input_tokens: 9, output_tokens: 130, output_tokens_details: { reasoning_tokens: 123 } },
    } },
  ]
  await withMockedFetch(sseBody(events), async () => {
    const result = streamText({ model: makeModel(), prompt: 'status' })
    let summary = ''
    const counts: Array<number | undefined> = []
    await consumeModelStream({
      stream: result.fullStream,
      handlers: {
        onReasoningDelta: async text => { summary += text },
        onStepFinish: count => { counts.push(count) },
      },
    })
    expect(counts).toEqual([123])
    expect(summary).toBe(item.summary.map(part => part.text).join('\n\n'))
    expect(await result.text).toBe('Ready.')
  })
})

test('a completion-only response contributes only its public summary fields', async () => {
  const output = [
    { type: 'reasoning', id: 'a', encrypted_content: 'ignored', summary: [{ type: 'summary_text', text: 'First.' }] },
    { type: 'reasoning', id: 'b', summary: [{ type: 'summary_text', text: 'Second.' }] },
  ]
  await withMockedFetch(sseBody([{ type: 'response.completed', response: { output } }]), async () => {
    const result = await makeModel().doGenerate(baseOptions)
    expect(result.content).toEqual([{ type: 'reasoning', text: 'First.\n\nSecond.' }])
  })
})

test('emits both tool calls when a response contains parallel function calls', async () => {
  await withMockedFetch(sseBody(parallelToolCallEvents), async () => {
    const { stream } = await makeModel().doStream(baseOptions)
    const parts = await collectStreamParts(stream)

    const toolCalls = parts.filter((part) => part.type === 'tool-call')
    expect(toolCalls).toEqual([
      { type: 'tool-call', toolCallId: 'call_1', toolName: 'read_file', input: '{"path":"a.txt"}' },
      { type: 'tool-call', toolCallId: 'call_2', toolName: 'write_file', input: '{"file":"b.txt"}' },
    ])

    const deltas = parts.filter((part) => part.type === 'tool-input-delta')
    expect(deltas.map((part) => part.id)).toEqual(['call_1', 'call_2', 'call_1', 'call_2'])
    expect(parts.filter((part) => part.type === 'tool-input-end').map((part) => part.id)).toEqual(['call_1', 'call_2'])
  })
})

test('emits a tool call from output_item.done when arguments.done is omitted', async () => {
  const events: Array<Record<string, unknown>> = [
    {
      type: 'response.output_item.added',
      item: { type: 'function_call', id: 'fc_9', call_id: 'call_9', name: 'list_dir', arguments: '' },
    },
    {
      type: 'response.output_item.done',
      item: { type: 'function_call', id: 'fc_9', call_id: 'call_9', name: 'list_dir', arguments: '{"dir":"src"}' },
    },
    { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } },
  ]

  await withMockedFetch(sseBody(events), async () => {
    const { stream } = await makeModel().doStream(baseOptions)
    const parts = await collectStreamParts(stream)

    expect(parts.filter((part) => part.type === 'tool-call')).toEqual([
      { type: 'tool-call', toolCallId: 'call_9', toolName: 'list_dir', input: '{"dir":"src"}' },
    ])
  })
})

test('doGenerate surfaces tool calls in the generate result', async () => {
  await withMockedFetch(sseBody(parallelToolCallEvents), async () => {
    const result = await makeModel().doGenerate(baseOptions)

    expect(result.content).toEqual([
      { type: 'tool-call', toolCallId: 'call_1', toolName: 'read_file', input: '{"path":"a.txt"}' },
      { type: 'tool-call', toolCallId: 'call_2', toolName: 'write_file', input: '{"file":"b.txt"}' },
    ])
    expect(result.finishReason.unified).toBe('tool-calls')
    expect(result.usage.inputTokens.total).toBe(10)
    expect(result.usage.outputTokens.total).toBe(4)
  })
})

test('doGenerate retains the order of text and function calls', async () => {
  const events = [
    { type: 'response.output_text.delta', delta: 'Checking' },
    { type: 'response.output_text.delta', delta: ' files' },
    ...parallelToolCallEvents,
  ]
  await withMockedFetch(sseBody(events), async () => {
    const result = await makeModel().doGenerate(baseOptions)
    expect(result.content.map(part => part.type)).toEqual(['text', 'tool-call', 'tool-call'])
    expect(result.content[0]).toEqual({ type: 'text', text: 'Checking files' })
  })
})

test('only tool results are replayed as function outputs, including denied executions', () => {
  const body = buildRequestBody('gpt-6.1-terra', {
    prompt: [{ role: 'tool', content: [
      { type: 'tool-approval-response', approvalId: 'approval_1', approved: false },
      {
        type: 'tool-result', toolCallId: 'call_1', toolName: 'write',
        output: { type: 'execution-denied', reason: 'Permission denied' },
      },
    ] }],
  })
  expect(body.input).toEqual([{ type: 'function_call_output', call_id: 'call_1', output: 'Permission denied' }])
})

test('parses SSE streams framed with CRLF blank lines', async () => {
  const events: Array<Record<string, unknown>> = [
    { type: 'response.output_text.delta', delta: 'hello' },
    { type: 'response.output_text.delta', delta: ' world' },
    { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 2 } } },
  ]

  await withMockedFetch(sseBody(events, '\r\n\r\n'), async () => {
    const { stream } = await makeModel().doStream(baseOptions)
    const parts = await collectStreamParts(stream)

    const text = parts
      .filter((part) => part.type === 'text-delta')
      .map((part) => part.delta)
      .join('')
    expect(text).toBe('hello world')
  })
})

test('filterResponseHeaders keeps only safe headers', () => {
  const headers = new Headers({
    'content-type': 'text/event-stream',
    'x-request-id': 'req_123',
    'openai-processing-ms': '42',
    'x-ratelimit-remaining-requests': '99',
    'set-cookie': 'session=secret',
    'cf-ray': 'abc',
  })

  expect(filterResponseHeaders(headers)).toEqual({
    'content-type': 'text/event-stream',
    'x-request-id': 'req_123',
    'openai-processing-ms': '42',
    'x-ratelimit-remaining-requests': '99',
  })
})

test('includes prompt_cache_key when a cache key is provided', () => {
  const body = buildRequestBody('gpt-5.1-codex', {
    ...baseOptions,
    providerOptions: { openai: { promptCacheKey: 'conversation-123' } },
  })

  expect(body.prompt_cache_key).toBe('conversation-123')
})

test('omits prompt_cache_key when no cache key is provided', () => {
  const body = buildRequestBody('gpt-5.1-codex', baseOptions)

  expect(body).not.toHaveProperty('prompt_cache_key')
})

test('reports incomplete responses and disconnected streams separately', async () => {
  for (const [events, reason] of [
    [[{ type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }], 'length'],
    [[{ type: 'response.incomplete', response: { incomplete_details: { reason: 'content_filter' } } }], 'content-filter'],
    [[{ type: 'response.output_text.delta', delta: 'partial' }], 'interrupted'],
  ] as const) {
    await withMockedFetch(sseBody([...events]), async () => {
      const result = await makeModel().doGenerate(baseOptions)
      expect(result.finishReason.unified).toBe(reason)
    })
  }
})

test('maps cached input and reasoning tokens from the responses usage payload', async () => {
  const { extractUsage } = await import('./codex-model')

  expect(
    extractUsage({
      input_tokens: 2620,
      input_tokens_details: { cached_tokens: 2304, cache_write_tokens: 16 },
      output_tokens: 5,
      output_tokens_details: { reasoning_tokens: 2 },
      total_tokens: 2625,
    }),
  ).toEqual({
    inputTokens: { total: 2620, noCache: 300, cacheRead: 2304, cacheWrite: 16 },
    outputTokens: { total: 5, text: 3, reasoning: 2 },
  })

  expect(extractUsage({ input_tokens: 10, output_tokens: 2 }).inputTokens.cacheRead).toBeUndefined()
})

async function codexErrorMessage(status: number, body: string): Promise<string> {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(body, { status })) as unknown as typeof fetch
  try {
    await makeModel().doGenerate(baseOptions)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  } finally {
    globalThis.fetch = originalFetch
  }
}

test('an exhausted ChatGPT plan reports the plan and when it resets', async () => {
  const resetsAt = Math.floor(new Date(2026, 11, 25, 20, 40).getTime() / 1000)
  const error = { type: 'usage_limit_reached', message: 'The usage limit has been reached', plan_type: 'plus', resets_at: resetsAt }

  const rejected = await codexErrorMessage(429, JSON.stringify({ error }))
  expect(rejected).toContain('ChatGPT usage limit reached (plus plan). It resets ')
  expect(rejected).toContain('25')
  expect(rejected).toContain('40')

  // The same limit can also be hit after the stream has opened.
  await withMockedFetch(sseBody([{ type: 'response.failed', response: { status: 'failed', error } }]), async () => {
    await expect(makeModel().doGenerate(baseOptions)).rejects.toThrow(rejected)
  })
})

test('temporary rate limits and unreadable errors are not reported as an exhausted plan', async () => {
  const rateLimited = await codexErrorMessage(429, JSON.stringify({ error: { code: 'rate_limit_exceeded', message: 'Try again in 11s.' } }))
  expect(rateLimited).toBe('ChatGPT is rate limiting requests (429). Try again in 11s.')
  expect(await codexErrorMessage(502, 'bad gateway')).toBe('Codex request failed (502): bad gateway')
})

test('response.failed surfaces the nested provider message', async () => {
  const event = { type: 'response.failed', response: { error: { code: 'context_length_exceeded', message: 'Input too long.' } } }
  await withMockedFetch(sseBody([event]), async () => {
    await expect(makeModel().doGenerate(baseOptions)).rejects.toThrow(/^Input too long\.$/)
  })
})
