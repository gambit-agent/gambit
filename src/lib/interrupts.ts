/** Registers a listener for new messages. Returns a function that removes it. */
export type OnInterrupt = (listener: () => void) => () => void

/**
 * Tells whatever an agent is waiting for that a message has arrived, so the
 * wait can end and the agent can read it. Used for the user's messages to the
 * main conversation and for messages between agents.
 */
export class InterruptSource {
  /** A message arrived since the agent last looked. */
  private unread = false
  private readonly listeners = new Set<() => void>()

  notify(): void {
    this.unread = true
    for (const listener of [...this.listeners]) listener()
  }

  /**
   * The agent has looked. A message it could not take counts as seen, too:
   * otherwise it could never wait for anything again.
   */
  clear(): void {
    this.unread = false
  }

  /** Calls `listener` right away when there is a message the agent has not looked at. */
  on: OnInterrupt = (listener) => {
    this.listeners.add(listener)
    if (this.unread) queueMicrotask(() => this.listeners.has(listener) && listener())
    return () => this.listeners.delete(listener)
  }
}

/** Wait for `work`, or until a message arrives. True in the second case. */
export function isInterrupted(work: Promise<unknown>, onInterrupt: OnInterrupt | undefined): Promise<boolean> {
  if (!onInterrupt) return work.then(() => false, () => false)
  return new Promise((resolve) => {
    const stopListening = onInterrupt(() => {
      stopListening()
      resolve(true)
    })
    const finish = () => {
      stopListening()
      resolve(false)
    }
    work.then(finish, finish)
  })
}
