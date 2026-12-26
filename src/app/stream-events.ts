/**
 * Stream event types emitted in `--output-format stream-json` (or `--events`) mode.
 * Each event is a single JSON line written to stdout.
 */

export interface StreamEventInit {
  type: 'system'
  subtype: 'init'
  session_id: string
  model: string
  provider: string | null
  cwd: string
  permission_mode: string
  /** Agent the conversation runs as, from `--agent`. */
  agent: string | null
  tools: string[] | null
}

export interface StreamEventUser {
  type: 'user'
  session_id: string
  message: { role: 'user'; content: string }
}

export interface StreamEventDelta {
  type: 'stream_event'
  session_id: string
  message_id: string
  event: { delta: { type: 'text_delta'; text: string } }
}

export interface StreamEventToolUse {
  type: 'tool_use'
  session_id: string
  id: string
  name: string
  input: unknown
}

export interface StreamEventToolResult {
  type: 'tool_result'
  session_id: string
  tool_use_id: string
  is_error: boolean
  content: unknown
}

export interface StreamEventAssistant {
  type: 'assistant'
  session_id: string
  message: { role: 'assistant'; content: Array<{ type: 'text'; text: string }> }
}

export interface StreamEventResult {
  type: 'result'
  session_id: string
  result: string
  is_error: boolean
  error?: string
  duration_ms: number
  num_turns: number
  model: string
  /** US dollars this run cost, agents and searches included. */
  total_cost_usd: number
  /** Whether part of the cost is worked out from list prices. */
  cost_is_estimated: boolean
  usage: { input_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number; output_tokens: number }
}

export type StreamEvent =
  | StreamEventInit
  | StreamEventUser
  | StreamEventDelta
  | StreamEventToolUse
  | StreamEventToolResult
  | StreamEventAssistant
  | StreamEventResult
