/** Turns a web page into text with light Markdown, leaving out what is not content. */

const VOID_ELEMENTS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
const SKIPPED_ELEMENTS = new Set(['head', 'script', 'style', 'noscript', 'template', 'svg', 'math', 'iframe', 'nav', 'select', 'dialog'])
/** Newlines around an element. */
const BLOCK_ELEMENTS: Readonly<Record<string, 1 | 2>> = {
  p: 2, table: 2, blockquote: 2, ul: 1, ol: 1, dl: 2, figure: 2, section: 2, article: 2, header: 2, footer: 2, main: 2, aside: 2, details: 2,
  div: 1, dt: 1, dd: 1, figcaption: 1, summary: 1, address: 1, fieldset: 1, form: 1, caption: 1, option: 1,
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '', zwnj: '', zwj: '',
  copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›', bull: '•', middot: '·', para: '¶', sect: '§', dagger: '†', deg: '°', plusmn: '±', times: '×',
  divide: '÷', minus: '−', ne: '≠', le: '≤', ge: '≥', asymp: '≈', infin: '∞', larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔', rArr: '⇒',
  euro: '€', pound: '£', yen: '¥', cent: '¢', frac12: '½', frac14: '¼', sup1: '¹', sup2: '²', sup3: '³', micro: 'µ', check: '✓', cross: '✗',
  szlig: 'ß', aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ', oslash: 'ø', Oslash: 'Ø', iexcl: '¡', iquest: '¿', ordf: 'ª', ordm: 'º',
  lbrace: '{', rbrace: '}', lcub: '{', rcub: '}', lbrack: '[', rbrack: ']', lpar: '(', rpar: ')', num: '#', ast: '*', colon: ':', comma: ',',
  period: '.', sol: '/', bsol: '\\', lowbar: '_', grave: '`', vert: '|', equals: '=', plus: '+', excl: '!', quest: '?', semi: ';', NewLine: '\n', Tab: '\t',
}
const ACCENTS: Readonly<Record<string, string>> = {
  grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', ring: '\u030a', caron: '\u030c', cedil: '\u0327',
}

export function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|([a-z][a-z\d]{1,30}));/gi, (whole, hex: string, decimal: string, name: string) => {
    if (name) {
      if (Object.hasOwn(NAMED_ENTITIES, name)) return NAMED_ENTITIES[name]!
      const [, letter = '', accent = ''] = /^([a-z])([a-z]+)$/i.exec(name) ?? []
      return Object.hasOwn(ACCENTS, accent) ? `${letter}${ACCENTS[accent]}`.normalize('NFC') : whole
    }
    const code = hex ? Number.parseInt(hex, 16) : Number(decimal)
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

/** Collects text and decides about the space between its pieces. */
class TextWriter {
  readonly parts: string[] = []
  private newlines = 0
  private space = false
  /** Right after a marker such as `- `, where neither a space nor a new line belongs. */
  private atStart = true

  /** Separate what comes next by at least this many newlines. */
  break(newlines: number): void {
    this.newlines = Math.max(this.newlines, newlines)
  }

  /** Write the space in front of the next piece. Returns where that piece starts. */
  open(): number {
    if (!this.atStart && this.newlines > 0) this.parts.push('\n'.repeat(this.newlines))
    else if (!this.atStart && this.space) this.parts.push(' ')
    this.newlines = 0
    this.space = false
    return this.parts.length
  }

  write(text: string): void {
    this.open()
    this.parts.push(text)
    this.atStart = false
  }

  /** Start a line with a marker. With `isNext`, it directly follows the line before. */
  marker(text: string, newlines: number, isNext = false): number {
    if (this.parts.length > 0) this.atStart = false
    if (isNext) this.newlines = newlines
    else this.break(newlines)
    const start = this.open()
    this.parts.push(text)
    this.atStart = true
    return start
  }

  /** The next cell of a table row. */
  cell(): void {
    this.newlines = 0
    this.space = false
    this.parts.push(' | ')
    this.atStart = true
  }

  words(text: string): void {
    const collapsed = text.replace(/\s+/g, ' ')
    if (collapsed.startsWith(' ')) this.space = true
    if (!collapsed.trim()) return
    this.write(collapsed.trim())
    this.space = collapsed.endsWith(' ')
  }

  /** What was written since `start`, taken out again. */
  take(start: number): string {
    return this.parts.splice(start).join('')
  }
}

function toAbsolute(href: string, base: string): string | null {
  try {
    const url = new URL(decodeEntities(href), base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

function convert(html: string, baseUrl: string, only: 'main' | 'article' | null): { title: string; text: string } {
  const writer = new TextWriter()
  let title = ''
  let skipped = 0
  let inside = 0
  let preformatted = 0
  let inTitle = false
  let buffered = ''
  const lists: Array<{ ordered: boolean; count: number }> = []
  const rows: number[] = []

  const isShown = () => skipped === 0 && (only === null || inside > 0)

  new HTMLRewriter().on('*', {
    element(element) {
      const tag = element.tagName.toLowerCase()
      if (VOID_ELEMENTS.has(tag)) {
        if (!isShown()) return
        if (tag === 'br') preformatted ? writer.parts.push('\n') : writer.break(1)
        if (tag === 'hr') {
          writer.break(2)
          writer.write('---')
          writer.break(2)
        }
        const alt = tag === 'img' ? element.getAttribute('alt')?.trim() : ''
        if (alt) writer.words(`[image: ${decodeEntities(alt)}]`)
        return
      }
      if (tag === 'title' && !title) {
        inTitle = true
        element.onEndTag(() => { inTitle = false })
        return
      }
      if (SKIPPED_ELEMENTS.has(tag) || element.getAttribute('aria-hidden') === 'true') {
        skipped += 1
        element.onEndTag(() => { skipped -= 1 })
        return
      }
      if (only && (tag === only || (only === 'main' && element.getAttribute('role') === 'main'))) {
        inside += 1
        element.onEndTag(() => { inside -= 1 })
        return
      }
      if (!isShown()) return

      const block = BLOCK_ELEMENTS[tag]
      if (block) {
        const newlines = preformatted ? 1 : block
        writer.break(newlines)
        if (tag === 'ul' || tag === 'ol') lists.push({ ordered: tag === 'ol', count: 0 })
        element.onEndTag(() => {
          if (tag === 'ul' || tag === 'ol') lists.pop()
          writer.break(tag === 'ul' || tag === 'ol' ? (lists.length > 0 ? 1 : 2) : newlines)
        })
        return
      }

      const heading = /^h([1-6])$/.exec(tag)
      if (heading) {
        const start = writer.marker(`${'#'.repeat(Number(heading[1]))} `, 2)
        element.onEndTag(() => {
          const content = writer.take(start)
          if (/[^#\s]/.test(content)) writer.parts.push(content.replace(/\s+/g, ' ').trim())
          writer.break(2)
        })
      } else if (tag === 'li') {
        const list = lists.at(-1)
        if (list) list.count += 1
        writer.marker(`${'  '.repeat(Math.max(0, lists.length - 1))}${list?.ordered ? `${list.count}.` : '-'} `, 1, (list?.count ?? 0) > 1)
        element.onEndTag(() => writer.break(1))
      } else if (tag === 'tr') {
        writer.break(1)
        rows.push(0)
        element.onEndTag(() => {
          rows.pop()
          writer.break(1)
        })
      } else if (tag === 'td' || tag === 'th') {
        const cells = rows.length > 0 ? rows[rows.length - 1]! : 0
        if (cells > 0) writer.cell()
        if (rows.length > 0) rows[rows.length - 1] = cells + 1
      } else if (tag === 'pre') {
        writer.break(2)
        const start = writer.open()
        preformatted += 1
        element.onEndTag(() => {
          preformatted -= 1
          const code = writer.take(start).replace(/^\n+|\s+$/g, '')
          if (code) writer.write(`\`\`\`\n${code}\n\`\`\``)
          writer.break(2)
        })
      } else if (tag === 'code' && !preformatted) {
        const start = writer.open()
        element.onEndTag(() => {
          const code = writer.take(start).trim()
          if (code) writer.write(`\`${code}\``)
        })
      } else if (tag === 'a' && !preformatted) {
        const href = element.getAttribute('href')?.trim() ?? ''
        const start = writer.open()
        element.onEndTag(() => {
          const label = writer.take(start).trim()
          // Marks next to headings that link to the heading itself.
          if (!label || (href.startsWith('#') && label.length === 1)) return
          const url = href && !href.startsWith('#') ? toAbsolute(href, baseUrl) : null
          if (!url || url === label) writer.write(label)
          else writer.write(label.includes('\n') ? `${label}\n(${url})` : `[${label}](${url})`)
        })
      }
    },
  }).onDocument({
    // Text outside of any element counts, too.
    text(chunk) {
      buffered += chunk.text
      if (!chunk.lastInTextNode) return
      const text = decodeEntities(buffered)
      buffered = ''
      if (inTitle) title += text
      else if (!isShown()) return
      else if (preformatted) writer.write(text)
      else writer.words(text)
    },
  }).transform(html)

  return {
    title: title.replace(/\s+/g, ' ').trim(),
    text: writer.parts.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
  }
}

/** Less than this is not what the page is about, but for example an empty frame. */
const MIN_CONTENT_CHARS = 200

export function htmlToText(html: string, baseUrl: string): { title: string; text: string } {
  const only = /<main[\s>]|\brole=["']?main\b/i.test(html)
    ? 'main'
    : html.match(/<article[\s>]/gi)?.length === 1 ? 'article' : null
  if (only) {
    const content = convert(html, baseUrl, only)
    if (content.text.length >= MIN_CONTENT_CHARS) return content
  }
  return convert(html, baseUrl, null)
}
