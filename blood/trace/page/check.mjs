// Runs the script of the page without a browser and looks at what it says. A test of `gambit.cli` starts it
// where there is a `node`; by hand: node blood/trace/page/check.mjs
import assert from "node:assert/strict"
import fs from "node:fs"
import vm from "node:vm"

const script = fs.readFileSync(new URL("./page.js", import.meta.url), "utf8")

/** As much of a page as the script needs. */
class Node {
  constructor(tag) { Object.assign(this, { tagName: tag.toUpperCase(), childNodes: [], attributes: {}, listeners: {}, parent: null, hidden: false, scrollTop: 0, clientWidth: 700, style: { setProperty() {} }, dataset: new Proxy({}, { get: (_, name) => this.attributes[`data-${name}`] }) }) }
  get className() { return this.attributes.class || "" }
  set className(value) { this.attributes.class = value }
  get id() { return this.attributes.id || "" }
  get classList() { const all = () => this.className.split(" ").filter(Boolean); return { contains: name => all().includes(name), add: name => { if (!all().includes(name)) this.className = [...all(), name].join(" ") }, toggle: (name, on) => { this.className = [...all().filter(one => one !== name), ...(on ? [name] : [])].join(" ") } } }
  get children() { return this.childNodes.filter(one => one instanceof Node) }
  get firstChild() { return this.childNodes[0] || null }
  get textContent() { return this.childNodes.map(one => one instanceof Node ? one.textContent : one).join("") }
  set textContent(text) { this.childNodes = [String(text)] }
  append(...all) { for (const one of all) { if (one instanceof Node) one.parent = this; this.childNodes.push(one instanceof Node ? one : String(one)) } }
  prepend(...all) { const old = this.childNodes; this.childNodes = []; this.append(...all); this.childNodes.push(...old) }
  replaceChildren(...all) { this.childNodes = []; this.append(...all) }
  setAttribute(name, value) { this.attributes[name] = String(value) }
  getAttribute(name) { return this.attributes[name] ?? null }
  removeAttribute(name) { delete this.attributes[name] }
  addEventListener(name, run) { this.listeners[name] = run }
  getBoundingClientRect() { return { left: 0, top: 0, width: 700, height: 100 } }
  matches(rule) { return rule.split(",").some(one => { const [, tag, rest] = one.trim().match(/^([a-z]*)(.*)$/i); return (!tag || this.tagName === tag.toUpperCase()) && [...rest.matchAll(/\.([\w-]+)|\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]/g)].every(([, name, key, value]) => name ? this.classList.contains(name) : key in this.attributes && (value === undefined || this.attributes[key] === value)) }) }
  *all() { for (const one of this.children) { yield one; yield* one.all() } }
  querySelectorAll(rule) { const last = rule.includes(",") ? rule : rule.split(" ").at(-1); return [...this.all()].filter(one => one.matches(last)) }
  querySelector(rule) { return this.querySelectorAll(rule)[0] || null }
  contains(other) { return other === this || [...this.all()].includes(other) }
  focus() {} scrollIntoView() {} select() {} remove() {}
}

/** Opens a page with these requests. Answers with its text, and what the script knows. */
function open(requests, parts = [], about = {}, more = {}) {
  const body = new Node("body"), data = new Node("script")
  data.append(JSON.stringify({ about: { title: "T", project: "/p", version: "1", conversation: "c", source: "recorded", ...about }, damaged: 0, requests, parts, ...more }))
  const document = { body, documentElement: new Node("html"), activeElement: body, title: "", createElement: tag => new Node(tag), createElementNS: (_, tag) => new Node(tag), getElementById: id => id === "recorded" ? data : [...body.all()].find(one => one.id === id) || null }
  const window = { document, TextEncoder, Intl, setTimeout: () => 0, clearTimeout() {}, addEventListener() {}, matchMedia: () => ({ matches: false }), innerWidth: 1600, innerHeight: 900, location: { hash: "" }, ResizeObserver: class { observe() {} }, navigator: {}, getComputedStyle: () => ({}) }
  window.history = { replaceState: (_, __, hash) => { window.location.hash = hash } }
  vm.createContext(window)
  const page = vm.runInContext(`${script}\n;({ requests, state, read, tipOf, nodes, openTab, show, follow, bySpan, sameAsBefore, drawList })`, window)
  const say = rule => body.querySelector(rule)?.textContent ?? ""
  return { page, say, row: id => say(`.row[id="r-${id}"]`), look: (span, tab) => { window.location.hash = `#${span}/${tab}`; page.follow(); return say(".detail") } }
}

let now = 1.7e18
/** A request with its end. `input` is left out for one that nobody counted. */
function ask(span, messages, { input, cached = 0, step = 1, failed = false, more = {}, end = {}, answer = {}, ms = 1000 } = {}) {
  const started = now
  now += ms * 1e6
  const pieces = ['{"messages":[', ...messages.flatMap((text, at) => [...(at ? [","] : []), { value: JSON.stringify({ role: at % 2 ? "assistant" : "user", content: text }) }]), "]}"]
  return [{ kind: "start", span_id: span, start_time_unix_nano: started, attributes: { "gambit.purpose": "conversation", "gambit.step": step, "gen_ai.request.model": "m", ...more }, pieces },
    { kind: "end", span_id: span, end_time_unix_nano: now, status: { code: failed ? "error" : "ok" }, attributes: { ...(input === undefined ? {} : { "gen_ai.usage.input_tokens": input, "gen_ai.usage.cache_read.input_tokens": cached, "gen_ai.usage.output_tokens": 5, "gambit.cost_usd": 1 }), ...end }, answer }]
}

const checks = {
  "the total has only what a provider counted, and the rest stands by itself"() {
    const { say, row } = open([...ask("a", ["x".repeat(4000)], { input: 1500, cached: 750 }), ...ask("b", ["y".repeat(80000)], { failed: true }), ...ask("c", ["y".repeat(80000)], { failed: true, step: 2 })])
    assert.match(say(".totals"), /3 requests, 1,500 tokens in, 50% from the cache/)
    assert.match(say(".uncounted"), /did not count 2 requests, about ~40,000 tokens/)
    // A turn without any count has an estimate, and not a zero.
    assert.match(row("turn-b"), /~40k/)
  },
  "a first request that came from the cache is not called new"() {
    const { look } = open([...ask("a", ["hello"], { input: 1000, cached: 500 })])
    const said = look("a", "changes")
    assert.match(said, /read 500 of its 1,000 tokens from the cache all the same/)
    assert.doesNotMatch(said, /All of it is new/)
  },
  "side conversations of two runs are two, and two Gambits keep their turns"() {
    const side = run => ({ more: { "gambit.purpose": "side", "gen_ai.agent.id": "side-1", "gambit.run": run, "gambit.is_mute": true }, input: 9 }), from = run => ({ more: { "gambit.run": run } })
    const { page } = open([...ask("a", ["one"], { ...from("r1"), input: 9 }), ...ask("b", ["two"], { ...from("r2"), input: 9 }), ...ask("c", ["one", "k", "more"], { ...from("r1"), input: 9, step: 2 }), ...ask("s", [], side("r1")), ...ask("t", [], side("r2"))])
    assert.equal(page.nodes.filter(one => one.kind === "agent").length, 2)
    const turns = page.nodes.filter(one => one.kind === "turn").map(one => one.children.map(child => child.id).join())
    assert.deepEqual(Array.from(turns), ["a,c", "b"])
    assert.equal(page.bySpan.get("c").before.span, "a")
  },
  "what was not recorded is never shown as if it was"() {
    const saved = { more: { "gambit.source": "saved", "gambit.numbers": "unsure" } }
    const { look, say, row } = open([...ask("a", ["x".repeat(400)], { ...saved, input: 5000, cached: 4000 }), ...ask("b", ["x".repeat(400)], { more: { "gambit.source": "saved", "gambit.numbers": "none" }, step: 2 })], [], { source: "saved" })
    assert.match(say(".notices"), /was not recorded\..*system prompt, the tools and the exact requests are not saved.*1 request it is not certain.*For 1 answer no usage is saved/)
    assert.match(row("a"), /\?5,000/)
    for (const tab of ["prompt", "tools", "raw"]) assert.match(look("a", tab), /not recorded/)
    // What the provider counted beyond the messages.
    assert.match(look("a", "prompt"), /Not recorded, or missed by the estimate ~4,900/)
    assert.match(say(".notices"), /they have a \? before them, and cost \$1\.00 together/)
    assert.match(look("a", "messages"), /Put together from the saved conversation/)
    assert.match(look("a", "raw"), /nothing to show as it was sent/)
    assert.match(look("b", "changes"), /Whether the prompt or the tools changed is not known/)
    assert.match(look("b", "prompt"), /No usage is saved for this answer/)
  },
  "the cost is that of the usage, with searches on the web and what has no place"() {
    const saved = { "gambit.source": "saved", "gambit.numbers": "sure" }, search = id => ask(id, [], { more: { ...saved, "gambit.purpose": "search", "gambit.is_mute": true }, end: { "gambit.cost_usd": .25 } })
    const lines = [...ask("a", ["hello"], { more: saved, input: 1000 }), ...search("s"), ...search("t")]
    const { page, say, row, look } = open(lines, [], { source: "saved", spent: 1.5, searches: 2, searched: .5 })
    assert.match(say(".totals"), /3 requests, 1,000 tokens in, .*, \$1\.50/)
    assert.doesNotMatch(say(".totals"), /did not count|cannot be placed/)
    assert.match(say(".costs"), /\$0\.500 of it is for 2 searches on the web, which have no tokens\./)
    // Under the step that made it.
    assert.equal(page.nodes.find(one => one.id === "s").parent.id, "a")
    assert.doesNotMatch(row("s"), /~/)
    assert.match(look("s", "prompt"), /Cost\$0\.250/)
    // A recording has no searches, and here lacks another request.
    assert.match(open(ask("a", ["hello"], { input: 1000 }), [], { spent: 3.5, searches: 1, searched: .5 }).say(".totals"), /\$3\.50.*\$0\.500 of it is for a search .* not recorded\. \$2\.00 of it cannot be placed/)
  },
  "a price that nobody knows is not nothing"() {
    const free = { end: { "gambit.cost_usd": undefined, "gambit.cost_unknown": true }, input: 1000 }
    const { page, say, look } = open([...ask("a", ["one"], free)])
    assert.match(say(".totals"), /cost unknown/)
    assert.doesNotMatch(say(".totals") + look("a", "prompt") + page.tipOf(page.nodes.find(one => one.id === "a")).join(), /\$0/)
    assert.match(look("a", "prompt"), /Costunknown/)
    assert.match(open([...ask("a", ["one"], free), ...ask("b", ["one", "k", "two"], { input: 2000, step: 2 })]).say(".totals"), /\$1\.00.*1 request has no known price and is not included/)
    const row = (id, costs) => ({ id, title: id, project: "/p", requests: costs.map(cost => [1e12, 0, 1, 10, 0, 1, cost]) })
    const all = open([], [], { source: "overview" }, { names: ["agent", "m"], overview: [row("one", [null]), row("two", [null, 3])] })
    assert.match(all.say(".totals"), /\$3\.00.*2 requests have no known price/)
    assert.match(all.say(".all"), /one.*unknown/)
  },
  "a page that is too large all the same says so"() {
    assert.match(open(ask("a", ["one"], { input: 1 }), [], { too_large: 31e6 }).say(".notices"), /This page has 31\.0 MB, which is more than it should have/)
    assert.doesNotMatch(open(ask("a", ["one"], { input: 1 }), [], { too_large: 0 }).say(".notices"), /more than it should/)
  },
  "undone turns and failed tries are not passed over"() {
    const { look, say } = open([...ask("a", ["one"], { input: 1000, more: { "gambit.source": "saved", "gambit.numbers": "unsure", "gambit.note": "It may belong to a turn that was undone." } })], [], { source: "saved" })
    assert.match(say(".notices"), /tries that failed/)
    assert.match(look("a", "prompt"), /turn that was undone/)
    assert.doesNotMatch(look("a", "prompt"), /saved in an order that does not tell/)
  },
  "what was not recorded is told apart, and is not all called prompt"() {
    const user = text => ({ role: "user", content: text }), said = (text, thought) => ({ role: "assistant", content: text, ...(thought ? { thinking_tokens: thought } : {}) }), result = text => ({ role: "tool", tool_call_id: "1", content: text })
    const talk = [user("x".repeat(400)), said("y".repeat(400), 500), result("z".repeat(4000)), said("y".repeat(400)), { ...result("z".repeat(4000)), is_cut: true }, said("y".repeat(400)), user("x".repeat(400))]
    const build = (inputs, source = talk) => {
      const parts = source.map((one, at) => ({ part: `m${at}`, text: JSON.stringify(one) })), lengths = [1, 3, 5, 7], lines = []
      inputs.forEach((input, at) => {
        const from = at ? lengths[at - 1] : 0, pieces = at ? parts.slice(from, lengths[at]).flatMap(one => [",", { part: one.part }]) : ['{"messages":[', { part: "m0" }, "]}"]
        lines.push({ kind: "start", span_id: `q${at}`, start_time_unix_nano: now += 1e9, attributes: { "gambit.purpose": "conversation", "gambit.step": at + 1, "gambit.source": "saved", "gambit.numbers": "sure" }, pieces, ...(at ? { base: { span_id: `q${at - 1}`, first: 2 * from, last: 1 } } : {}) })
        lines.push({ kind: "end", span_id: `q${at}`, end_time_unix_nano: now, status: { code: "ok" }, attributes: { "gen_ai.usage.input_tokens": input, "gen_ai.usage.output_tokens": 1 }, answer: {} })
      })
      return open(lines, parts, { source: "saved" })
    }
    const sizes = (page, span) => { const { base, unknown, thinking, messages, results, cut, over } = page.bySpan.get(span).read.sizes; return { base, unknown, thinking, messages, results, cut, over } }
    // 300 more than the estimate in the second, 9,000 with the cut result, nothing in the last.
    const { page, look } = build([10100, 12000, 22100, 22300])
    assert.deepEqual(sizes(page, "q0"), { base: 10000, unknown: 0, thinking: 0, messages: 100, results: 0, cut: 0, over: 0 })
    assert.deepEqual(sizes(page, "q1"), { base: 10000, unknown: 0, thinking: 500, messages: 200, results: 1000, cut: 0, over: 300 })
    assert.deepEqual(sizes(page, "q2"), { base: 10000, unknown: 0, thinking: 500, messages: 300, results: 2000, cut: 9000, over: 300 })
    assert.deepEqual(sizes(page, "q3"), { base: 10000, unknown: 0, thinking: 500, messages: 500, results: 2000, cut: 9000, over: 300 })
    assert.match(look("q3", "prompt"), /Prompt and tools are about ~10,000.*~9,000 came with results that were cut.*~300 came with the messages.*That is not the prompt/)
    // A provider that drops old thinking when the user speaks again.
    assert.deepEqual(sizes(build([10100, 12000, 22100, 21800]).page, "q3"), { base: 10000, unknown: 0, thinking: 0, messages: 500, results: 2000, cut: 9000, over: 300 })
    // Where it began with much text, nothing tells how large the prompt is.
    assert.deepEqual(sizes(build([11000, 13000], [user("x".repeat(40000)), ...talk.slice(1)]).page, "q1"), { base: 0, unknown: 1400, thinking: 500, messages: 10100, results: 1000, cut: 0, over: 0 })
  },
  "requests that build on each other are the same as if each was whole"() {
    const text = at => `message ${at} ${"w".repeat(50)}`, part = at => ({ part: `p${at}` }), parts = Array.from({ length: 40 }, (_, at) => ({ part: `p${at}`, text: JSON.stringify({ role: at % 2 ? "assistant" : "user", content: text(at) }) }))
    const head = '{"model":"m","messages":[', tail = '],"stream":true}', lines = [], whole = []
    let count = 0
    const add = (span, from, pieces, base) => { lines.push({ kind: "start", span_id: span, start_time_unix_nano: now += 1e9, attributes: { "gambit.purpose": "conversation", "gambit.step": ++count }, pieces, base }); whole.push(from) }
    add("r0", 3, [head, part(0), ",", part(1), ",", part(2), tail])
    for (let at = 1; at < 12; at++) add(`r${at}`, 3 + at, [",", part(2 + at)], { span_id: `r${at - 1}`, first: 2 * (2 + at), last: 1 })
    // One goes back to an earlier state, as after a turn that was taken back, and goes on from there.
    add("back", 5, [], { span_id: "r11", first: 10, last: 1 })
    add("on", 6, [",", part(30)], { span_id: "back", first: 10, last: 1 })
    const { page, look } = open(lines, parts)
    for (const [at, one] of Array.from(page.requests).entries()) assert.equal(one.read.blocks.length, whole[at], one.span)
    assert.deepEqual(Array.from(page.bySpan.get("on").read.blocks, one => one.text), [0, 1, 2, 3, 4, 30].map(text))
    assert.equal(page.bySpan.get("r11").read.blocks.at(-1).text, text(13))
    assert.ok(page.sameAsBefore(page.bySpan.get("r5")).isLonger && !page.sameAsBefore(page.bySpan.get("back")).isLonger)
    assert.match(look("on", "raw"), /message 30/)
    assert.doesNotMatch(look("on", "raw"), /message 13 /)
  },
  "a call that is being written counts as writing"() {
    const { page } = open([...ask("a", ["go"], { input: 9, ms: 4500, end: { "gen_ai.response.time_to_first_chunk": .5 }, answer: { tool_calls: [{ id: "1", name: "write", arguments: "{}" }] } })])
    const said = page.tipOf(page.nodes.find(one => one.id === "a")).map(line => line.slice(0, 2).join(" "))
    assert.ok(said.includes("Until the first word 500 ms") && said.includes("Writing 4.0 s"), said.join("; "))
  },
}
for (const [name, run] of Object.entries(checks)) { try { run() } catch (error) { console.error(`FAILED: ${name}\n${error.message}`); process.exitCode = 1 } }
if (!process.exitCode) console.log(`${Object.keys(checks).length} checks passed`)
