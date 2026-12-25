export interface CatalogCache<T> {
  /**
   * Return the catalog, reusing a recent scan. Pass `fresh` when the content is
   * about to be executed or activated: a file written moments ago must win over
   * the cached copy used for listings and autocomplete.
   */
  load(options?: { fresh?: boolean }): Promise<T[]>
  /** Drop the cached catalog so the next `load()` rescans. */
  invalidate(): void
}

export interface CatalogCacheOptions<T> {
  /** Identifies what is scanned; a different key is never served from cache. */
  key: () => string
  scan: () => Promise<T[]>
  ttlMs: number
}

/**
 * Short-lived cache for definitions discovered on disk (skills, slash
 * commands). Concurrent loads share one scan, and callers get their own array.
 */
export function createCatalogCache<T>({ key, scan, ttlMs }: CatalogCacheOptions<T>): CatalogCache<T> {
  let cached: { key: string; items: T[]; expiresAt: number } | null = null
  let pending: { key: string; promise: Promise<T[]> } | null = null

  const invalidate = (): void => {
    cached = null
    pending = null
  }

  return {
    invalidate,
    async load(options = {}) {
      if (options.fresh) {
        invalidate()
      }

      const currentKey = key()
      if (cached?.key === currentKey && cached.expiresAt > Date.now()) {
        return [...cached.items]
      }
      if (pending?.key === currentKey) {
        return [...(await pending.promise)]
      }

      const promise = scan()
      pending = { key: currentKey, promise }
      try {
        const items = await promise
        // An invalidation during the scan replaced `pending`, so this result
        // may predate the change that caused it and must not be published.
        if (pending?.promise === promise) {
          cached = { key: currentKey, items, expiresAt: Date.now() + ttlMs }
        }
        return [...items]
      } finally {
        if (pending?.promise === promise) {
          pending = null
        }
      }
    },
  }
}
