import { InterruptSource } from '../lib/interrupts'

/**
 * Messages for an agent that is still working. It reads them between steps.
 *
 * Closing is atomic with finding the mailbox empty: a message is either read
 * by the agent or refused, never accepted and then lost because the agent was
 * just finishing.
 */
export class AgentMailbox {
  private messages: string[] = []
  private open = true
  private readonly interrupts = new InterruptSource()

  /** Hears about every message that was accepted. */
  onPost?: () => void

  /** For the agent's tools, so that it hears a message while it waits for something. */
  readonly onInterrupt = this.interrupts.on

  /**
   * False when the agent no longer reads messages. An `urgent` one ends what
   * the agent is waiting for; others are read when it gets to them.
   */
  post(message: string, { urgent = false }: { urgent?: boolean } = {}): boolean {
    if (this.open) {
      this.messages.push(message)
      if (urgent) this.interrupts.notify()
      this.onPost?.()
    }
    return this.open
  }

  take(): string[] {
    this.interrupts.clear()
    return this.messages.splice(0)
  }

  /** Take what is left, or close when there is nothing. */
  takeOrClose(): string[] {
    const messages = this.take()
    if (messages.length === 0) this.open = false
    return messages
  }

  close(): void {
    this.open = false
  }
}
