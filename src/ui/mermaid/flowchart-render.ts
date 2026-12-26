import type { FlowDirection, Flowchart, FlowEdge, FlowNodeShape } from './flowchart-parse'
import { type FlowLayout, type FlowLayoutOptions, layoutFlowchart, measureLabel, type Rect, wrapLabel } from './flowchart-layout'
import { listSides, routeEdges, type RoutedEdge, type Side } from './flowchart-route'

/** Draws a laid out flowchart as lines of text, with what each piece is for colouring it. */

export type DiagramPart = 'box' | 'text' | 'frame' | 'title' | 'link' | 'label'

export interface DiagramSpan {
  text: string
  part: DiagramPart
  /** Links from the same box have the same number, others differ where possible. */
  hue?: number
}

export type DiagramLine = DiagramSpan[]

/** Different colours for links, before they repeat. */
export const LINK_HUES = 5

/** Space around the boxes for links that go around them. */
const MARGIN_X = 5
const MARGIN_Y = 2

/** Line pieces by the sides they connect: up 1, right 2, down 4, left 8. */
const SOLID = [' ', '│', '─', '└', '│', '│', '┌', '├', '─', '┘', '─', '┴', '┐', '┤', '┬', '┼'] as const
const DASHED = [' ', '╎', '╌', '└', '╎', '╎', '┌', '├', '╌', '┘', '╌', '┴', '┐', '┤', '┬', '┼'] as const
const ARROWS = ['▼', '◀', '▲', '▶'] as const
/** Where a link leaves a box, by side. */
const EXITS = ['┴', '├', '┬', '┤'] as const

/**
 * Shapes are told apart by their corners: a true diamond or cylinder costs many
 * rows in a terminal and buys little.
 */
const SQUARE = ['┌', '┐', '└', '┘'] as const
const ROUND = ['╭', '╮', '╰', '╯'] as const
const CORNERS: Record<FlowNodeShape, readonly [string, string, string, string]> = {
  rect: SQUARE, subroutine: SQUARE, round: ROUND, stadium: ROUND, circle: ROUND, database: ROUND, diamond: ['╱', '╲', '╲', '╱'],
}

interface Cell {
  text: string
  part: DiagramPart
  hue?: number
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

class Drawing {
  private readonly cells: Array<Cell | null>

  constructor(readonly width: number, readonly height: number) {
    this.cells = new Array<Cell | null>(width * height).fill(null)
  }

  set(x: number, y: number, text: string, part: DiagramPart, hue?: number): void {
    if (x >= 0 && y >= 0 && x < this.width && y < this.height) this.cells[y * this.width + x] = { text, part, hue }
  }

  isEmpty(x: number, y: number, length: number): boolean {
    if (x < 0 || y < 0 || y >= this.height || x + length > this.width) return false
    for (let at = x; at < x + length; at += 1) if (this.cells[y * this.width + at]) return false
    return true
  }

  write(x: number, y: number, text: string, part: DiagramPart, hue?: number): void {
    let at = x
    for (const { segment } of graphemes.segment(text)) {
      this.set(at, y, segment, part, hue)
      // A wide character covers the next cell, too.
      for (let extra = 1; extra < measureLabel(segment); extra += 1) this.set(at + extra, y, '', part, hue)
      at += Math.max(1, measureLabel(segment))
    }
  }

  frame({ x, y, width, height }: Rect, corners: readonly [string, string, string, string], part: DiagramPart): void {
    const [right, bottom] = [x + width - 1, y + height - 1]
    for (let at = x + 1; at < right; at += 1) for (const row of [y, bottom]) this.set(at, row, '─', part)
    for (let at = y + 1; at < bottom; at += 1) for (const column of [x, right]) this.set(column, at, '│', part)
    this.set(x, y, corners[0], part)
    this.set(right, y, corners[1], part)
    this.set(x, bottom, corners[2], part)
    this.set(right, bottom, corners[3], part)
  }

  toLines(): DiagramLine[] {
    const lines = Array.from({ length: this.height }, (_, y): DiagramLine => {
      const line: DiagramLine = []
      for (const cell of this.cells.slice(y * this.width, (y + 1) * this.width)) {
        const { text, part, hue } = cell ?? { text: ' ', part: line.at(-1)?.part ?? 'text', hue: line.at(-1)?.hue }
        const last = line.at(-1)
        if (last && last.part === part && last.hue === hue) last.text += text
        else line.push({ text, part, hue })
      }
      const last = line.at(-1)
      if (last) last.text = last.text.trimEnd()
      return line.filter(({ text }) => text)
    })
    const isBlank = (line: DiagramLine) => line.every(({ text }) => !text.trim())
    while (lines[0] && isBlank(lines[0])) lines.shift()
    while (lines.length > 0 && isBlank(lines.at(-1)!)) lines.pop()
    // The margin is only as wide as it has to be.
    const indent = Math.min(...lines.filter((line) => !isBlank(line)).map((line) => /^ */.exec(line.map(({ text }) => text).join(''))![0].length))
    return lines.map((line) => {
      let left = indent
      return line.flatMap((span): DiagramSpan[] => {
        const cut = Math.min(left, span.text.length)
        left -= cut
        return span.text.length > cut ? [{ ...span, text: span.text.slice(cut) }] : []
      })
    })
  }
}

function drawLinks(drawing: Drawing, routed: readonly RoutedEdge[], hueOf: (edge: FlowEdge) => number): void {
  const cells = new Map<string, Array<{ route: RoutedEdge; sides: number }>>()
  for (const route of routed) {
    route.path.forEach(({ x, y }, at) => {
      const key = `${x},${y}`
      const entry = { route, sides: listSides(route.path, at, route.leaves, route.arrives) }
      const known = cells.get(key)
      if (known) known.push(entry)
      else cells.set(key, [entry])
    })
  }
  for (const [key, entries] of cells) {
    const [x = 0, y = 0] = key.split(',').map(Number)
    const { from, to } = entries[0]!.route.edge
    const isJoined = entries.every(({ route }) => route.edge.from === from) || entries.every(({ route }) => route.edge.to === to)
    // Where links only cross, the vertical one stays whole and the other passes behind it.
    const shown = isJoined ? entries : entries.filter(({ sides }) => (sides & 0b0101) !== 0)
    const sides = shown.reduce((sum, entry) => sum | entry.sides, 0)
    const { edge } = shown[0]!.route
    const isDashed = shown.every(({ route }) => route.edge.style === 'dashed')
    drawing.set(x, y, (isDashed ? DASHED : SOLID)[sides]!, 'link', hueOf(edge))
  }
}

/** Write a label into or beside a link of its own. False when there is no room. */
function drawLabel(drawing: Drawing, { path }: RoutedEdge, label: string, hue: number, isShared: (x: number, y: number) => boolean): boolean {
  const length = measureLabel(label)
  /** Straight pieces, as the first and last index. */
  const runs: Array<[number, number]> = []
  for (let start = 0; start < path.length - 1;) {
    const isRow = path[start]!.y === path[start + 1]!.y
    let end = start + 1
    while (end + 1 < path.length && (path[end + 1]!.y === path[end]!.y) === isRow) end += 1
    runs.push([start, end])
    start = end
  }
  for (const [start, end] of runs.filter(([from, to]) => path[from]!.y === path[to]!.y)) {
    const own = path.slice(start + 1, end).filter(({ x, y }) => !isShared(x, y))
    if (own.length < length + 4 || Math.abs(own.at(-1)!.x - own[0]!.x) !== own.length - 1) continue
    const x = Math.min(own[0]!.x, own.at(-1)!.x) + Math.floor((own.length - length - 2) / 2)
    drawing.write(x, own[0]!.y, ` ${label} `, 'label', hue)
    return true
  }
  // Next to the arrow first, which says best which link is meant.
  for (const { x, y } of path.toReversed()) {
    if (isShared(x, y)) continue
    for (const at of [x + 2, x - length - 1]) {
      if (drawing.isEmpty(at - 1, y, length + 2)) {
        drawing.write(at, y, label, 'label', hue)
        return true
      }
    }
  }
  return false
}

export interface FlowchartDrawing {
  lines: DiagramLine[]
  /** Links that had to be written out below the drawing. */
  unrouted: number
}

export function drawFlowchart(chart: Flowchart, options: FlowLayoutOptions): FlowchartDrawing | null {
  const placed = layoutFlowchart(chart, options)
  if (!placed) return null
  const margin = Math.min(MARGIN_X, Math.floor((options.maxWidth - placed.width) / 2))
  const layout = addMargin(placed, margin, MARGIN_Y)
  const isVertical = options.direction === 'TD' || options.direction === 'BT'
  const { routed, missing } = routeEdges(layout, chart.edges, isVertical, options.direction === 'BT' || options.direction === 'RL')

  const sources = [...new Set(chart.edges.map(({ from }) => from))]
  const hueOf = ({ from }: FlowEdge) => sources.indexOf(from) % LINK_HUES
  const drawing = new Drawing(layout.width, layout.height)
  for (const group of layout.groups.values()) {
    drawing.frame(group, ROUND, 'frame')
    drawing.write(group.x + 2, group.y, ` ${group.title} `, 'title')
  }
  drawLinks(drawing, routed, hueOf)
  for (const node of layout.nodes.values()) {
    drawing.frame(node, CORNERS[node.shape], 'box')
    node.lines.forEach((line, index) => {
      drawing.write(node.x + Math.floor((node.width - measureLabel(line)) / 2), node.y + 1 + index, line, 'text')
      if (node.shape !== 'subroutine') return
      drawing.set(node.x + 1, node.y + 1 + index, '│', 'box')
      drawing.set(node.x + node.width - 2, node.y + 1 + index, '│', 'box')
    })
  }
  const uses = new Map<string, number>()
  for (const { path } of routed) for (const { x, y } of path) uses.set(`${x},${y}`, (uses.get(`${x},${y}`) ?? 0) + 1)
  for (const { edge, path, leaves, arrives } of routed) {
    const markEnd = (point: { x: number; y: number }, side: Side, id: string) => {
      const [dx, dy] = [[0, 1], [-1, 0], [0, -1], [1, 0]][side]!
      drawing.set(point.x + dx!, point.y + dy!, EXITS[side], layout.nodes.has(id) ? 'box' : 'frame')
    }
    markEnd(path[0]!, leaves, edge.from)
    if (edge.arrow) drawing.set(path.at(-1)!.x, path.at(-1)!.y, ARROWS[arrives], 'link', hueOf(edge))
    else markEnd(path.at(-1)!, arrives, edge.to)
  }

  const nameOf = (id: string) => (layout.nodes.get(id)?.lines[0] ?? layout.groups.get(id)?.title ?? id)
  const notes: DiagramLine[] = missing.flatMap((edge) => describeLink(edge, nameOf, hueOf(edge), options.maxWidth))
  for (const route of routed) {
    const { edge } = route
    if (edge.label && !drawLabel(drawing, route, edge.label.replaceAll('\n', ' '), hueOf(edge), (x, y) => (uses.get(`${x},${y}`) ?? 0) > 1)) {
      notes.push(...describeLink(edge, nameOf, hueOf(edge), options.maxWidth))
    }
  }
  for (const edge of chart.edges) if (edge.from === edge.to) notes.push(...describeLink(edge, nameOf, hueOf(edge), options.maxWidth))
  const lines = drawing.toLines()
  return { lines: notes.length > 0 ? [...lines, [], ...notes] : lines, unrouted: missing.length }
}

/** Nothing the author wrote is lost when it does not fit into the drawing. */
function describeLink({ from, to, label, arrow }: FlowEdge, nameOf: (id: string) => string, hue: number, width: number): DiagramLine[] {
  const text = `${nameOf(from)} ${arrow ? '→' : '─'} ${nameOf(to)}${label ? `: ${label.replaceAll('\n', ' ')}` : ''}`
  return wrapLabel(text, width).map((line) => [{ text: line, part: 'label', hue }])
}

function addMargin(layout: FlowLayout, x: number, y: number): FlowLayout {
  const move = <T extends Rect>(entries: Map<string, T>) => new Map([...entries].map(([id, box]) => [id, { ...box, x: box.x + x, y: box.y + y }]))
  return { width: layout.width + 2 * x, height: layout.height + 2 * y, nodes: move(layout.nodes), groups: move(layout.groups) }
}

/** Widths to wrap labels at, tried until the drawing fits. */
const LABEL_WIDTHS = [40, 28, 20, 14] as const
/** Beyond this, a drawing says less than its source and takes long to route. */
const MAX_NODES = 120

export function renderFlowchart(chart: Flowchart, maxWidth: number): DiagramLine[] | null {
  if (chart.nodes.length > MAX_NODES) return null
  // A chart that is too wide from left to right may well fit from top to bottom.
  const upright: Partial<Record<FlowDirection, FlowDirection>> = { LR: 'TD', RL: 'BT' }
  const directions = [chart.direction, upright[chart.direction]].filter((direction) => direction !== undefined)
  let best: FlowchartDrawing | null = null
  for (const direction of directions) {
    for (const labelWidth of LABEL_WIDTHS) {
      const drawing = drawFlowchart(chart, { maxWidth, labelWidth, direction })
      if (drawing && (!best || drawing.unrouted < best.unrouted)) best = drawing
      if (best?.unrouted === 0) return best.lines
    }
  }
  return best?.lines ?? null
}
