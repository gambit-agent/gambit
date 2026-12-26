/**
 * Parser for the subset of mermaid `flowchart` / `graph` syntax that is worth
 * drawing in a terminal.
 *
 * Deliberately tolerant: anything it does not recognise is skipped rather than
 * failing the whole diagram, because a diagram that renders most of its nodes
 * is more useful than falling back to raw source over one exotic line.
 */

import { decodeEntities } from '../../lib/html-to-text'

export type FlowDirection = 'TD' | 'BT' | 'LR' | 'RL'

export type FlowNodeShape = 'rect' | 'round' | 'stadium' | 'diamond' | 'circle' | 'subroutine' | 'database'

export interface FlowNode {
  id: string
  /** Lines are separated by `\n`. */
  label: string
  shape: FlowNodeShape
  /** The subgraph it belongs to. */
  group?: string
}

export interface FlowGroup {
  id: string
  title: string
  direction?: FlowDirection
  parent?: string
}

export interface FlowEdge {
  /** A node or a group. */
  from: string
  to: string
  label?: string
  style: 'solid' | 'dashed' | 'thick'
  /** False for `---` style links, which carry no arrowhead. */
  arrow: boolean
}

export interface Flowchart {
  direction: FlowDirection
  nodes: FlowNode[]
  groups: FlowGroup[]
  edges: FlowEdge[]
}

const HEADER = /^(?:flowchart|graph)(?:\s+(TD|TB|BT|LR|RL))?\s*;?\s*$/i

/** Longest delimiters first, so `[[x]]` is not mistaken for `[x]` with stray brackets. */
const SHAPE_PATTERNS: ReadonlyArray<{ open: string; close: string; shape: FlowNodeShape }> = [
  { open: '(((', close: ')))', shape: 'circle' },
  { open: '([', close: '])', shape: 'stadium' },
  { open: '[[', close: ']]', shape: 'subroutine' },
  { open: '[(', close: ')]', shape: 'database' },
  { open: '((', close: '))', shape: 'circle' },
  { open: '{{', close: '}}', shape: 'diamond' },
  { open: '[/', close: '/]', shape: 'rect' },
  { open: '[\\', close: '\\]', shape: 'rect' },
  { open: '[', close: ']', shape: 'rect' },
  { open: '(', close: ')', shape: 'round' },
  { open: '{', close: '}', shape: 'diamond' },
  { open: '>', close: ']', shape: 'rect' },
]

/** `-->`, `---`, `-.->`, `==>` and their longer forms, also with `x`, `o` or `<` at an end. */
const LINK = /^<?(?:(-\.+-)|(==+)|(--+)|(-(?=>)))(>|[xo](?=[\s|]))?/u
/** The rest of `-- text -->` after its first part. */
const INLINE_LABEL = /^\s*([^|]*?)\s*(\.+-|==+|--+)(>|[xo](?=\s))?(?=[\s\w"([{]|$)/u

function normalizeLabel(value: string): string {
  const trimmed = value.trim()
  const unquoted = /^"[\s\S]*"$/.test(trimmed) && trimmed.length > 1 ? trimmed.slice(1, -1) : trimmed
  const lines = unquoted.replace(/<br\s*\/?>|\\n/gi, '\n').replace(/<\/?(?:b|i|u|em|strong|small|sub|sup|span|code)\b[^>]*>/gi, '').replaceAll('`', '').split('\n')
  return lines.map((line) => decodeEntities(line).replace(/\s+/gu, ' ').trim()).filter(Boolean).join('\n')
}

interface ParsedNodeRef {
  node: FlowNode
  /** Index just past the node reference in the source segment. */
  end: number
}

function skipSpace(segment: string, start: number): number {
  let index = start
  while (index < segment.length && /\s/u.test(segment[index]!)) index += 1
  return index
}

/**
 * Read a node reference, an id optionally followed by a shape and label, at
 * `start`. Returns null when there is no identifier there.
 */
function readNodeRef(segment: string, start: number): ParsedNodeRef | null {
  const idStart = skipSpace(segment, start)
  // A dash belongs to the id only within a word, or it would swallow the link.
  const id = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_.]|-(?=[\p{L}\p{N}_]))*/u.exec(segment.slice(idStart))?.[0]
  if (!id) return null
  let end = idStart + id.length
  let node: FlowNode = { id, label: id, shape: 'rect' }
  for (const { open, close, shape } of SHAPE_PATTERNS) {
    if (!segment.startsWith(open, end)) continue
    const textStart = end + open.length
    // Brackets within quotes belong to the label.
    const isQuoted = segment[skipSpace(segment, textStart)] === '"'
    const quoteEnd = isQuoted ? segment.indexOf('"', skipSpace(segment, textStart) + 1) : -1
    const closeIndex = segment.indexOf(close, quoteEnd === -1 ? textStart : quoteEnd + 1)
    if (closeIndex === -1) continue
    node = { id, label: normalizeLabel(segment.slice(textStart, closeIndex)) || id, shape }
    end = closeIndex + close.length
    break
  }
  // A style class.
  end += /^:::[\w-]+/u.exec(segment.slice(end))?.[0].length ?? 0
  return { node, end }
}

/** One or more nodes joined by `&`. */
function readNodeRefs(segment: string, start: number): { nodes: FlowNode[]; end: number } | null {
  const nodes: FlowNode[] = []
  let cursor = start
  for (;;) {
    const ref = readNodeRef(segment, cursor)
    if (!ref) return nodes.length > 0 ? { nodes, end: cursor } : null
    nodes.push(ref.node)
    const next = skipSpace(segment, ref.end)
    if (segment[next] !== '&') return { nodes, end: ref.end }
    cursor = next + 1
  }
}

interface ParsedLink {
  style: FlowEdge['style']
  arrow: boolean
  label?: string
  end: number
}

/** Read a link at `start`, with its label written as `-- text -->` or `-->|text|`. */
function readLink(segment: string, start: number): ParsedLink | null {
  const index = skipSpace(segment, start)
  const rest = segment.slice(index)
  // The first part of `-. text .->`.
  const dotted = /^<?-\.+(?=\s)/u.exec(rest)
  const link = dotted ? null : LINK.exec(rest)
  if (!dotted && !link) return null
  const style: FlowEdge['style'] = dotted || link![1] ? 'dashed' : link![2] ? 'thick' : 'solid'
  let end = index + (dotted ?? link)![0].length
  let arrow = Boolean(link?.[5])

  if (segment[end] === '|') {
    const closeIndex = segment.indexOf('|', end + 1)
    if (closeIndex !== -1) return { style, arrow, label: normalizeLabel(segment.slice(end + 1, closeIndex)), end: closeIndex + 1 }
  }
  if (!arrow) {
    const inline = INLINE_LABEL.exec(segment.slice(end))
    if (inline?.[1]) {
      end += inline[0].length
      arrow = Boolean(inline[3])
      return { style, arrow, label: normalizeLabel(inline[1]), end }
    }
  }
  return { style, arrow, end }
}

/** Split a line on `;`, which mermaid allows as a statement separator, except within quotes. */
function splitStatements(line: string): string[] {
  return (line.match(/(?:"[^"]*"|[^;"]|"(?=[^"]*$))+/gu) ?? []).map((part) => part.trim()).filter(Boolean)
}

function toDirection(value: string | undefined): FlowDirection | undefined {
  const direction = value?.toUpperCase()
  return direction === 'TB' ? 'TD' : (direction as FlowDirection | undefined)
}

export function parseFlowchart(source: string): Flowchart | null {
  let direction: FlowDirection | null = null
  const nodes = new Map<string, FlowNode>()
  const groups = new Map<string, FlowGroup>()
  const edges: FlowEdge[] = []
  const open: FlowGroup[] = []

  const recordNode = (node: FlowNode): void => {
    const group = open.at(-1)?.id
    const existing = nodes.get(node.id)
    if (!existing) {
      nodes.set(node.id, { ...node, group })
      return
    }
    // A later reference carrying a real shape or label wins: mermaid lets a
    // node be introduced bare in one statement and described in another.
    if (existing.label === existing.id && node.label !== node.id) existing.label = node.label
    if (existing.shape === 'rect' && node.shape !== 'rect') existing.shape = node.shape
    existing.group ??= group
  }

  for (const rawLine of source.split(/\r?\n/u)) {
    const line = rawLine.replace(/%%.*$/u, '').trim()
    if (!line) continue
    if (!direction) {
      const header = HEADER.exec(line)
      if (header) direction = toDirection(header[1]) ?? 'TD'
      continue
    }

    for (const statement of splitStatements(line)) {
      const subgraph = /^subgraph\b\s*(.*)$/iu.exec(statement)
      if (subgraph) {
        const text = subgraph[1]!.trim()
        const ref = readNodeRef(text, 0)
        // `subgraph id [Title]`, `subgraph id`, or a title of several words.
        const spaced = /^([\p{L}\p{N}_.-]+)\s*\[([\s\S]*)\]$/u.exec(text)
        const id = spaced?.[1] ?? (ref && ref.end === text.length ? ref.node.id : normalizeLabel(text)) ?? ''
        const title = spaced ? normalizeLabel(spaced[2]!) : ref && ref.end === text.length ? ref.node.label : normalizeLabel(text)
        const group: FlowGroup = { id: id || `group-${groups.size + 1}`, title: title.replaceAll('\n', ' '), parent: open.at(-1)?.id }
        groups.set(group.id, group)
        open.push(group)
        continue
      }
      if (/^end$/iu.test(statement)) {
        open.pop()
        continue
      }
      const ownDirection = /^direction\s+(TD|TB|BT|LR|RL)$/iu.exec(statement)
      if (ownDirection) {
        const group = open.at(-1)
        if (group) group.direction = toDirection(ownDirection[1])
        continue
      }
      // Styling directives carry no structure worth drawing.
      if (/^(?:style|classDef|class|linkStyle|click|direction)\b/iu.test(statement)) continue

      let previous = readNodeRefs(statement, 0)
      if (!previous) continue
      previous.nodes.forEach(recordNode)
      while (previous.end < statement.length) {
        const link = readLink(statement, previous.end)
        const target = link && readNodeRefs(statement, link.end)
        if (!link || !target) break
        target.nodes.forEach(recordNode)
        for (const from of previous.nodes) {
          for (const to of target.nodes) edges.push({ from: from.id, to: to.id, label: link.label || undefined, style: link.style, arrow: link.arrow })
        }
        previous = target
      }
    }
  }

  // A link can name a group, also before it is declared.
  for (const id of groups.keys()) nodes.delete(id)
  if (!direction || nodes.size === 0) return null
  const used = new Set<string>()
  for (const { group } of nodes.values()) {
    for (let id = group; id && !used.has(id); id = groups.get(id)?.parent) used.add(id)
  }
  return {
    direction,
    nodes: [...nodes.values()],
    // An empty group has nothing to frame.
    groups: [...groups.values()].filter(({ id }) => used.has(id)),
    edges: edges.filter(({ from, to }) => [from, to].every((id) => nodes.has(id) || used.has(id))),
  }
}
