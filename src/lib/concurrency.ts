/** FIFO admission with abortable waiters. A released slot goes directly to the next caller. */
export function createLimiter(limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new RangeError('Concurrency must be a positive integer')
  const queue = new Set<() => void>()
  let available = limit
  return async function limitConcurrency<T>(
    work: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted()
    if (available > 0) {
      available--
    } else {
      await new Promise<void>((resolve, reject) => {
        const admit = () => {
          signal?.removeEventListener('abort', cancel)
          resolve()
        }
        const cancel = () => {
          queue.delete(admit)
          reject(signal?.reason)
        }
        queue.add(admit)
        signal?.addEventListener('abort', cancel, { once: true })
      })
    }
    try {
      signal?.throwIfAborted()
      return await work()
    } finally {
      const next = queue.values().next().value
      if (next) {
        queue.delete(next)
        next()
      } else {
        available++
      }
    }
  }
}
