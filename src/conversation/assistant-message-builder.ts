import { generateId } from '../lib/id'
import { ConversationStore } from './conversation-store'

export interface ClosedAssistantSegment {
  id: string
  /** Streamed text only, without any reasoning prefix added for display. */
  text: string
  hasVisibleReasoning: boolean
}

const STREAM_FLUSH_INTERVAL_MS = 100
const STREAM_FLUSH_CHAR_DELTA = 512

export class AssistantMessageBuilder {
  private streamedText = ''
  private reasoning = ''
  private reasoningStartedAt: Date | null = null
  private reasoningFinishedAt: Date | null = null
  private currentReasoningTokens: number | undefined
  private closedSummaryId: string | null = null
  private currentAssistantId: string | null = null
  private currentText = ''
  private currentReasoning = ''
  private segmentAdded = false
  private lastFlushedContent = ''
  private lastFlushAt = 0
  private readonly turnAssistantIds = new Set<string>()

  constructor(
    private readonly store: ConversationStore,
    private readonly showReasoning: boolean,
  ) {}

  get streamedTextLength(): number {
    return this.streamedText.length
  }

  async appendReasoning(text: string): Promise<void> {
    this.markReasoningStarted()
    this.reasoning += text
    this.currentReasoning += text
    if (this.showReasoning) {
      await this.flushCurrentAssistantMessage()
    }
  }

  async appendText(text: string): Promise<void> {
    this.markReasoningFinished()
    this.streamedText += text
    this.currentText += text
    await this.flushCurrentAssistantMessage()
  }

  /**
   * Close the current assistant segment and start a fresh one. Returns the
   * segment that was closed, so the caller can attach it to whatever comes
   * next (a tool call reads it as that call's preamble).
   *
   * `hasVisibleReasoning` reports whether the segment's stored content also
   * carries rendered reasoning: such a segment must stay on screen in its own
   * right and cannot be folded into a tool line.
   */
  async startNextSegment(): Promise<ClosedAssistantSegment | null> {
    this.markReasoningFinished()
    await this.flushCurrentAssistantMessage({ force: true })
    const closed: ClosedAssistantSegment | null = this.segmentAdded && this.currentAssistantId
      ? {
          id: this.currentAssistantId,
          text: this.currentText,
          hasVisibleReasoning: this.showReasoning && this.currentReasoning.trim().length > 0,
        }
      : null
    if (closed?.hasVisibleReasoning) this.closedSummaryId = closed.id
    this.currentAssistantId = null
    this.currentText = ''
    this.currentReasoning = ''
    this.reasoningStartedAt = null
    this.reasoningFinishedAt = null
    this.currentReasoningTokens = undefined
    this.segmentAdded = false
    this.lastFlushedContent = ''
    this.lastFlushAt = 0
    return closed
  }

  // The SDK reports usage after tool calls have already closed their
  // assistant segment. Associate the count once, even for parallel calls.
  finishStep(reasoningTokens: number | undefined): void {
    const closedId = this.closedSummaryId
    this.closedSummaryId = null
    if (!this.showReasoning || reasoningTokens === undefined) return
    if (this.currentReasoning.trim()) {
      this.currentReasoningTokens = reasoningTokens
    } else if (closedId) {
      const message = this.store.getSnapshot().messages.find((item) => item.id === closedId)
      if (message) this.store.updateMessage(closedId, { metadata: { ...message.metadata, reasoningTokens } })
    }
  }

  async finish(finalText: string): Promise<string> {
    this.markReasoningFinished()
    const finalContent = this.composeContent(this.reasoning, finalText)

    if (!this.streamedText.trim() && finalText) {
      this.currentText = finalText
      await this.flushCurrentAssistantMessage({ force: true })
    } else {
      await this.flushCurrentAssistantMessage({ force: true })
    }

    if (this.turnAssistantIds.size === 0 && finalContent) {
      const assistantId = generateId()
      this.turnAssistantIds.add(assistantId)
      await this.store.pushMessage(
        {
          id: assistantId,
          role: 'assistant',
          content: finalContent,
          timestamp: new Date().toISOString(),
          metadata: this.buildReasoningMetadata(this.reasoning),
        },
        { persist: false },
      )
    }

    return finalContent
  }

  removeTurnMessages(): void {
    for (const assistantId of this.turnAssistantIds) {
      this.store.removeMessage(assistantId)
    }
  }

  private composeContent(reasoning: string, text: string): string {
    if (!this.showReasoning || !reasoning.trim()) {
      return text
    }
    return `Reasoning:\n${reasoning.trim()}\n\n${text}`
  }

  private markReasoningStarted(): void {
    if (!this.reasoningStartedAt) {
      this.reasoningStartedAt = new Date()
    }
  }

  private markReasoningFinished(): void {
    if (this.reasoningStartedAt && !this.reasoningFinishedAt) {
      this.reasoningFinishedAt = new Date()
    }
  }

  private buildReasoningMetadata(reasoningText: string): {
    reasoningStartedAt?: string
    reasoningFinishedAt?: string
    reasoningDurationMs?: number
    reasoningTokens?: number
    reasoningText?: string
  } | undefined {
    if (!this.showReasoning || !this.reasoningStartedAt) {
      return undefined
    }

    const finishedAt = this.reasoningFinishedAt ?? new Date()
    return {
      reasoningStartedAt: this.reasoningStartedAt.toISOString(),
      reasoningFinishedAt: this.reasoningFinishedAt?.toISOString(),
      reasoningDurationMs: Math.max(0, finishedAt.getTime() - this.reasoningStartedAt.getTime()),
      reasoningTokens: this.currentReasoningTokens,
      // Reasoning is display-only: keeping it in metadata lets replay strip it
      // from the assistant content sent back to the model.
      ...(reasoningText.trim() ? { reasoningText: reasoningText.trim() } : {}),
    }
  }

  private composeCurrentContent(): string {
    return this.composeContent(this.currentReasoning, this.currentText)
  }

  private async flushCurrentAssistantMessage(options: { force?: boolean } = {}): Promise<void> {
    // Check an upper bound before composing/flattening the growing strings on
    // every token. The exact check below still controls when a flush happens.
    const maxContentLength = this.currentText.length
      + (this.showReasoning ? this.currentReasoning.length + 'Reasoning:\n'.length + 2 : 0)
    if (!options.force && !this.shouldFlush(maxContentLength)) {
      return
    }
    const content = this.composeCurrentContent()
    if (!content.trim()) {
      return
    }
    if (!options.force && !this.shouldFlush(content.length)) {
      return
    }

    if (!this.currentAssistantId) {
      this.currentAssistantId = generateId()
    }

    if (!this.segmentAdded) {
      this.segmentAdded = true
      this.turnAssistantIds.add(this.currentAssistantId)
      await this.store.pushMessage(
        {
          id: this.currentAssistantId,
          role: 'assistant',
          content,
          timestamp: new Date().toISOString(),
          metadata: this.buildReasoningMetadata(this.currentReasoning),
        },
        { persist: false },
      )
      this.lastFlushedContent = content
      this.lastFlushAt = Date.now()
      return
    }

    this.store.updateMessage(this.currentAssistantId, {
      content,
      metadata: this.buildReasoningMetadata(this.currentReasoning),
    })
    this.lastFlushedContent = content
    this.lastFlushAt = Date.now()
  }

  private shouldFlush(contentLength: number): boolean {
    if (!this.segmentAdded) {
      return true
    }
    if (contentLength - this.lastFlushedContent.length >= STREAM_FLUSH_CHAR_DELTA) {
      return true
    }
    return Date.now() - this.lastFlushAt >= STREAM_FLUSH_INTERVAL_MS
  }
}
