import { stat } from 'node:fs/promises'

import type { ConversationMessage } from '../conversation/conversation-types'
import { formatToolEvent } from '../lib/toolSummaries'
import { isRecord, readRawJsonlEntries } from '../session/jsonl'
import { USER_MESSAGE_HEADING } from '../tasks/agent-task-runner'
import { isTerminalTaskStatus } from '../tasks/task-runtime'
import type { TaskRecord } from '../tasks/task-types'
import type { ToolEventStatus } from '../types/tools'

type TranscriptTask = Pick<TaskRecord, 'id' | 'createdAt' | 'status'>

const utf8Decoder = new TextDecoder()

function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

class Transcript {
  private readonly messages: ConversationMessage[] = []
  private readonly calls = new Map<string, number>()
  private readonly fallbackTime: string

  constructor(private readonly task: TranscriptTask) {
    this.fallbackTime = validTimestamp(task.createdAt) ? task.createdAt : new Date(0).toISOString()
  }

  append(entry: unknown): void {
    // Transcripts write the system prompt as `{ type: 'system' }` with no role,
    // so both keys have to be checked here rather than relying on the switch.
    if (!isRecord(entry) || entry.role === 'system' || entry.type === 'system') return
    const { type, content } = entry
    const id = `${this.task.id}:${this.messages.length}`
    const timestamp = validTimestamp(entry.timestamp) ? entry.timestamp : this.fallbackTime
    if (type === 'user' || type === 'assistant' || type === 'reasoning') {
      if (typeof content !== 'string' || !content.trim()) return
      if (type === 'reasoning') {
        // The panel needs the entire prefix in metadata to hide multi-paragraph thoughts.
        const reasoningText = content.trim()
        this.messages.push({ id, timestamp, role: 'assistant', content: `Reasoning:\n${reasoningText}`, metadata: { reasoningText } })
      } else {
        this.messages.push({ id, timestamp, role: type, content: content.replace(`${USER_MESSAGE_HEADING}\n\n`, '') })
      }
      return
    }

    let toolStatus: ToolEventStatus
    let toolResult: unknown
    switch (type) {
      case 'tool-call':
        toolStatus = 'started'
        break
      case 'tool-result':
        toolStatus = 'completed'
        toolResult = entry.output
        break
      case 'tool-error':
        toolStatus = 'failed'
        toolResult = typeof entry.error === 'string' ? `Error: ${entry.error}` : 'Failed'
        break
      case 'tool-cancelled':
        toolStatus = 'cancelled'
        toolResult = 'Cancelled'
        break
      default:
        return
    }

    const toolCallId = typeof entry.toolCallId === 'string' ? entry.toolCallId : undefined
    let index = toolCallId ? this.calls.get(toolCallId) : undefined
    // Providers do not always supply an id; the result still belongs to the
    // call above it, or it would leave a spinner behind forever.
    if (index === undefined && type !== 'tool-call') index = this.findUnpairedCall()
    index ??= this.messages.length
    const call = this.messages[index]
    if (call && type === 'tool-call') return
    const toolName = call?.metadata?.toolName ?? (typeof entry.toolName === 'string' ? entry.toolName : 'unknown')
    const toolArgs = call?.metadata?.toolArgs ?? entry.input ?? {}
    if (toolCallId) this.calls.set(toolCallId, index)
    this.messages[index] = {
      id: call?.id ?? id,
      timestamp: call?.timestamp ?? timestamp,
      role: 'tool',
      content: formatToolEvent({ toolName, toolCallId, args: toolArgs, status: toolStatus, result: toolResult }),
      metadata: { toolCallId, toolName, toolArgs, toolStatus, toolResult },
    }
  }

  /** Index of the newest call that is still running and carries no id to match on. */
  private findUnpairedCall(): number | undefined {
    for (let index = this.messages.length - 1; index >= 0; index -= 1) {
      const metadata = this.messages[index]?.metadata
      if (metadata?.toolStatus === 'started' && !metadata.toolCallId) return index
    }
    return undefined
  }

  snapshot(): ConversationMessage[] {
    if (!isTerminalTaskStatus(this.task.status)) return this.messages.slice()
    // Interrupted runs can end without writing cancellation records.
    return this.messages.map((message) => {
      if (message.metadata?.toolStatus !== 'started') return message
      const cancelled = this.task.status === 'cancelled'
      const toolResult = cancelled ? 'Cancelled' : 'No tool result recorded'
      return {
        ...message,
        content: `${message.content}\n${toolResult}`,
        metadata: { ...message.metadata, toolStatus: cancelled ? 'cancelled' : 'failed', toolResult },
      }
    })
  }
}

/** One sequential reader per selection. Active transcripts are append-only. */
export function createAgentTranscriptReader(task: TranscriptTask, path: string): () => Promise<ConversationMessage[]> {
  if (isTerminalTaskStatus(task.status)) {
    return async () => {
      const transcript = new Transcript(task)
      for (const entry of await readRawJsonlEntries(path)) transcript.append(entry)
      return transcript.snapshot()
    }
  }

  let transcript = new Transcript(task)
  let previous: { ino: number; size: number; mtimeMs: number } | undefined
  let offset = 0
  let messages: ConversationMessage[] = []
  return async () => {
    const file = await stat(path)
    if (previous && file.ino === previous.ino && file.size === previous.size && file.mtimeMs === previous.mtimeMs) {
      return messages
    }
    // A rewritten file can keep its inode and grow past the old size; a timestamp
    // that moves backwards is the only remaining signal that the content changed.
    const reset = previous && (file.ino !== previous.ino || file.size <= previous.size || file.mtimeMs < previous.mtimeMs)
    const start = reset ? 0 : offset
    const bytes = await Bun.file(path).slice(start, file.size).bytes()
    if (bytes.length !== file.size - start) return messages
    if (reset) transcript = new Transcript(task)

    // Only advance through complete lines, including when a write splits a UTF-8 character.
    const length = bytes.lastIndexOf(10) + 1
    if (length) {
      for (const line of utf8Decoder.decode(bytes.subarray(0, length)).split('\n')) {
        if (!line.trim()) continue
        try {
          transcript.append(JSON.parse(line))
        } catch {
          // Skip a malformed record without losing subsequent events.
        }
      }
    }
    previous = file
    offset = start + length
    if (reset || length) messages = transcript.snapshot()
    return messages
  }
}
