import type { Bytes } from './update-blocks'

/** Without a single byte for this long, the connection counts as lost. */
const STALL_MS = 20_000
/** Attempts in a row that bring nothing new. */
const RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000]

/** An answer that trying again would not change. */
export class DownloadError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
  }
}

export interface DownloadOptions {
  /** Only this part of the file. */
  range?: { start: number; length: number }
  /** Called with the size of the download once it is known. */
  onStart?: (total: number) => void
  onBytes?: (received: number) => void
  stallMs?: number
  retryDelaysMs?: readonly number[]
}

/** Download a file. Goes on where it was when the connection drops or stalls. */
export async function download(url: string, options: DownloadOptions = {}): Promise<Bytes> {
  const { range, onStart, onBytes, stallMs = STALL_MS, retryDelaysMs = RETRY_DELAYS_MS } = options
  const start = range?.start ?? 0
  const chunks: Uint8Array[] = []
  let received = 0
  let total = range?.length

  for (let failures = 0; ;) {
    const before = received
    const stalled = new AbortController()
    const giveUp = () => stalled.abort(new Error(`nothing arrived for ${Math.round(stallMs / 1_000)} seconds`))
    let timer = setTimeout(giveUp, stallMs)
    try {
      const isPartial = range !== undefined || received > 0
      const end = total === undefined ? '' : start + total - 1
      const response = await fetch(url, {
        signal: stalled.signal,
        headers: isPartial ? { Range: `bytes=${start + received}-${end}` } : {},
      })
      // Busy servers and rate limits pass.
      if (response.status >= 500 || response.status === 429) throw new Error(`the server answered ${response.status}`)
      if (!response.ok || !response.body) throw new DownloadError(`the server answered ${response.status} for ${url}`, response.status)
      if (isPartial && response.status !== 206) throw new DownloadError(`the server cannot send a part of ${url}`, response.status)
      if (total === undefined) {
        const size = Number(response.headers.get('content-length'))
        if (size > 0) onStart?.(total = size)
      }
      for await (const chunk of response.body) {
        clearTimeout(timer)
        timer = setTimeout(giveUp, stallMs)
        chunks.push(chunk)
        received += chunk.byteLength
        onBytes?.(received)
      }
      if (total !== undefined && received < total) throw new Error('the connection was lost')
      return new Uint8Array(Buffer.concat(chunks))
    } catch (error) {
      if (error instanceof DownloadError) throw error
      if (received > before) failures = 0
      const delay = retryDelaysMs[failures++]
      if (delay === undefined) {
        const reason = stalled.signal.aborted ? stalled.signal.reason : error
        throw new Error(`Could not download ${url}: ${reason instanceof Error ? reason.message : String(reason)}`)
      }
      await Bun.sleep(delay)
    } finally {
      clearTimeout(timer)
    }
  }
}
