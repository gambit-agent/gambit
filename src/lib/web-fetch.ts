import { describeError } from './diagnostics'
import { htmlToText } from './html-to-text'
import { getSite, parseWebUrl } from './web-url'

const TIMEOUT_MS = 30_000
const MAX_BYTES = 5 * 1024 * 1024
const MAX_REDIRECTS = 5
const MAX_ERROR_CHARS = 300

export interface WebPage {
  /** Where the page was in the end. */
  url: string
  title: string
  text: string
  /** Only the start was loaded. */
  isCut: boolean
}

/** The page is on another site, which has to be allowed first. */
export interface WebRedirect {
  redirectsTo: string
}

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; Gambit; +https://github.com/gambit-agent/gambit)',
  // Many documentation sites have a version of each page for agents.
  Accept: 'text/markdown, text/html;q=0.9, application/xhtml+xml;q=0.9, text/plain;q=0.8, */*;q=0.5',
}

/** Load a page as text. Sends no cookies or credentials. */
export async function fetchWebPage(address: URL): Promise<WebPage | WebRedirect> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let url = address
  try {
    for (let redirects = 0; ; redirects += 1) {
      const response = await fetch(url, { headers: HEADERS, redirect: 'manual', signal })
      const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null
      if (!location) return await readPage(url, response)
      await response.body?.cancel()
      const next = parseWebUrl(new URL(location, url).href)
      if (getSite(next) !== getSite(address)) return { redirectsTo: next.href }
      if (redirects >= MAX_REDIRECTS) throw new Error('it redirects too many times.')
      url = next
    }
  } catch (error) {
    const reason = signal.aborted ? `it did not answer within ${TIMEOUT_MS / 1000} seconds.` : describeError(error)
    throw new Error(`Could not load ${url.href}: ${reason}`)
  }
}

async function readPage(url: URL, response: Response): Promise<WebPage> {
  const contentType = response.headers.get('content-type') ?? ''
  const { bytes, isCut } = await readBody(response, MAX_BYTES)
  const type = contentType.split(';')[0]!.trim().toLowerCase()
  if (!isText(type, bytes)) throw new Error(`it is a file of type ${type || 'unknown'}, not text. If you need it, download it with a command.`)
  const source = decodeBody(bytes, contentType)
  const page = /^(?:text\/html|application\/xhtml\+xml)$/.test(type) || (!type && /^\s*<(?:!doctype html|html)/i.test(source))
    ? htmlToText(source, url.href)
    : { title: '', text: source.trim() }
  if (!response.ok) {
    const says = page.text.replace(/\s+/g, ' ').slice(0, MAX_ERROR_CHARS)
    const hint = response.status === 403 || response.status === 429 ? ' The site may not allow programs to read it.' : ''
    throw new Error(`it answered ${response.status}${response.statusText ? ` ${response.statusText}` : ''}.${hint}${says ? ` The page says: "${says}"` : ''}`)
  }
  return { url: url.href, ...page, isCut }
}

async function readBody(response: Response, maxBytes: number): Promise<{ bytes: Uint8Array; isCut: boolean }> {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body?.getReader()
  while (reader && size < maxBytes) {
    const { done, value } = await reader.read()
    if (done) return { bytes: Buffer.concat(chunks), isCut: false }
    chunks.push(value)
    size += value.length
  }
  await reader?.cancel()
  return { bytes: Buffer.concat(chunks).subarray(0, maxBytes), isCut: Boolean(reader) }
}

function isText(type: string, bytes: Uint8Array): boolean {
  if (/^text\/|[/+](?:json|xml|yaml|x-yaml|toml|javascript|typescript|x-ndjson|x-sh|sql|graphql)$/.test(type)) return true
  // Servers that do not know say so in different ways.
  return (!type || type === 'application/octet-stream') && !bytes.subarray(0, 8_192).includes(0)
}

function decodeBody(bytes: Uint8Array, contentType: string): string {
  const declared = /charset=["']?([\w.:-]+)/i
  const label = declared.exec(contentType)?.[1]
    ?? declared.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 2_048)))?.[1]
    ?? 'utf-8'
  try {
    return new TextDecoder(label as Bun.Encoding).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}
