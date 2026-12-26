/** Read an address the model gave. Throws what to do about a wrong one. */
export function parseWebUrl(text: string): URL {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    throw new Error(`"${text}" is not a full address. It must start with https:// or http://.`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`Only https:// and http:// addresses can be loaded, not ${url.protocol}//.`)
  }
  // Also a way to make an address look like another site: https://github.com@example.com
  if (url.username || url.password) throw new Error('Addresses with a user name or password are not loaded.')
  url.hash = ''
  return url
}

function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '')
}

/** Name of a site, with its port if that is not the usual one. */
export function getSite(url: URL): string {
  return `${normalizeHost(url.hostname)}${url.port ? `:${url.port}` : ''}`
}

interface SitePattern {
  subdomainsOnly: boolean
  host: string
  port: string
}

/** `docs.python.org`, `*.python.org` or `localhost:3000`, also as `domain:docs.python.org`. */
export function parseSitePattern(text: string): SitePattern | null {
  const [, wildcard, name = '', port = ''] = /^(?:domain:)?(\*\.)?([^\s:/*?#@[\]]+)(?::(\d{1,5}))?$/i.exec(text.trim()) ?? []
  if (!name) return null
  try {
    return { subdomainsOnly: Boolean(wildcard), host: normalizeHost(new URL(`http://${name}`).hostname), port }
  } catch {
    return null
  }
}

/** With `loose`, a site also stands for everything below it. */
export function matchesSite(pattern: string, url: URL, loose: boolean): boolean {
  const site = parseSitePattern(pattern)
  if (!site) return false
  if (site.port && site.port !== (url.port || (url.protocol === 'https:' ? '443' : '80'))) return false
  const host = normalizeHost(url.hostname)
  return host.endsWith(`.${site.host}`) ? loose || site.subdomainsOnly : host === site.host && (loose || !site.subdomainsOnly)
}
