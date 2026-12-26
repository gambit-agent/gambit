import type { ModelMessage } from '@ai-sdk/provider-utils'

import { formatRuntimeNotice, toCoreMessages } from '../lib/messages'
import type { ConversationMessage } from './conversation-types'
import { isGoalMessage } from './goal'

interface KeptTurn {
  model: string
  /** The conversation at the end of the turn. */
  conversation: readonly ConversationMessage[]
  /** The same as the model saw it, with its reasoning. */
  messages: readonly ModelMessage[]
  /** Messages that were added during the turn, but that the model has not seen. */
  unseen: readonly ConversationMessage[]
}

/** Not part of the exchange: these go into the instructions. */
function isInstruction({ role, metadata }: ConversationMessage): boolean {
  return role === 'system' && !metadata?.runtimeNotice && !metadata?.localOutput
}

function isExchanged(message: ConversationMessage): boolean {
  return !isInstruction(message) && !message.metadata?.memoryContext && !message.metadata?.localOutput
}

function convert(messages: readonly ConversationMessage[]): ModelMessage[] {
  return toCoreMessages(messages.map((message) => ({ ...message, timestamp: new Date(message.timestamp) })))
}

function startsWith(messages: readonly ConversationMessage[], start: readonly ConversationMessage[]): boolean {
  // Any change to a message creates a new object.
  return start.every((message, index) => messages[index] === message)
}

/**
 * The transcript has no reasoning in a form a model accepts back. This keeps
 * the last turn exactly as it was sent, so that the next one can go on from
 * there: the model still has its earlier thoughts, and the prompt cache holds.
 * When the conversation was compacted, rewound, resumed or moved to another
 * model since, the history is built from the transcript instead.
 */
export class ExactHistory {
  private kept: KeptTurn | null = null

  /** What to send for the next turn. The kept turn is used up, in case the provider rejects it. */
  build(model: string, systemPrompt: string, conversation: readonly ConversationMessage[]): ModelMessage[] {
    const { kept } = this
    this.kept = null
    const exchanged = conversation.filter(isExchanged)
    return [
      { role: 'system', content: systemPrompt },
      ...convert(conversation.filter((message) => isInstruction(message) && !isGoalMessage(message))),
      ...(kept?.model === model && startsWith(exchanged, kept.conversation)
        ? [...kept.messages, ...convert([...kept.unseen, ...exchanged.slice(kept.conversation.length)])]
        : convert(exchanged)),
    ]
  }

  /** Characters of reasoning the next request brings along. */
  countReasoning(conversation: readonly ConversationMessage[]): number {
    const { kept } = this
    if (!kept || !startsWith(conversation.filter(isExchanged), kept.conversation)) return 0
    return kept.messages.reduce((sum, { role, content }) =>
      sum + (role === 'assistant' && typeof content !== 'string'
        ? content.reduce((part, entry) => part + (entry.type === 'reasoning' ? entry.text.length : 0), 0)
        : 0), 0)
  }

  keep(turn: {
    model: string
    before: readonly ConversationMessage[]
    after: readonly ConversationMessage[]
    messages: readonly ModelMessage[]
    /** Messages the model wrote itself in this turn. */
    replyIds: ReadonlySet<string>
  }): void {
    const { model, before, after, messages, replyIds } = turn
    // Another conversation was opened meanwhile.
    if (!startsWith(after, before)) return
    const received = new Set(messages.flatMap(({ role, content }) => (role === 'user' && typeof content === 'string' ? [content] : [])))
    this.kept = {
      model,
      messages,
      conversation: after.filter(isExchanged),
      unseen: after.slice(before.length).filter((message) =>
        isExchanged(message)
        && message.role !== 'tool'
        && !message.metadata?.steering
        && !replyIds.has(message.id)
        && !received.has(formatRuntimeNotice(message.content))),
    }
  }
}
