import type { AtifSubagentTrajectoryRef } from '../trajectory/atif-types'
import type { ImageAttachment } from '../lib/image-attachments'
import type { TodoItem } from '../lib/todos'
import type { ContextBreakdown } from './context-breakdown'

export type ConversationRole = 'system' | 'user' | 'assistant' | 'tool'

export interface SessionRunTag {
  kind: 'goal' | 'swarm' | 'review'
  title: string
}

export interface ConversationMessage {
  id: string
  parentId?: string
  role: ConversationRole
  content: string
  timestamp: string
  hidden?: boolean
  metadata?: {
    toolCallId?: string
    toolName?: string
    toolArgs?: unknown
    toolResult?: unknown
    toolStatus?: 'started' | 'completed' | 'failed' | 'cancelled'
    toolArtifactPath?: string
    /** The model made this call through `useTool`. */
    toolOnDemand?: boolean
    /** ATIF subagent trajectory references attached to a tool result. */
    subagentTrajectoryRefs?: AtifSubagentTrajectoryRef[]
    reasoningStartedAt?: string
    reasoningFinishedAt?: string
    reasoningDurationMs?: number
    /** Provider-reported reasoning usage for this model step, not the visible summary length. */
    reasoningTokens?: number
    /** Display-only reasoning text; excluded from content replayed to the model. */
    reasoningText?: string
    memoryContext?: boolean
    /** Marks a hidden message produced by context compaction. */
    compactionSummary?: boolean
    /** What /context found, to draw it. */
    contextBreakdown?: ContextBreakdown
    /** Output of a command such as /help, shown to the user only. */
    localOutput?: boolean
    /** The todo list as it was when older messages were summarized. */
    todos?: TodoItem[]
    /** Images supplied with a user message. */
    attachments?: ImageAttachment[]
    /** Who sent a user message that the user did not write, such as a loop. */
    sentBy?: string
    /** Marks a user message injected into a turn that was already running. */
    steering?: boolean
    /** Time, permission mode and outside changes when the user sent this message. */
    turnContext?: string
    /** Marks a visible system message reporting a failure the model must also know about. */
    runtimeNotice?: boolean
    /** Marks a runtime notice from a background job: its result, or something it wants to say meanwhile. */
    agentReport?: 'completed' | 'failed' | 'message'
    /** Name of that job. The panel shows it in place of the full report. */
    reportTitle?: string
    /** Display-only label on the user prompt that started a goal or swarm. */
    sessionRun?: SessionRunTag
    /** One-line reason the model gave for this tool call, shown with it. */
    toolPreamble?: string
    /**
     * Id of the assistant message the preamble was taken from. The message is
     * kept in the transcript for replay fidelity; the panel hides it so the
     * text is not shown twice.
     */
    toolPreambleSourceId?: string
  }
}

export interface ConversationToolCall {
  toolCallId: string
  toolId: string
  input: unknown
}

export interface ConversationTurnRecord {
  id: string
  startedAt: string
  finishedAt?: string
  userInput: string
  assistantOutput?: string
  /** Set when the turn was aborted by the user before the model finished. */
  interrupted?: boolean
  /** Model finish reason when the turn ended abnormally (e.g. 'length'). */
  finishReason?: string
}
