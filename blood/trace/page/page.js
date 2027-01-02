// The page of `gambit trace`. What was recorded is data: it is only ever put on the page as text, with
// `textContent` or as a text node, never as HTML, a link or an address.
"use strict"

const PART = "\u0001part"
const KINDS = [["tools", "Tools"], ["prompt", "Prompt"], ["docs", "Project docs and memories"], ["messages", "Messages"], ["results", "Tool results"]]
const PURPOSES = { conversation: "Step", agent: "Step", side: "Side step", summary: "Summary", recap: "Recap", review: "Auto-review", cache: "Keep the cache", search: "Search" }
const IMAGE_TOKENS = 1500
const SHOWN_AT_ONCE = 40000

// ---- What was recorded -------------------------------------------------------------------------

const recorded = JSON.parse(document.getElementById("recorded").textContent)
const partTexts = new Map(recorded.parts.map(one => [one.part, one.text]))
const encoder = new TextEncoder()
const scratch = new Uint8Array(1 << 16)

function bytesOf(text) {
  let bytes = 0, rest = text
  while (rest.length) {
    const done = encoder.encodeInto(rest, scratch)
    bytes += done.written
    if (!done.read) break
    rest = done.read < rest.length ? rest.slice(done.read) : ""
  }
  return bytes
}
const estimate = text => Math.ceil(bytesOf(text) / 4)

function readRequests() {
  const out = [], bySpan = new Map()
  for (const line of recorded.requests) {
    if (line.kind === "end") {
      const of = bySpan.get(line.span_id)
      if (of) of.end = { ...line.attributes, at: line.end_time_unix_nano / 1e6, status: line.status || {}, answer: line.answer || {} }
      continue
    }
    if (line.kind !== "start") continue
    let pieces = line.pieces || [], lost = false
    if (line.base) {
      const base = bySpan.get(line.base.span_id)
      if (base) pieces = base.pieces.slice(0, line.base.first).concat(pieces, line.base.last ? base.pieces.slice(-line.base.last) : [])
      else lost = true
    }
    const a = line.attributes || {}
    const one = {
      span: line.span_id, at: line.start_time_unix_nano / 1e6, pieces, lost, attributes: a, model: a["gen_ai.request.model"] || "", provider: a["gen_ai.provider.name"] || "",
      wire: a["gambit.wire"] || "", purpose: a["gambit.purpose"] || "", agent: a["gen_ai.agent.id"] || "", role: a["gen_ai.agent.name"] || "", step: a["gambit.step"] || 0,
      resends: a["http.request.resend_count"] || 0, isCopy: !!a["gambit.is_copy"], end: null, number: out.length + 1,
    }
    out.push(one)
    bySpan.set(one.span, one)
  }
  return out
}

/** A part with the marks for the cache where they were. */
function textOf(piece) {
  if (typeof piece === "string") return piece
  const text = partTexts.get(piece.part)
  if (text === undefined) return "null"
  let out = "", from = 0
  for (const [beforeEnd, mark] of piece.marks || []) {
    out += text.slice(from, text.length - beforeEnd) + mark
    from = text.length - beforeEnd
  }
  return out + text.slice(from)
}
const bodyOf = request => request.pieces.map(textOf).join("")

// ---- The forms of the providers, as one --------------------------------------------------------

const blocksByKey = new Map()
/** The same block every time the same is sent, so that comparing two requests is comparing objects. */
function block(kind, role, text, more = {}) {
  text = typeof text === "string" ? text : text == null ? "" : JSON.stringify(text, null, 2)
  const key = [kind, role, more.name || "", more.id || "", more.sealed || "", text].join("\0")
  let known = blocksByKey.get(key)
  if (!known) {
    known = { kind, role, text, name: "", id: "", ...more, tokens: kind === "image" ? IMAGE_TOKENS : estimate(text) + (more.name ? estimate(more.name) : 0) }
    blocksByKey.set(key, known)
  }
  return known
}

const isObject = value => value !== null && typeof value === "object"
function plainText(content) {
  if (typeof content === "string") return content
  if (Array.isArray(content)) return content.map(one => typeof one === "string" ? one : one?.text ?? "").filter(Boolean).join("\n")
  return content == null ? "" : JSON.stringify(content, null, 2)
}
const json = value => typeof value === "string" ? pretty(value) : JSON.stringify(value, null, 2)
function pretty(text) { try { return JSON.stringify(JSON.parse(text), null, 2) } catch { return text } }
const sizeText = bytes => bytes < 1000 ? `${bytes} bytes` : `${count(Math.round(bytes / 1000))} kB`
const imageText = data => `[Image, ${sizeText(Math.round((data || "").length * 3 / 4))}. It is in the raw request.]`

function resultBlocks(role, id, content) {
  const out = [], list = Array.isArray(content) ? content : [content]
  out.push(block("result", role, plainText(Array.isArray(content) ? list.filter(one => !isObject(one) || "text" in one) : content), { id }))
  for (const one of list) if (isObject(one) && !("text" in one)) out.push(imageOf(one, role))
  return out
}
function imageOf(one, role) {
  const data = one.source?.data ?? one.source?.bytes ?? one.image?.source?.bytes ?? one.image_url?.url ?? one.image_url ?? ""
  return block("image", role, imageText(typeof data === "string" ? data : ""), { sealed: typeof data === "string" ? `${data.length} ${data.slice(-40)}` : "" })
}

function contentBlocks(content, role) {
  if (typeof content === "string") return content ? [block("text", role, content)] : []
  if (!Array.isArray(content)) return []
  const out = []
  for (const one of content) {
    if (typeof one === "string") out.push(block("text", role, one))
    else if (!isObject(one) || one.cachePoint) continue
    else if (one.type === "tool_use" || one.toolUse) { const use = one.toolUse || one; out.push(block("call", role, json(use.input), { name: use.name || "", id: use.id || use.toolUseId || "" })) }
    else if (one.type === "tool_result" || one.toolResult) { const made = one.toolResult || one; out.push(...resultBlocks(role, made.tool_use_id || made.toolUseId || "", made.content)) }
    else if (one.type === "thinking" || one.type === "redacted_thinking" || one.reasoningContent) {
      const said = one.reasoningContent ? one.reasoningContent.reasoningText || {} : one
      out.push(block("thinking", role, said.thinking ?? said.text ?? "", { sealed: said.signature || one.data || "sealed" }))
    }
    else if (typeof one.text === "string") out.push(block("text", role, one.text))
    else if (/image/.test(one.type || "") || one.image) out.push(imageOf(one, role))
    else out.push(block("other", role, json(one)))
  }
  return out
}

function messageBlocks(message) {
  if (!isObject(message)) return [block("other", "", json(message))]
  const type = message.type
  if (type === "function_call") return [block("call", "assistant", json(message.arguments), { name: message.name || "", id: message.call_id || "" })]
  if (type === "function_call_output") return resultBlocks("tool", message.call_id || "", message.output)
  if (type === "reasoning") return [block("thinking", "assistant", plainText(message.summary) || plainText(message.content), { sealed: message.encrypted_content ? String(message.encrypted_content).slice(-40) : "" })]
  const role = message.role || type || ""
  if (role === "tool") return resultBlocks(role, message.tool_call_id || "", message.content)
  const out = []
  const thought = message.reasoning_content ?? message.reasoning ?? message.thinking ?? plainText(message.reasoning_details)
  if (thought || message.reasoning_details) out.push(block("thinking", role, thought || "", { sealed: message.reasoning_details ? JSON.stringify(message.reasoning_details).slice(-40) : "" }))
  out.push(...contentBlocks(message.content, role))
  for (const call of message.tool_calls || []) out.push(block("call", role, json(call.function?.arguments), { name: call.function?.name || "", id: call.id || "" }))
  for (const image of message.images || []) out.push(block("image", role, imageText(image), { sealed: String(image).slice(-40) }))
  return out
}

function toolBlock(tool, size) {
  const own = tool?.function || tool?.toolSpec || tool || {}
  const schema = own.parameters ?? own.input_schema ?? own.inputSchema?.json ?? own.inputSchema ?? null
  const text = `${own.description || ""}${schema ? `\n\n${JSON.stringify(schema, null, 2)}` : ""}`.trim()
  const made = block("tool", "", text, { name: own.name || tool?.type || "tool" })
  // The whole definition is sent, with all its names and brackets.
  made.tokens = Math.ceil(size / 4)
  made.about = own.description || ""
  return made
}

const cutCache = new Map()
function once(name, make) {
  let known = cutCache.get(name)
  if (known === undefined) cutCache.set(name, known = make())
  return known
}

/** Takes a request apart: its tools, its system prompt, what was said, and everything else it asks for. */
function read(request) {
  if (request.read) return request.read
  const out = { tools: [], system: [], blocks: [], rest: {}, broken: request.lost }
  let body
  try {
    body = JSON.parse(request.pieces.map((piece, at) => typeof piece === "string" ? piece : `{"\\u0001part":${at}}`).join(""))
  } catch { body = null }
  if (!isObject(body)) { out.broken = true; body = {} }
  const partAt = value => isObject(value) && PART in value ? request.pieces[value[PART]] : null
  const whole = value => { const piece = partAt(value); return piece ? once(`value ${piece.part}`, () => { try { return JSON.parse(partTexts.get(piece.part)) } catch { return null } }) : value }
  const each = (list, kind, make) => (Array.isArray(whole(list)) ? whole(list) : []).flatMap(value => {
    const piece = partAt(value)
    return piece ? once(`${kind} ${piece.part}`, () => make(whole(value), bytesOf(partTexts.get(piece.part) || ""))) : make(value, bytesOf(JSON.stringify(value) || ""))
  })
  out.tools = each(body.tools ?? body.toolConfig?.tools, "tool", (tool, size) => isObject(tool) && !tool.cachePoint ? [toolBlock(tool, size)] : [])
  for (const given of [body.system, body.instructions]) {
    const value = whole(given)
    if (typeof value === "string") out.system.push(block("text", "system", value))
    else if (Array.isArray(value)) out.system.push(...value.flatMap(one => contentBlocks([whole(one)], "system")))
  }
  out.blocks = each(body.messages ?? body.input, "message", value => messageBlocks(value))
  let leading = 0
  while (leading < out.blocks.length && (out.blocks[leading].role === "system" || out.blocks[leading].role === "developer")) leading++
  out.system.push(...out.blocks.splice(0, leading).map(one => block(one.kind, "system", one.text)))
  for (const key of Object.keys(body)) if (!["tools", "system", "instructions", "messages", "input"].includes(key)) {
    const { tools, ...other } = key === "toolConfig" ? body[key] : { other: whole(body[key]) }
    if (key !== "toolConfig") out.rest[key] = other.other
    else if (Object.keys(other).length) out.rest[key] = other
  }
  // In this order a provider reads them, and keeps what it has read.
  out.order = [...out.tools, ...out.system, ...out.blocks]
  const sizes = { tools: sum(out.tools), prompt: 0, docs: 0, messages: 0, results: 0 }
  for (const one of out.system) for (const section of sectionsOf(one.text)) sizes[section.group === "prompt" ? "prompt" : "docs"] += section.tokens
  for (const one of out.blocks) sizes[one.kind === "result" || (one.kind === "image" && one.role === "tool") ? "results" : "messages"] += one.tokens
  out.sizes = sizes
  out.total = Object.values(sizes).reduce((a, b) => a + b, 0)
  return request.read = out
}
const sum = blocks => blocks.reduce((total, one) => total + one.tokens, 0)

// ---- The sections of the system prompt ---------------------------------------------------------

/** How the parts begin that Gambit puts together. Each has to stand at the beginning of a line. */
const STARTS = [
  ["--- project-doc ---", "docs", "Project docs"],
  ["**Schedule**\n- `schedule`", "prompt", "With someone at the screen"],
  ["**Questions to the user**\n- `askUserQuestion`", "prompt", "With someone at the screen"],
  ["# Ending a reply\n", "prompt", "With someone at the screen"],
  ["## Workspace system prompt additions (from system.prompt.md)", "prompt", "Added by the workspace"],
  ["# Memory\nYou have persistent memory", "prompt", "About memories"],
  ["## Saved memories\n", "memory", "Saved memories"],
  ["## Environment\n\n- Working directory:", "prompt", "Environment"],
  ["You are Gambit ", "prompt", "Name and model"],
]

function sectionsOf(text) {
  return once(`sections ${text}`, () => {
    const out = []
    let group = "prompt", part = "Instructions", now = null, fence = ""
    const open = (title, level, at) => { now = { title, level, group, part, from: at, text: "", tokens: 0 }; out.push(now) }
    open("Introduction", 1, 0)
    for (let at = 0; at < text.length;) {
      const next = text.indexOf("\n", at), end = next < 0 ? text.length : next + 1
      const line = text.slice(at, end).trimEnd()
      const start = STARTS.find(one => text.startsWith(one[0], at))
      if (start && (start[2] !== "Name and model" || /^You are Gambit [\w.-]+, running on the model/.test(line))) {
        fence = ""
        const isSame = group === start[1] && part === start[2];
        [, group, part] = start
        if (at > 0 || group !== "prompt") open(line.startsWith("#") || line.startsWith("**") ? heading(line)[0] : isSame ? line.slice(0, 60) : part, 1, at)
      } else {
        const mark = line.match(/^\s*(```+|~~~+)/)
        if (mark) fence = !fence ? mark[1] : mark[1].startsWith(fence) ? "" : fence
        const found = fence || mark ? null : heading(line)
        if (found) open(found[0], found[1], at)
      }
      at = end
    }
    for (let i = 0; i < out.length; i++) {
      out[i].text = text.slice(out[i].from, i + 1 < out.length ? out[i + 1].from : text.length)
      out[i].tokens = bytesOf(out[i].text) / 4
    }
    // The line that only says that documents follow belongs to the first of them.
    const line = out.findIndex(one => one.text.trim() === STARTS[0][0])
    if (line >= 0 && out[line + 1]?.group === "docs") {
      const next = out[line + 1], [gone] = out.splice(line, 1)
      Object.assign(next, { from: gone.from, text: gone.text + next.text, tokens: gone.tokens + next.tokens })
    }
    return out.filter(one => one.text.trim())
  })
}
function heading(line) {
  let found = line.match(/^(#{1,4}) +(.+?)#*$/)
  if (found) return [found[2].trim(), found[1].length]
  found = line.match(/^\*\*([^*]{2,80})\*\*:?$/)
  return found ? [found[1].replace(/:$/, ""), 3] : null
}

// ---- Comparing ---------------------------------------------------------------------------------

/** How many letters two texts begin with in common, without cutting one in half. */
function sameStart(a, b) {
  const most = Math.min(a.length, b.length)
  let low = 0, high = most
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (a.slice(low, middle) === b.slice(low, middle)) low = middle
    else high = middle - 1
  }
  return low > 0 && low < a.length && /[\uD800-\uDBFF]/.test(a[low - 1]) ? low - 1 : low
}

/** Where a request stops being the same as an earlier one. */
function compare(before, now) {
  const a = read(before).order, b = read(now).order
  let at = 0, tokens = 0
  while (at < a.length && at < b.length && a[at] === b[at]) tokens += b[at++].tokens
  let letters = 0
  if (at < a.length && at < b.length && a[at].kind === b[at].kind && a[at].name === b[at].name) {
    letters = sameStart(a[at].text, b[at].text)
    tokens += b[at].tokens * letters / Math.max(b[at].text.length, 1)
  }
  const total = read(now).total
  return { at, letters, tokens, share: total ? Math.min(1, tokens / total) : 0, isLonger: at === a.length, isAll: at === a.length && at === b.length }
}

/** Lines that were added (1), removed (-1) or kept (0). */
function diffLines(before, now) {
  const a = before.split("\n"), b = now.split("\n")
  let from = 0, tail = 0
  while (from < a.length && from < b.length && a[from] === b[from]) from++
  while (tail < a.length - from && tail < b.length - from && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const x = a.slice(from, a.length - tail), y = b.slice(from, b.length - tail), middle = []
  if (x.length * y.length > 4e6) {
    middle.push(...x.map(line => [-1, line]), ...y.map(line => [1, line]))
  } else {
    const width = y.length + 1, best = new Uint32Array((x.length + 1) * width)
    for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) best[i * width + j] = x[i] === y[j] ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1])
    let i = 0, j = 0
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) { middle.push([0, x[i]]); i++; j++ }
      else if (i < x.length && (j >= y.length || best[(i + 1) * width + j] >= best[i * width + j + 1])) middle.push([-1, x[i++]])
      else middle.push([1, y[j++]])
    }
  }
  return { first: from, lines: [...a.slice(0, from).map(line => [0, line]), ...middle, ...a.slice(a.length - tail).map(line => [0, line])] }
}

// ---- Putting things on the page ----------------------------------------------------------------

function h(tag, given, ...children) {
  const made = document.createElement(tag)
  for (const [name, value] of Object.entries(given || {})) {
    if (value === undefined || value === null || value === false) continue
    if (name === "class") made.className = value
    else if (name.startsWith("on")) made.addEventListener(name.slice(2), value)
    else if (name === "width") made.style.width = value
    else made.setAttribute(name, value === true ? "" : value)
  }
  made.append(...children.flat(9).filter(child => child !== null && child !== undefined && child !== false))
  return made
}
const number = new Intl.NumberFormat("en-US")
const count = value => number.format(Math.round(value))
const guess = value => `~${count(value)}`
const short = value => value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 9995 ? `${(value / 1e3).toFixed(1)}k` : count(value)
const percent = share => share > 0 && share < .001 ? "<0.1%" : `${(share * 100).toFixed(share < .1 && share > 0 ? 1 : 0)}%`
const money = value => !value ? "$0" : value < .01 ? `$${value.toFixed(4)}` : value < 1 ? `$${value.toFixed(3)}` : `$${value.toFixed(2)}`
const took = ms => ms < 1000 ? `${Math.round(ms)} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)} min ${Math.round(ms % 60000 / 1000)} s`
const two = value => String(value).padStart(2, "0")
const clock = at => { const d = new Date(at); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}` }
const day = at => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
const plural = (n, one, many) => `${count(n)} ${n === 1 ? one : many || one + "s"}`

/** Letters nobody would see, or that turn the text around. They are shown by their number. */
const ODD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b\u200c\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e007f}]/gu
function pieces(text, wanted) {
  const out = []
  const plain = part => {
    let from = 0
    for (const found of part.matchAll(ODD)) {
      if (found.index > from) out.push(part.slice(from, found.index))
      out.push(h("span", { class: "odd", title: "A letter that is not visible" }, `U+${found[0].codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`))
      from = found.index + found[0].length
    }
    if (from < part.length) out.push(part.slice(from))
  }
  if (!wanted) { plain(text); return out }
  const low = text.toLowerCase()
  let from = 0
  // Lower case can be longer than the text. Then nothing is marked.
  for (let at = low.length === text.length ? low.indexOf(wanted) : -1; at >= 0; at = low.indexOf(wanted, from)) {
    plain(text.slice(from, at))
    out.push(h("mark", null, text.slice(at, at + wanted.length)))
    from = at + wanted.length
  }
  plain(text.slice(from))
  return out
}

/** Text as it was sent. A long one is laid out piece by piece. */
function textBox(text, name = "text") {
  const box = h("div", { class: name, tabindex: text.length > 2000 ? "0" : undefined })
  let from = 0
  const more = () => {
    let end = Math.min(text.length, from + SHOWN_AT_ONCE)
    const line = end < text.length ? text.indexOf("\n", end) : -1
    if (line >= 0 && line - end < 2000) end = line + 1
    box.append(h("span", null, pieces(text.slice(from, end), state.search)))
    from = end
    if (from < text.length) {
      const button = h("button", { class: "more", onclick: () => { button.remove(); more() } }, `Show more: ${count(text.length - from)} letters are left`)
      box.append(button)
    }
  }
  more()
  return box
}

/** A row that opens. What is inside is made only then. */
function fold(head, inside, isOpen, name) {
  const body = h("div", { class: "fold-body" })
  const box = h("details", { class: `fold ${name || ""}`, ontoggle: () => { if (box.open && !body.firstChild) body.append(...[inside()].flat(9)) } }, h("summary", null, head), body)
  if (isOpen) { box.open = true; body.append(...[inside()].flat(9)) }
  return box
}
let largest = 1
const share = (tokens, kind) => h("span", { class: "share", "aria-hidden": "true" }, h("span", { class: `fill k-${kind}`, width: `${Math.min(100, tokens / largest * 100)}%` }))
function sizedHead(title, tokens, total, kind, note, flag) {
  return [h("span", { class: "title" }, title), note && h("span", { class: "note" }, note), flag && h("span", { class: `flag${/^(new|added)$/.test(flag) ? " is-new" : ""}` }, flag), h("span", { class: "end" }, kind && share(tokens, kind), h("span", { class: "num" }, guess(tokens)), h("span", { class: "num pct" }, percent(tokens / Math.max(total, 1))))]
}

async function copy(text, button) {
  const old = button.textContent
  try { await navigator.clipboard.writeText(text) } catch {
    const field = h("textarea", { class: "hidden" })
    field.value = text
    document.body.append(field)
    field.select()
    document.execCommand("copy")
    field.remove()
    button.focus()
  }
  button.textContent = "Copied"
  setTimeout(() => { button.textContent = old }, 1500)
}

// ---- What the page knows -----------------------------------------------------------------------

const requests = readRequests()
const bySpan = new Map(requests.map(one => [one.span, one]))
const state = { search: "", purpose: "", errors: false, chosen: null, tab: "prompt", against: null, visible: requests }
const TABS = [["prompt", "Prompt"], ["tools", "Tools"], ["messages", "Messages"], ["changes", "Changes"], ["answer", "Answer"], ["raw", "Raw"]]

{
  const last = new Map()
  for (const one of requests) {
    const thread = `${one.agent} ${one.purpose === "cache" ? "conversation" : one.purpose}`
    one.before = last.get(thread) || null
    one.input = one.end?.["gen_ai.usage.input_tokens"] ?? null
    one.cached = one.end?.["gen_ai.usage.cache_read.input_tokens"] ?? null
    one.output = one.end?.["gen_ai.usage.output_tokens"] ?? null
    one.cost = one.end?.["gambit.cost_usd"] ?? null
    one.failed = one.end?.status.code === "error"
    // One that failed before it was read has left nothing in the cache.
    if (!one.failed || one.input !== null || !one.before) last.set(thread, one)
  }
}
/** What the user asked when a turn began, in one line. */
function askedIn(one) {
  const said = read(one).blocks.findLast(part => part.kind === "text" && part.role === "user" && !part.text.startsWith("[Gambit"))
  return said ? firstLine(said.text.replace(/<turn_context>[\s\S]*$/, "")) : ""
}
/** Whether the cache was of less use than it is when a request only gets longer. */
function isBroken(one) {
  const same = /^(conversation|agent|side)$/.test(one.purpose) && sameAsBefore(one)
  return !!same && (!(same.isLonger || same.isAll) || (one.input !== null && same.share * one.input - one.cached > Math.max(2048, one.input * .1)))
}
const sameAsBefore = one => one.before ? one.same ||= compare(one.before, one) : null
/** Tokens of a request: those the provider counted, or else the estimate. */
const inputOf = one => one.input ?? read(one).total
function purposeText(one) {
  const word = PURPOSES[one.purpose] || one.purpose || "Request"
  return `${word}${one.step && /step$/i.test(word) ? ` ${one.step}` : ""}`
}
const extraText = one => [one.resends ? `try ${one.resends + 1}` : "", one.isCopy ? "second copy" : ""].filter(Boolean).join(", ")
const groupName = one => one.agent ? `${one.purpose === "side" ? "Side conversation" : one.role ? one.role[0].toUpperCase() + one.role.slice(1) : "Agent"} ${one.agent.slice(0, 8)}` : "Conversation"

// ---- The list ----------------------------------------------------------------------------------

function bar(one, most, isLarge) {
  const { sizes, total } = read(one), width = total ? inputOf(one) / most * 100 : 0
  const said = KINDS.filter(([kind]) => sizes[kind] > 0).map(([kind, name]) => `${name} ${percent(sizes[kind] / total)}`).join(", ")
  const same = sameAsBefore(one)
  return h("span", { class: `bar${isLarge ? " large" : ""}`, title: isLarge ? undefined : said, role: "img", "aria-label": `Made up of: ${said}${same ? `. The first ${percent(same.share)} is the same as in the request before` : ""}` },
    h("span", { class: "parts", width: `${width}%` }, KINDS.filter(([kind]) => sizes[kind] > 0).map(([kind]) => h("span", { class: `seg k-${kind}`, width: `${sizes[kind] / total * 100}%` }))),
    h("span", { class: "kept", width: `${width}%` }, h("span", { class: "same", width: `${(same ? same.share : 0) * 100}%` }), h("span", { class: "fresh", width: `${(same ? 1 - same.share : 1) * 100}%` })))
}

function row(one, most, model) {
  const fresh = one.input === null ? null : one.input - one.cached
  const cell = (name, text, title) => h("span", { class: `c ${name}`, title }, text)
  return h("a", { class: `row${one.failed ? " failed" : ""}`, id: `r-${one.span}`, href: `#${one.span}/${state.tab}`, tabindex: "-1", "data-span": one.span },
    cell("time", clock(one.at)),
    h("span", { class: "c for" }, purposeText(one), extraText(one) && h("span", { class: "extra" }, extraText(one))),
    cell("in", one.input === null ? guess(read(one).total) : count(one.input)),
    cell(`cached${isBroken(one) ? " broke" : ""}`, one.input ? percent(one.cached / one.input) : "", one.input === null ? undefined : `${count(one.cached)} tokens came from the provider's cache${isBroken(one) ? ". It could not use all that was sent before: see Changes" : ""}`),
    cell("new", fresh === null ? "" : count(fresh)),
    cell("out", one.output === null ? "" : count(one.output)),
    cell("cost", one.cost === null ? "" : money(one.cost)),
    cell("took", one.end ? took(one.end.at - one.at) : "no end"),
    bar(one, most),
    model !== one.model && h("span", { class: "line" }, `Model: ${one.model}`),
    one.failed && h("span", { class: "line bad" }, one.end.status.message || one.end["error.type"]),
    one.end?.["gambit.is_stopped"] && h("span", { class: "line" }, "Stopped by the user"),
    !one.end && h("span", { class: "line" }, "It was still running, or Gambit was closed."))
}

const list = h("div", { class: "rows", role: "group", "aria-label": "Requests" })
const counted = h("span", { class: "counted", role: "status" })

function drawList() {
  const wanted = state.search
  state.visible = requests.filter(one => (!state.purpose || one.purpose === state.purpose) && (!state.errors || one.failed) && (!wanted || finds(one, wanted)))
  const most = Math.max(1, ...requests.map(inputOf)), groups = new Map()
  for (const one of state.visible) {
    const name = groupName(one)
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name).push(one)
  }
  const out = []
  for (const [name, members] of groups) {
    const model = members[0].model, cost = members.reduce((total, one) => total + (one.cost || 0), 0)
    out.push(h("h2", { class: "group" }, h("span", null, name), h("span", { class: "note" }, `${model}, ${plural(members.length, "request")}, ${money(cost)}`)))
    members.forEach((one, at) => {
      if (one.step === 1 && !one.resends && !one.isCopy) {
        const asked = askedIn(one)
        if (asked) out.push(h("p", { class: `asked${at ? "" : " first"}`, title: asked }, h("span", { class: "prompt", "aria-hidden": "true" }, "\u203a "), pieces(asked)))
      }
      out.push(row(one, most, model))
    })
  }
  if (!out.length) out.push(h("p", { class: "empty" }, "No request fits. Clear the search or the filter to see all of them."))
  list.replaceChildren(...out)
  counted.textContent = state.visible.length === requests.length ? "" : `${count(state.visible.length)} of ${count(requests.length)}`
  mark(false)
}

function finds(one, wanted) {
  const { order } = read(one)
  const has = part => {
    if (part.sought !== wanted) { part.sought = wanted; part.hit = part.text.toLowerCase().includes(wanted) || part.name.toLowerCase().includes(wanted) }
    return part.hit
  }
  const answer = one.end?.answer || {}
  return order.some(has) || [one.model, one.role, one.agent, one.end?.status.message, answer.text, answer.reasoning, ...(answer.tool_calls || []).map(call => `${call.name} ${call.arguments}`)].some(text => text && text.toLowerCase().includes(wanted))
}

function mark(isMoved) {
  for (const old of list.querySelectorAll('.row[aria-current], .row[tabindex="0"]')) { old.removeAttribute("aria-current"); old.tabIndex = -1 }
  const own = state.chosen && document.getElementById(`r-${state.chosen.span}`)
  const first = own || list.querySelector(".row")
  if (first) first.tabIndex = 0
  if (!own) return
  own.setAttribute("aria-current", "true")
  if (isMoved) own.scrollIntoView({ block: "nearest" })
}

// ---- One request -------------------------------------------------------------------------------

const detail = h("section", { class: "detail", "aria-label": "Request" })

function drawDetail() {
  const one = state.chosen
  if (!one) { detail.replaceChildren(); return }
  const { total, sizes, broken } = read(one), same = sameAsBefore(one), end = one.end
  const facts = []
  const fact = (name, value, note) => value && facts.push(h("div", null, h("dt", null, name), h("dd", null, value, note && h("span", { class: "note" }, note))))
  fact("Sent to", one.attributes["url.full"] || one.provider, one.end?.["gambit.host"] ? `answered by ${one.end["gambit.host"]}` : "")
  if (one.input !== null) {
    fact("Input", `${count(one.input)} tokens`, `${count(one.cached)} from the cache, ${count(one.input - one.cached)} new`)
    fact("Output", `${count(one.output)} tokens`)
    fact("Cost", money(one.cost))
  } else fact("Input", `${guess(total)} tokens`, "the provider did not count them")
  const first = end?.["gen_ai.response.time_to_first_chunk"], byte = end?.["gambit.time_to_first_byte"]
  fact("Time", end ? took(end.at - one.at) : "no end was recorded", first ? `first word after ${took(first * 1000)}` : byte && !one.failed ? `answer began after ${took(byte * 1000)}` : "")
  const tabs = h("div", { class: "tabs", role: "tablist", "aria-label": "Parts of the request", onkeydown: event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    event.stopPropagation()
    openTab(TABS[(TABS.findIndex(tab => tab[0] === state.tab) + step + TABS.length) % TABS.length][0], true)
  } }, TABS.map(([name, title]) => {
    const amount = { tools: read(one).tools.length, messages: read(one).blocks.length }[name], hit = state.search ? hitsIn(one, name) : 0
    return h("button", { role: "tab", id: `t-${name}`, "aria-selected": String(state.tab === name), "aria-controls": "panel", tabindex: state.tab === name ? "0" : "-1", onclick: () => openTab(name) }, title, amount !== undefined && h("span", { class: "note" }, count(amount)), hit > 0 && h("span", { class: "flag", title: "The search was found here" }, `${count(hit)} found`))
  }))
  const panel = h("div", { class: "panel", id: "panel", role: "tabpanel", "aria-labelledby": `t-${state.tab}` })
  panel.append(...[VIEWS[state.tab](one)].flat(9).filter(Boolean))
  detail.replaceChildren(
    h("header", { class: "about" },
      h("button", { class: "back", onclick: () => { location.hash = "" } }, "Back to the list"),
      h("h2", null, `${groupName(one)}, ${purposeText(one).toLowerCase()}`, extraText(one) && `, ${extraText(one)}`),
      h("p", { class: "note" }, `${day(one.at)}, ${clock(one.at)}. ${one.model}, ${one.provider}.`),
      one.failed && h("p", { class: "problem" }, one.end.status.message || one.end["error.type"]),
      broken && h("p", { class: "problem" }, "A part of this request is missing from the files, so it cannot be shown whole."),
      h("dl", { class: "facts" }, facts),
      bar(one, inputOf(one), true),
      h("ul", { class: "legend" }, KINDS.filter(([kind]) => sizes[kind] > 0).map(([kind, name]) => h("li", null, h("span", { class: `dot k-${kind}` }), `${name} `, h("b", null, guess(sizes[kind])), h("span", { class: "note" }, percent(sizes[kind] / total))))),
      same && h("p", { class: "note" }, h("span", { class: "dash same" }), "same as in the request before", h("span", { class: "dash fresh" }), `new, or behind a change: ${percent(1 - same.share)}`)),
    tabs, panel)
}

function promptView(one) {
  const { system, total } = read(one)
  if (!system.length) return h("p", { class: "empty" }, "This request has no system prompt.")
  const old = one.before ? new Set(read(one.before).system.flatMap(part => sectionsOf(part.text)).map(part => part.text.trim())) : null
  const sections = system.flatMap(part => sectionsOf(part.text)), whole = sections.reduce((sum, part) => sum + part.tokens, 0)
  const parts = []
  for (const section of sections) {
    if (!parts.length || parts.at(-1).name !== section.part) parts.push({ name: section.part, group: section.group, sections: [] })
    parts.at(-1).sections.push(section)
  }
  const kindOf = part => part.group === "prompt" ? "prompt" : "docs"
  largest = Math.max(1, ...sections.map(section => section.tokens))
  const box = h("div", { class: "folds" }, parts.map(part => {
    const tokens = part.sections.reduce((sum, section) => sum + section.tokens, 0), only = part.sections.length === 1
    return h("section", null, !only && h("h3", { class: "part" }, sizedHead(part.name, tokens, whole)),
      part.sections.map(section => fold(sizedHead(only ? part.name : section.title, section.tokens, whole, kindOf(part), only && section.title !== part.name ? section.title : "", old && !old.has(section.text.trim()) ? "changed" : ""),
        () => textBox(section.text.replace(/\n+$/, "")), hits(section.text), `level-${only ? 1 : Math.min(section.level, 4)}`)))
  }))
  const text = system.map(part => part.text).join("\n\n")
  return [tools(`${plural(sections.length, "section")}, ${guess(whole)} tokens, ${percent(whole / total)} of the input. Shares are of the prompt.`, openAll(box), copyButton("Copy the prompt", () => text), wholeButton(box, text)), box]
}
/** In how many places of a tab the search is found. */
function hitsIn(one, tab) {
  const { tools, system, blocks } = read(one), answer = one.end?.answer || {}
  const texts = { tools: tools.map(tool => `${tool.name} ${tool.text}`), prompt: system.flatMap(part => sectionsOf(part.text)).map(part => part.text), messages: blocks.map(part => `${part.name} ${part.text}`),
    answer: [answer.text, answer.reasoning, ...(answer.tool_calls || []).map(call => `${call.name} ${call.arguments}`)] }[tab] || []
  return texts.filter(text => text && hits(text)).length
}
const hits = text => !!state.search && text.toLowerCase().includes(state.search)
const tools = (said, ...buttons) => h("div", { class: "tools" }, h("p", { class: "note" }, said), h("div", { class: "buttons" }, buttons))
const copyButton = (name, make) => h("button", { onclick: event => copy(make(), event.currentTarget) }, name)
function openAll(box) {
  const button = h("button", { onclick: () => {
    const isOpen = button.textContent === "Open all"
    for (const one of box.querySelectorAll("details")) one.open = isOpen
    button.textContent = isOpen ? "Close all" : "Open all"
  } }, "Open all")
  return button
}
function wholeButton(box, text) {
  const old = [...box.childNodes]
  const button = h("button", { "aria-pressed": "false", onclick: () => {
    const isWhole = button.getAttribute("aria-pressed") !== "true"
    button.setAttribute("aria-pressed", String(isWhole))
    box.replaceChildren(...(isWhole ? [textBox(text)] : old))
  } }, "As one text")
  return button
}

function toolsView(one) {
  const { tools: all, total } = read(one)
  if (!all.length) return h("p", { class: "empty" }, "This request offers no tools.")
  largest = Math.max(1, ...all.map(tool => tool.tokens))
  const whole = sum(all), old = one.before ? new Set(read(one.before).tools) : null
  const box = h("div", { class: "folds" })
  const draw = bySize => box.replaceChildren(...(bySize ? [...all].sort((a, b) => b.tokens - a.tokens) : all).map(tool => fold(sizedHead(tool.name, tool.tokens, whole, "tools", firstLine(tool.about), old && !old.has(tool) ? "changed" : ""), () => textBox(tool.text), hits(tool.text) || hits(tool.name))))
  draw(false)
  const sort = h("button", { "aria-pressed": "false", onclick: () => { const is = sort.getAttribute("aria-pressed") !== "true"; sort.setAttribute("aria-pressed", String(is)); draw(is) } }, "Largest first")
  return [tools(`${plural(all.length, "tool")}, ${guess(whole)} tokens, ${percent(whole / total)} of the input. Shares are of the tools.`, openAll(box), sort), box]
}
const firstLine = text => { const line = (text || "").trimStart().split("\n", 1)[0]; return line.length > 200 ? `${line.slice(0, 200)}...` : line }

const WHO = { user: "You or Gambit", assistant: "Model", tool: "Tool", system: "Gambit", developer: "Gambit" }
/** Names a block, with the call that a result belongs to. */
function nameOf(part, calls) {
  if (part.kind === "call") return [`Model calls ${part.name}`, callText(part)]
  if (part.kind === "result") { const call = calls.get(part.id); return [call ? `Result of ${call.name}` : "Result of a tool", call ? callText(call) : firstLine(part.text)] }
  if (part.kind === "thinking") return ["Model thinks", part.text ? firstLine(part.text) : "only the provider can read it"]
  if (part.kind === "image") return ["Image", part.text]
  return [WHO[part.role] || part.role || "Message", firstLine(part.text)]
}
function callText(call) {
  try {
    const given = JSON.parse(call.text)
    for (const key of ["path", "command", "pattern", "url", "query", "description", "name", "prompt"]) if (typeof given[key] === "string") return firstLine(given[key])
  } catch { /* It is shown as it is. */ }
  return firstLine(call.text.replace(/\s+/g, " "))
}
const callsIn = blocks => new Map(blocks.filter(part => part.kind === "call" && part.id).map(part => [part.id, part]))
const isResult = part => part.kind === "result" || (part.kind === "image" && part.role === "tool")
function blockFold(part, calls, whole, flag, isOpen) {
  const [title, note] = nameOf(part, calls)
  return fold(sizedHead(title, part.tokens, whole, isResult(part) ? "results" : "messages", note, flag), () => textBox(part.text || (part.kind === "thinking" ? "The text of this is encrypted." : "Empty.")), isOpen, `who-${part.kind === "text" ? part.role : part.kind}`)
}

function messagesView(one) {
  const { blocks, total } = read(one)
  if (!blocks.length) return h("p", { class: "empty" }, "This request has no messages.")
  largest = Math.max(1, ...blocks.map(part => part.tokens))
  const whole = sum(blocks), calls = callsIn(blocks), old = one.before ? new Set(read(one.before).blocks) : null
  const box = h("div", { class: "folds" })
  const draw = onlyNew => box.replaceChildren(...blocks.filter(part => !onlyNew || !old.has(part)).map(part => blockFold(part, calls, whole, old && !old.has(part) ? "new" : "", hits(part.text) || hits(part.name))))
  draw(false)
  const fresh = h("button", { "aria-pressed": "false", onclick: () => { const is = fresh.getAttribute("aria-pressed") !== "true"; fresh.setAttribute("aria-pressed", String(is)); draw(is) } }, "Only new ones")
  return [tools(`${plural(blocks.length, "part")} in order, ${guess(whole)} tokens, ${percent(whole / total)} of the input. Shares are of the messages.`, openAll(box), old && fresh), box]
}

function diffBox(before, now, titles) {
  const { lines } = diffLines(before, now), box = h("div", { class: "diff" })
  const near = new Uint8Array(lines.length)
  lines.forEach(([kind], at) => { if (kind) for (let i = Math.max(0, at - 2); i <= Math.min(lines.length - 1, at + 2); i++) near[i] = 1 })
  let left = 0, shown = 0
  const gap = () => { if (left) box.append(h("div", { class: "gap" }, `${plural(left, "line")} without a change`)); left = 0 }
  let title = ""
  for (let at = 0; at < lines.length; at++) {
    const [kind, line] = lines[at], named = titles && heading(line.trimEnd())
    if (named && kind >= 0) title = named[0]
    if (!near[at]) { left++; continue }
    if (left) { gap(); if (title && !named) box.append(h("div", { class: "where" }, `in ${title}`)) }
    if (shown++ > 3000) { box.append(h("div", { class: "gap" }, "The rest is left out here. See the raw requests.")); return box }
    box.append(h("div", { class: kind > 0 ? "added" : kind < 0 ? "removed" : "kept-line" }, h("span", { class: "sign" }, kind > 0 ? "+" : kind < 0 ? "-" : " "), h("span", { class: "said" }, pieces(line, state.search))))
  }
  gap()
  return box
}

/** The two texts around the place where they part. */
function breakBox(before, now, letters) {
  const from = Math.max(0, letters - 160), head = now.slice(from, letters)
  const show = (text, name, sign) => h("div", { class: name }, h("span", { class: "sign" }, sign), h("span", { class: "said" }, text ? [pieces(text.slice(0, 160)), text.length > 160 && "..."] : h("i", null, "nothing more")))
  return h("div", { class: "break" }, h("div", { class: "said before" }, from > 0 && "...", pieces(head), h("span", { class: "cut" }, "the same up to here")), show(before.slice(letters, letters + 161), "removed", "-"), show(now.slice(letters, letters + 161), "added", "+"))
}

function changesView(one) {
  largest = Math.max(1, ...read(one).blocks.map(part => part.tokens))
  const earlier = requests.filter(other => other !== one && other.at <= one.at && other.agent === one.agent)
  if (!earlier.length) return h("p", { class: "empty" }, "This is the first request here, so there is nothing to compare it with. All of it is new to the provider.")
  const before = earlier.find(other => other.span === state.against) || one.before || earlier.at(-1)
  const choose = h("select", { onchange: () => { state.against = choose.value; drawDetail() } }, earlier.toReversed().map(other => {
    const option = h("option", { value: other.span }, `${clock(other.at)}  ${purposeText(other)}${extraText(other) ? `, ${extraText(other)}` : ""}`)
    option.selected = other === before
    return option
  }))
  const a = read(before), b = read(one), same = before === one.before ? sameAsBefore(one) : compare(before, one), out = []
  const input = inputOf(one), could = same.share * input, pause = one.at - (before.end?.at ?? before.at)
  const x = a.order[same.at], y = b.order[same.at], calls = callsIn([...a.blocks, ...b.blocks])
  const settings = [...new Set([...Object.keys(a.rest), ...Object.keys(b.rest)])].filter(key => JSON.stringify(a.rest[key]) !== JSON.stringify(b.rest[key]))
  const place = part => part.kind === "tool" ? `in the tool ${part.name}` : a.system.includes(part) || b.system.includes(part) ? `in the prompt, ${sectionAt(b.system.includes(part) ? part : y || part, same.letters)}` : `in the messages, at "${nameOf(part, calls)[0]}"`
  const where = same.isAll ? "Both requests are the same." : same.isLonger ? "All of the earlier request is sent again without a change, and the rest comes after it. This is as good as it gets for the cache." : !y ? "This request ends where the earlier one goes on." : `The common start ends ${place(y)}.`
  out.push(h("div", { class: `verdict${same.isLonger || same.isAll ? "" : " broken"}` }, h("h3", null, where),
    h("dl", { class: "facts" },
      h("div", null, h("dt", null, "Same start"), h("dd", null, `${guess(could)} tokens`, h("span", { class: "note" }, `${percent(same.share)} of the input, and all that a cache can have`))),
      one.cached !== null && h("div", null, h("dt", null, "From the cache"), h("dd", null, `${count(one.cached)} tokens`, h("span", { class: "note" }, "as the provider counted"))),
      h("div", null, h("dt", null, "Time between"), h("dd", null, took(Math.max(0, pause)), before.model !== one.model && h("span", { class: "note" }, "and another model")))),
    one.cached !== null && could - one.cached > Math.max(2048, input * .1) && h("p", null, `The provider read ${guess(could - one.cached)} tokens fewer from its cache than it could have. Claude's cache is gone after five minutes, others keep theirs for a time they choose, and another model or host has its own.`),
    one.cached !== null && one.cached - could > Math.max(2048, input * .1) && h("p", null, "The provider had more of it than this request shares with the one before, from another request."),
    !same.isLonger && !same.isAll && x && y && breakBox(x.kind === y.kind ? x.text : "", y.text, x.kind === y.kind ? same.letters : 0)))
  const part = (title, said, ...inside) => out.push(h("section", { class: "change" }, h("h3", null, title, h("span", { class: "note" }, said)), inside))
  // In the order in which the provider reads them.
  const oldTools = new Map(a.tools.map(tool => [tool.name, tool])), newTools = new Map(b.tools.map(tool => [tool.name, tool]))
  const changed = [...b.tools.filter(tool => oldTools.get(tool.name) !== tool), ...a.tools.filter(tool => !newTools.has(tool.name))]
  const isMoved = !changed.length && a.tools.some((tool, at) => b.tools[at] !== tool)
  part("Tools", changed.length ? plural(changed.length, "change") : isMoved ? "the same, in another order" : "no change", changed.map(tool => {
    const old = oldTools.get(tool.name), now = newTools.get(tool.name)
    return fold(sizedHead(tool.name, tool.tokens, sum(b.tools), "tools", "", !old ? "added" : !now ? "removed" : "changed"), () => old && now ? diffBox(old.text, now.text) : textBox(tool.text), changed.length < 4 && !!old && !!now)
  }))
  const [oldPrompt, newPrompt] = [a, b].map(side => side.system.map(one => one.text).join("\n\n"))
  part("Prompt", oldPrompt === newPrompt ? "no change" : `${guess(estimate(oldPrompt))} tokens before, ${guess(estimate(newPrompt))} now`, oldPrompt !== newPrompt && diffBox(oldPrompt, newPrompt, true))
  let first = 0, last = 0
  while (first < a.blocks.length && first < b.blocks.length && a.blocks[first] === b.blocks[first]) first++
  while (last < a.blocks.length - first && last < b.blocks.length - first && a.blocks.at(-1 - last) === b.blocks.at(-1 - last)) last++
  const gone = a.blocks.slice(first, a.blocks.length - last), come = b.blocks.slice(first, b.blocks.length - last), whole = sum(b.blocks)
  const isEdited = gone.length === 1 && come.length >= 1 && gone[0].kind === come[0].kind && gone[0].text && come[0].text
  const said = [come.length - (isEdited ? 1 : 0) > 0 && `${count(come.length - (isEdited ? 1 : 0))} added${last ? "" : " at the end"}`, gone.length - (isEdited ? 1 : 0) > 0 && `${count(gone.length)} removed`, isEdited && "1 changed"].filter(Boolean).join(", ") || "no change"
  part("Messages", said, h("div", { class: "folds" },
    isEdited && fold(sizedHead(nameOf(come[0], calls)[0], come[0].tokens, whole, "messages", "", "changed"), () => diffBox(gone[0].text, come[0].text), true),
    gone.slice(isEdited ? 1 : 0).map(part => blockFold(part, calls, whole, "removed", false)), come.slice(isEdited ? 1 : 0).map(part => blockFold(part, calls, whole, "added", false))))
  part("Settings", settings.length ? plural(settings.length, "change") : "no change", settings.map(key => diffBox(key in a.rest ? `${key}: ${JSON.stringify(a.rest[key], null, 2)}` : "", key in b.rest ? `${key}: ${JSON.stringify(b.rest[key], null, 2)}` : "")))
  return [h("div", { class: "tools" }, h("label", null, "Compared with ", choose), before !== one.before && one.before && h("button", { onclick: () => { state.against = null; drawDetail() } }, "Use the request before")), out]
}
function sectionAt(part, letters) {
  let name = "at its start"
  for (const section of sectionsOf(part.text)) if (section.from <= letters) name = `under "${section.title}"`
  return name
}

function answerView(one) {
  const answer = one.end?.answer
  if (!answer || (!answer.text && !answer.reasoning && !answer.tool_calls?.length)) return h("p", { class: "empty" }, one.end ? "No answer came." : "No end was recorded for this request, so its answer is not known.")
  const why = one.end["gen_ai.response.finish_reasons"]?.[0]
  return [tools(`Kept as Gambit understood it, not as it came over the line.${why ? ` The model ended with "${why}".` : ""}`, answer.text && copyButton("Copy the text", () => answer.text)),
    answer.reasoning && h("section", { class: "said-part" }, h("h3", null, "Thinking"), textBox(answer.reasoning)),
    answer.text && h("section", { class: "said-part" }, h("h3", null, "Text"), textBox(answer.text)),
    (answer.tool_calls || []).map(call => h("section", { class: "said-part" }, h("h3", null, `Calls ${call.name}`), textBox(pretty(call.arguments))))]
}

function rawView(one) {
  const body = bodyOf(one), box = h("div")
  const draw = isPretty => box.replaceChildren(textBox(isPretty ? pretty(body) : body, "text raw"))
  draw(true)
  const sent = h("button", { "aria-pressed": "false", onclick: () => { const is = sent.getAttribute("aria-pressed") !== "true"; sent.setAttribute("aria-pressed", String(is)); draw(!is) } }, "Letter by letter")
  return [tools(`The body of the request, ${sizeText(bytesOf(body))}. Its headers are not recorded, because they carry your keys.`, copyButton("Copy as sent", () => body), sent), box]
}

const VIEWS = { prompt: promptView, tools: toolsView, messages: messagesView, changes: changesView, answer: answerView, raw: rawView }

function openTab(name, isFocused) {
  state.tab = name
  history.replaceState(null, "", `#${state.chosen.span}/${name}`)
  for (const one of list.querySelectorAll(".row")) one.href = `#${one.dataset.span}/${name}`
  drawDetail()
  if (isFocused) document.getElementById(`t-${name}`).focus()
}

function follow() {
  const [span, tab] = location.hash.slice(1).split("/")
  const one = bySpan.get(span) || null
  if (VIEWS[tab]) state.tab = tab
  if (one !== state.chosen) state.against = null
  state.chosen = one
  document.body.classList.toggle("has-detail", !!one)
  drawDetail()
  mark(true)
  detail.scrollTop = 0
}

// ---- The whole page ----------------------------------------------------------------------------

function choose(step) {
  const all = [...list.querySelectorAll(".row")]
  if (!all.length) return
  const at = all.findIndex(one => one.dataset.span === state.chosen?.span)
  const next = all[at < 0 ? (step > 0 ? 0 : all.length - 1) : Math.max(0, Math.min(all.length - 1, at + step))]
  history.replaceState(null, "", next.getAttribute("href"))
  follow()
  next.focus({ preventScroll: true })
}

function start() {
  const about = recorded.about, total = name => requests.reduce((sum, one) => sum + (one[name] || 0), 0)
  document.title = `${about.title || "Conversation"}: what was sent`
  const search = h("input", { type: "search", id: "search", placeholder: "Search in everything that was sent", "aria-label": "Search in everything that was sent", autocomplete: "off", spellcheck: "false" })
  let waits
  search.addEventListener("input", () => { clearTimeout(waits); waits = setTimeout(() => { state.search = search.value.trim().toLowerCase(); drawList(); drawDetail() }, 150) })
  const purposes = [...new Set(requests.map(one => one.purpose))]
  const names = { conversation: "Conversation", agent: "Agents", side: "Side conversations", summary: "Summaries", recap: "Recaps", review: "Auto-review", cache: "Keeping the cache", search: "Searches" }
  const purpose = h("select", { "aria-label": "Show", onchange: () => { state.purpose = purpose.value; drawList() } }, h("option", { value: "" }, "All requests"), purposes.map(name => h("option", { value: name }, names[name] || name)))
  const failed = requests.filter(one => one.failed).length
  const errors = failed > 0 && h("button", { "aria-pressed": "false", onclick: () => { state.errors = !state.errors; errors.setAttribute("aria-pressed", String(state.errors)); drawList() } }, `Only ${plural(failed, "error")}`)
  const look = h("button", { onclick: () => {
    const isDark = getComputedStyle(document.documentElement).colorScheme === "dark" || (!document.documentElement.style.colorScheme && matchMedia("(prefers-color-scheme: dark)").matches)
    document.documentElement.style.colorScheme = isDark ? "light" : "dark"
    look.textContent = isDark ? "Dark colours" : "Light colours"
  } }, matchMedia("(prefers-color-scheme: dark)").matches ? "Light colours" : "Dark colours")
  const input = total("input"), cached = total("cached")
  const help = h("details", { class: "help" }, h("summary", null, "About the numbers, and keys"), h("div", null,
    h("p", null, "Input, cache and output are the provider's own counts. A ~ marks an estimate: a token for every four bytes of text, as in /context, and 1,500 for an image. Where the provider counted the whole request, a place in it is worked out as a share of that count."),
    h("p", null, "Each bar is one request, as long as its input. The line below it is grey for what the request before had sent already, and red for what comes after the first change. A provider reads tools first, then the prompt, then the messages, and its cache is good up to the first letter that differs. Other providers than Anthropic do not say in which order they read, so there it is a good guess."),
    h("p", null, "Costs are the provider's, or worked out from list prices."),
    h("p", null, h("kbd", null, "j"), " ", h("kbd", null, "k"), " or arrows: next and previous request. ", h("kbd", null, "1"), " to ", h("kbd", null, "6"), ": the tabs. ", h("kbd", null, "/"), ": search. ", h("kbd", null, "o"), ": open or close all. ", h("kbd", null, "Esc"), ": back to the list.")))
  const head = h("header", { class: "top" },
    h("div", { class: "name" }, h("h1", null, about.title || "Conversation"), h("p", { class: "note" }, `${about.project}. Recorded by Gambit ${about.version}.`)),
    h("p", { class: "totals" }, `${plural(requests.length, "request")}, ${short(input)} tokens in, `, h("b", null, `${input ? percent(cached / input) : "0%"} from the cache`), `, ${short(total("output"))} out, ${money(total("cost"))}`, failed > 0 && h("span", { class: "bad" }, `, ${plural(failed, "error")}`)),
    h("div", { class: "filters" }, search, purpose, errors, look, counted), help,
    recorded.damaged > 0 && h("p", { class: "problem" }, `${plural(recorded.damaged, "line")} of the files could not be read and ${recorded.damaged === 1 ? "is" : "are"} left out.`))
  const columns = h("div", { class: "columns", "aria-hidden": "true" }, [["time", "Time"], ["for", "For"], ["in", "Input"], ["cached", "Cached"], ["new", "New"], ["out", "Output"], ["cost", "Cost"], ["took", "Took"]].map(([name, title]) => h("span", { class: `c ${name}` }, title)))
  const key = h("ul", { class: "legend" }, KINDS.map(([kind, name]) => h("li", null, h("span", { class: `dot k-${kind}` }), name)))
  document.body.append(head, h("main", null, h("section", { class: "list", "aria-label": "All requests" }, key, columns, list), detail))
  drawList()
  addEventListener("hashchange", follow)
  addEventListener("keydown", event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const isTyping = /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName)
    if (event.key === "Escape") {
      if (isTyping && event.target === search && search.value) { search.value = ""; state.search = ""; drawList(); drawDetail() } else if (isTyping) event.target.blur()
      else if (matchMedia("(max-width: 1100px)").matches) { const old = state.chosen; location.hash = ""; if (old) setTimeout(() => document.getElementById(`r-${old.span}`)?.focus()) } else list.querySelector('.row[tabindex="0"]')?.focus()
      return
    }
    if (isTyping) return
    const inList = list.contains(event.target) || event.target === document.body
    if (event.key === "/") search.focus()
    else if (event.key === "j" || (event.key === "ArrowDown" && inList)) choose(1)
    else if (event.key === "k" || (event.key === "ArrowUp" && inList)) choose(-1)
    else if (/^[1-6]$/.test(event.key) && state.chosen) openTab(TABS[event.key - 1][0], true)
    else if (event.key === "o" && state.chosen) [...detail.querySelectorAll(".buttons button")].find(one => /^(Open|Close) all$/.test(one.textContent))?.click()
    else return
    event.preventDefault()
  })
  // With room for both, a request is open from the beginning.
  if (!bySpan.has(location.hash.slice(1).split("/")[0]) && requests.length && !matchMedia("(max-width: 1100px)").matches) history.replaceState(null, "", `#${(requests.findLast(one => one.purpose === "conversation" && !one.failed) || requests.at(-1)).span}/prompt`)
  follow()
}

start()
