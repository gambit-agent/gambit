import { isInterrupted, type OnInterrupt } from './interrupts'

const MAX_AGE_MS = 15 * 60_000
const MAX_ENTRIES = 30

interface Entry<T> {
  work: Promise<T>
  startedAt: number
  isDone: boolean
  /** Someone has received the result. */
  isDelivered: boolean
}

/**
 * Work that goes on when whoever waits for it has to leave, so that asking
 * again gets the result instead of starting over.
 */
export class SharedWork<T> {
  private readonly entries = new Map<string, Entry<T>>()

  /** The result, or null when a message arrived first. */
  async get(
    key: string,
    start: () => Promise<T>,
    options: {
      /** Also accept a result that was delivered before. */
      reuse: boolean
      signal?: AbortSignal
      onInterrupt?: OnInterrupt
    },
  ): Promise<T | null> {
    const entry = this.find(key, options.reuse) ?? this.start(key, start)
    const { signal } = options
    signal?.throwIfAborted()
    let stopListening = () => {}
    const aborted = new Promise<never>((_resolve, reject) => {
      const onAbort = () => reject(signal?.reason)
      signal?.addEventListener('abort', onAbort, { once: true })
      stopListening = () => signal?.removeEventListener('abort', onAbort)
    })
    try {
      const interrupted = await Promise.race([isInterrupted(entry.work, options.onInterrupt), aborted])
      if (interrupted && !entry.isDone) return null
      const result = await entry.work
      entry.isDelivered = true
      return result
    } finally {
      stopListening()
    }
  }

  private find(key: string, reuse: boolean): Entry<T> | null {
    const entry = this.entries.get(key)
    if (!entry || Date.now() - entry.startedAt > MAX_AGE_MS || (entry.isDelivered && !reuse)) return null
    return entry
  }

  private start(key: string, start: () => Promise<T>): Entry<T> {
    const entry: Entry<T> = { work: start(), startedAt: Date.now(), isDone: false, isDelivered: false }
    this.entries.delete(key)
    this.entries.set(key, entry)
    if (this.entries.size > MAX_ENTRIES) this.entries.delete(this.entries.keys().next().value!)
    entry.work.then(
      () => { entry.isDone = true },
      () => {
        entry.isDone = true
        if (this.entries.get(key) === entry) this.entries.delete(key)
      },
    )
    return entry
  }
}
