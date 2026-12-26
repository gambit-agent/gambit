import type { FlowDirection, Flowchart, FlowEdge, FlowNode } from './flowchart-parse'

/**
 * Places the boxes of a flowchart. Each group is laid out by itself and then
 * takes part in the layout around it as one box, so what belongs together
 * stays together.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface PlacedNode extends Rect {
  id: string
  shape: FlowNode['shape']
  lines: string[]
}

export interface PlacedGroup extends Rect {
  id: string
  title: string
  /** Groups around it, innermost first. */
  ancestors: string[]
}

export interface FlowLayout {
  width: number
  height: number
  nodes: Map<string, PlacedNode>
  /** Outer groups come before the ones within them. */
  groups: Map<string, PlacedGroup>
}

export interface FlowLayoutOptions {
  maxWidth: number
  /** Labels are wrapped at this width. */
  labelWidth: number
  direction: FlowDirection
}

/** Columns between boxes next to each other, enough for a few lines to pass. */
const COLUMN_GAP = 4
/** Rows between boxes without a link between them. */
const LOOSE_ROW_GAP = 1
/** Rows a link needs: out of a box, along, and an arrowhead. */
const LINK_ROW_GAP = 3
const MAX_EXTRA_GAP = 2
const GROUP_PADDING_X = 2
/** A cell is about twice as high as wide, and wide blocks read better than high ones. */
const GOOD_ASPECT = 7

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function measureLabel(text: string): number {
  return Bun.stringWidth(text)
}

/** Break a word that is too long, after a separator where there is one, as in a path. */
function breakWord(word: string, width: number): string[] {
  const pieces: string[] = []
  let current = ''
  for (const part of word.split(/(?<=[/\\_:-])/u)) {
    if (measureLabel(current + part) <= width) {
      current += part
      continue
    }
    if (current) pieces.push(current)
    current = ''
    for (const { segment } of graphemes.segment(part)) {
      if (current && measureLabel(current + segment) > width) {
        pieces.push(current)
        current = ''
      }
      current += segment
    }
  }
  return current ? [...pieces, current] : pieces
}

export function wrapLabel(label: string, width: number): string[] {
  return label.split('\n').flatMap((line) => {
    const lines: string[] = []
    let current = ''
    for (const word of line.split(' ').flatMap((entry) => (measureLabel(entry) > width ? breakWord(entry, width) : [entry]))) {
      const joined = current ? `${current} ${word}` : word
      if (current && measureLabel(joined) > width) {
        lines.push(current)
        current = word
      } else current = joined
    }
    return [...lines, current]
  })
}

const EXTRA_PADDING: Partial<Record<FlowNode['shape'], number>> = { stadium: 1, circle: 1, subroutine: 1, diamond: 1 }

interface Item extends Rect {
  id: string
}

interface Link {
  from: number
  to: number
  /** How many links of the chart it stands for. */
  weight: number
}

/**
 * An order in which as few links as possible lead back up (Eades, Lin and
 * Smyth). In a loop, the box that leads to more than leads to it comes first.
 */
function orderByFlow(count: number, links: readonly Link[]): number[] {
  const left = new Set(Array.from({ length: count }, (_, index) => index))
  const first: number[] = []
  const last: number[] = []
  while (left.size > 0) {
    const weigh = (item: number, end: 'from' | 'to') => links.reduce((sum, link) =>
      sum + (link[end] === item && left.has(link[end === 'from' ? 'to' : 'from']) ? link.weight : 0), 0)
    const entries = [...left].map((item) => ({ item, out: weigh(item, 'from'), in: weigh(item, 'to') }))
    const ends = entries.filter((entry) => entry.out === 0 && entry.in > 0)
    if (ends.length > 0) {
      last.unshift(...ends.map(({ item }) => item))
      for (const { item } of ends) left.delete(item)
      continue
    }
    const next = entries.find((entry) => entry.in === 0) ?? entries.reduce((best, entry) => (entry.out - entry.in > best.out - best.in ? entry : best))
    first.push(next.item)
    left.delete(next.item)
  }
  return [...first, ...last]
}

/** The order in which following the links from the first box on comes back from each box, reversed. */
function orderByReading(count: number, links: readonly Link[]): number[] {
  const seen = new Set<number>()
  const order: number[] = []
  const visit = (item: number) => {
    if (seen.has(item)) return
    seen.add(item)
    for (const { from, to } of links.toReversed()) if (from === item) visit(to)
    order.unshift(item)
  }
  for (let item = count - 1; item >= 0; item -= 1) if (!links.some(({ to }) => to === item)) visit(item)
  for (let item = 0; item < count; item += 1) visit(item)
  return order
}

/** Rank by longest path, leaving out the links that lead back. */
function rankItems(count: number, links: readonly Link[]): number[] {
  const isForward = (order: readonly number[]) => {
    const position = new Map(order.map((item, index) => [item, index]))
    return ({ from, to }: Link) => position.get(from)! < position.get(to)!
  }
  const backWeight = (order: readonly number[]) => links.filter((link) => !isForward(order)(link)).reduce((sum, { weight }) => sum + weight, 0)
  // A loop starts where the author started, unless that turns more links around.
  const [reading, flow] = [orderByReading(count, links), orderByFlow(count, links)]
  const order = backWeight(reading) <= backWeight(flow) ? reading : flow
  const forward = links.filter(isForward(order))
  const ranks = new Array<number>(count).fill(0)
  for (const item of order) {
    for (const { from, to } of forward) if (from === item) ranks[to] = Math.max(ranks[to]!, ranks[item]! + 1)
  }
  // What nothing leads to belongs right before what it leads to.
  for (let item = 0; item < count; item += 1) {
    const next = forward.filter(({ from }) => from === item).map(({ to }) => ranks[to]!)
    if (next.length > 0 && !forward.some(({ to }) => to === item)) ranks[item] = Math.min(...next) - 1
  }
  return ranks
}

const average = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/** Order the items of each rank by where their neighbours are, to avoid crossings. */
function orderRanks(ranks: number[][], neighbours: readonly number[][]): void {
  const position = new Map<number, number>()
  const place = (rank: number[]) => rank.forEach((item, index) => position.set(item, (index + 0.5) / rank.length))
  ranks.forEach(place)
  for (let pass = 0; pass < 6; pass += 1) {
    for (const rank of pass % 2 ? ranks.toReversed() : ranks) {
      const wanted = new Map(rank.map((item) => {
        const others = neighbours[item]!.filter((other) => !rank.includes(other)).map((other) => position.get(other)!)
        return [item, others.length > 0 ? average(others) : position.get(item)!]
      }))
      rank.sort((left, right) => wanted.get(left)! - wanted.get(right)!)
      place(rank)
    }
  }
}

/** Positions along a row as close to the wanted centres as the order and gaps allow. */
function spreadRow(sizes: readonly number[], centres: readonly number[], gap: number): number[] {
  const starts = centres.map((centre, index) => centre - sizes[index]! / 2)
  const pushedRight = [...starts]
  for (let index = 1; index < sizes.length; index += 1) {
    pushedRight[index] = Math.max(pushedRight[index]!, pushedRight[index - 1]! + sizes[index - 1]! + gap)
  }
  const pushedLeft = [...starts]
  for (let index = sizes.length - 2; index >= 0; index -= 1) {
    pushedLeft[index] = Math.min(pushedLeft[index]!, pushedLeft[index + 1]! - sizes[index]! - gap)
  }
  return starts.map((_, index) => (pushedRight[index]! + pushedLeft[index]!) / 2)
}

const rowWidth = (row: readonly Item[], gap: number) => row.reduce((sum, { width }) => sum + width + gap, -gap)

/** Break a row that is wider than the limit into several. */
function wrapRow(row: readonly Item[], limit: number, gap: number): Item[][] {
  const rows: Item[][] = [[]]
  for (const item of row) {
    if (rows.at(-1)!.length > 0 && rowWidth([...rows.at(-1)!, item], gap) > limit) rows.push([])
    rows.at(-1)!.push(item)
  }
  return rows
}

/** Boxes without links between them, in as many columns as make a well-shaped block. */
function placeLoose(items: readonly Item[], limit: number, rowGap: number): { width: number; height: number } {
  let best: { rows: Item[][]; score: number } | null = null
  for (let columns = 1; columns <= items.length; columns += 1) {
    const rows = Array.from({ length: Math.ceil(items.length / columns) }, (_, index) => items.slice(index * columns, (index + 1) * columns))
    const width = Math.max(...rows.map((row) => rowWidth(row, COLUMN_GAP)))
    if (columns > 1 && width > limit) break
    const height = rows.reduce((sum, row) => sum + Math.max(...row.map((item) => item.height)) + rowGap, -rowGap)
    const score = Math.abs(Math.log(width / height / GOOD_ASPECT))
    if (!best || score < best.score) best = { rows, score }
  }
  let y = 0
  let width = 0
  for (const row of best!.rows) {
    let x = 0
    for (const item of row) {
      item.x = x
      item.y = y
      x += item.width + COLUMN_GAP
    }
    width = Math.max(width, x - COLUMN_GAP)
    y += Math.max(...row.map(({ height }) => height)) + rowGap
  }
  return { width, height: y - rowGap }
}

interface Crossing {
  /** Items at the ends of the original links. */
  from: number
  to: number
  source: string
  labelWidth: number
}

function groupBy<T>(entries: readonly T[], key: (entry: T) => number): T[][] {
  const result: T[][] = []
  for (const entry of entries) (result[key(entry)] ??= []).push(entry)
  return result.filter(Boolean)
}

/** Boxes with links between them, rank by rank. */
function placeLinked(items: readonly Item[], links: readonly Link[], crossings: readonly Crossing[], limit: number, direction: FlowDirection): { width: number; height: number } {
  const isVertical = direction === 'TD' || direction === 'BT'
  const neighbours = items.map((_, index) => links.flatMap(({ from, to }) => (from === index ? [to] : to === index ? [from] : [])))
  const rankOf = rankItems(items.length, links)
  const ranks = groupBy(items.map((_, index) => index), (index) => rankOf[index]!)
  orderRanks(ranks, neighbours)
  let rows = ranks.map((rank) => rank.map((index) => items[index]!))
  if (isVertical) rows = rows.flatMap((row) => wrapRow(row, limit, COLUMN_GAP))
  if (direction === 'BT' || direction === 'RL') rows.reverse()
  const rowOf = new Map(rows.flatMap((row, index) => row.map((item) => [item, index] as const)))

  /** Room for the links between a row and the next. */
  const gapAfter = (index: number): number => {
    const passing = crossings.filter(({ from, to }) => {
      const [left, right] = [rowOf.get(items[from]!)!, rowOf.get(items[to]!)!]
      const [upper, lower] = [Math.min(left, right), Math.max(left, right)]
      // One that only passes through can go straight.
      return upper <= index && lower > index && (upper === index || lower === index + 1)
    })
    const extra = Math.min(MAX_EXTRA_GAP, new Set(passing.map(({ source }) => source)).size - 1)
    if (isVertical) return LINK_ROW_GAP + Math.max(0, extra)
    return LINK_ROW_GAP + 2 + Math.max(0, extra) + Math.max(0, ...passing.map(({ labelWidth }) => labelWidth))
  }

  const [size, across, start, startAcross] = isVertical ? (['height', 'width', 'y', 'x'] as const) : (['width', 'height', 'x', 'y'] as const)
  const gapAcross = isVertical ? COLUMN_GAP : LOOSE_ROW_GAP + 1
  let offset = 0
  rows.forEach((row, index) => {
    const depth = Math.max(...row.map((item) => item[size]))
    for (const item of row) item[start] = offset + Math.floor((depth - item[size]) / 2)
    offset += depth + (index < rows.length - 1 ? gapAfter(index) : 0)
  })

  const total = (row: readonly Item[]) => row.reduce((sum, item) => sum + item[across] + gapAcross, -gapAcross)
  const widest = Math.max(...rows.map(total))
  const centres = new Map<Item, number>()
  for (const row of rows) {
    let at = (widest - total(row)) / 2
    for (const item of row) {
      centres.set(item, at + item[across] / 2)
      at += item[across] + gapAcross
    }
  }
  const centred = new Map(centres)
  // Move boxes towards what they are linked with, so that lines run straight.
  for (let pass = 0; pass < 8; pass += 1) {
    for (const row of pass % 2 ? rows.toReversed() : rows) {
      const wanted = row.map((item) => {
        const linked = neighbours[items.indexOf(item)]!.map((index) => centres.get(items[index]!)!)
        return linked.length > 0 ? average(linked) : centres.get(item)!
      })
      spreadRow(row.map((item) => item[across]), wanted, gapAcross).forEach((at, index) => centres.set(row[index]!, at + row[index]![across] / 2))
    }
  }
  const extent = (from: ReadonlyMap<Item, number>) => {
    const starts = [...from].map(([item, centre]) => Math.round(centre - item[across] / 2))
    const ends = [...from].map(([item, centre]) => Math.round(centre - item[across] / 2) + item[across])
    return { first: Math.min(...starts), length: Math.max(...ends) - Math.min(...starts) }
  }
  const chosen = isVertical && extent(centres).length > limit ? centred : centres
  const { first, length } = extent(chosen)
  for (const [item, centre] of chosen) item[startAcross] = Math.round(centre - item[across] / 2) - first
  return isVertical ? { width: length, height: offset } : { width: offset, height: length }
}

export function layoutFlowchart(chart: Flowchart, options: FlowLayoutOptions): FlowLayout | null {
  const parentOf = new Map<string, string | undefined>([
    ...chart.nodes.map(({ id, group }) => [id, group] as const),
    ...chart.groups.map(({ id, parent }) => [id, parent] as const),
  ])
  const ancestorsOf = (id: string): string[] => {
    const parent = parentOf.get(id)
    return parent === undefined ? [] : [parent, ...ancestorsOf(parent)]
  }
  /** Where each box is first written, which is the order authors think in. */
  const declared = new Map<string, number>(chart.nodes.map(({ id }, index) => [id, index]))
  for (const { id } of chart.groups.toReversed()) {
    declared.set(id, Math.min(...[...parentOf].filter(([, parent]) => parent === id).map(([child]) => declared.get(child) ?? Infinity)) - 0.5)
  }
  const nodes = new Map<string, PlacedNode>()
  const groups = new Map<string, PlacedGroup>()

  /** Lay out what is directly within a group, or the whole chart, with everything below it. */
  const layOut = (groupId: string | undefined, limit: number, direction: FlowDirection): { width: number; height: number } => {
    const childNodes = chart.nodes.filter(({ group }) => group === groupId)
    const childGroups = chart.groups.filter(({ parent }) => parent === groupId)
    const ids = [...childNodes, ...childGroups].map(({ id }) => id).sort((left, right) => declared.get(left)! - declared.get(right)!)

    // A link between boxes further down is one between the children they are in.
    const childOf = (id: string): number => ids.indexOf([id, ...ancestorsOf(id)].find((candidate) => ids.includes(candidate)) ?? '')
    const crossings = chart.edges.flatMap((edge: FlowEdge): Crossing[] => {
      const [from, to] = [childOf(edge.from), childOf(edge.to)]
      return from === -1 || to === -1 || from === to ? [] : [{ from, to, source: edge.from, labelWidth: edge.label ? measureLabel(edge.label) : 0 }]
    })
    const linksByEnds = new Map<string, Link>()
    for (const { from, to } of crossings) {
      const link = linksByEnds.get(`${from}-${to}`)
      if (link) link.weight += 1
      else linksByEnds.set(`${from}-${to}`, { from, to, weight: 1 })
    }
    const links = [...linksByEnds.values()]
    const hasTouched = chart.edges.some(({ from, to }) => [from, to].some((id) => childOf(id) !== -1 && id !== groupId))

    const items = ids.map((id): Item => {
      const node = childNodes.find((entry) => entry.id === id)
      if (node) {
        const lines = wrapLabel(node.label, options.labelWidth)
        const width = Math.max(...lines.map(measureLabel)) + 4 + 2 * (EXTRA_PADDING[node.shape] ?? 0)
        // Odd widths have a middle column, which keeps chains of boxes straight.
        return { id, x: 0, y: 0, width: width + (width % 2 ? 0 : 1), height: lines.length + 2 }
      }
      const group = childGroups.find((entry) => entry.id === id)!
      const inner = layOut(id, limit - 2 * GROUP_PADDING_X - 2, group.direction ?? direction)
      return { id, x: 0, y: 0, width: Math.max(inner.width + 2 * GROUP_PADDING_X + 2, measureLabel(group.title) + 6), height: inner.height + 4 }
    })

    const linkedIndexes = items.map((_, index) => index).filter((index) => links.some(({ from, to }) => from === index || to === index))
    const linkedItems = linkedIndexes.map((index) => items[index]!)
    const looseItems = items.filter((_, index) => !linkedIndexes.includes(index))
    const toLinked = (index: number) => linkedIndexes.indexOf(index)
    const linkedSize = linkedItems.length > 0
      ? placeLinked(
          linkedItems,
          links.map((link) => ({ ...link, from: toLinked(link.from), to: toLinked(link.to) })),
          crossings.map((crossing) => ({ ...crossing, from: toLinked(crossing.from), to: toLinked(crossing.to) })),
          limit, direction,
        )
      : { width: 0, height: 0 }
    let size = linkedSize
    if (looseItems.length > 0) {
      const looseSize = placeLoose(looseItems, Math.max(linkedSize.width, limit), hasTouched ? LINK_ROW_GAP : LOOSE_ROW_GAP)
      const width = Math.max(linkedSize.width, looseSize.width)
      const top = linkedItems.length > 0 ? linkedSize.height + 2 : 0
      for (const item of linkedItems) item.x += Math.floor((width - linkedSize.width) / 2)
      for (const item of looseItems) {
        item.x += Math.floor((width - looseSize.width) / 2)
        item.y += top
      }
      size = { width, height: top + looseSize.height }
    }

    for (const item of items) {
      const node = childNodes.find(({ id }) => id === item.id)
      if (node) nodes.set(item.id, { ...item, shape: node.shape, lines: wrapLabel(node.label, options.labelWidth) })
      else {
        const { title } = childGroups.find(({ id }) => id === item.id)!
        groups.set(item.id, { ...item, title, ancestors: ancestorsOf(item.id) })
      }
    }
    return size
  }

  const { width, height } = layOut(undefined, options.maxWidth, options.direction)
  if (width > options.maxWidth) return null

  // Positions are relative to the group so far.
  const outerFirst = [...groups.values()].sort((left, right) => left.ancestors.length - right.ancestors.length)
  const moveInto = (item: Rect, id: string) => {
    const parent = groups.get(parentOf.get(id) ?? '')
    if (!parent) return
    item.x += parent.x + 1 + GROUP_PADDING_X
    item.y += parent.y + 2
  }
  for (const group of outerFirst) moveInto(group, group.id)
  for (const node of nodes.values()) moveInto(node, node.id)
  return { width, height, nodes, groups: new Map(outerFirst.map((group) => [group.id, group])) }
}
