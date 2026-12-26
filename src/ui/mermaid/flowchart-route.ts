import type { FlowEdge } from './flowchart-parse'
import type { FlowLayout, Rect } from './flowchart-layout'

/**
 * Finds a way for every link around the boxes. Links that share an end may run
 * together, like branches of a tree. All others only ever cross, so a line can
 * be followed from one end to the other.
 */

/** Directions as an index: up, right, down, left. */
export type Side = 0 | 1 | 2 | 3
const STEP_X = [0, 1, 0, -1] as const
const STEP_Y = [-1, 0, 1, 0] as const
const opposite = (side: number) => ((side + 2) % 4) as Side

export interface RoutedEdge {
  edge: FlowEdge
  /** From the cell next to the source to the cell next to the target. */
  path: Array<{ x: number; y: number }>
  /** Side of the source it leaves from, and of the target it arrives at. */
  leaves: Side
  arrives: Side
}

export interface Routing {
  routed: RoutedEdge[]
  /** Links there was no room for. */
  missing: FlowEdge[]
}

/** Moving down one row looks as far as two columns. */
const COST = { across: 2, down: 4, shared: 1, turn: 10, cross: 14, nearBox: 3, foreignGroup: 5, beside: 5, border: 2, otherSide: 26, backSide: 60, offCentre: 1 }

const FREE = 0
const BOX = 1
/** Part of a frame that can be crossed from above and below, or from the sides. */
const HORIZONTAL_BORDER = 2
const VERTICAL_BORDER = 3

interface Grid {
  width: number
  height: number
  cells: Uint8Array
  nearBox: Uint8Array
  /** Index into `groupIds` of the innermost group, or -1. */
  groupAt: Int16Array
}

function buildGrid(layout: FlowLayout, groupIds: readonly string[]): Grid {
  const { width, height } = layout
  const cells = new Uint8Array(width * height)
  const nearBox = new Uint8Array(width * height)
  const groupAt = new Int16Array(width * height).fill(-1)
  const each = ({ x, y, width: w, height: h }: Rect, run: (index: number, dx: number, dy: number) => void, margin = 0) => {
    for (let row = Math.max(0, y - margin); row < Math.min(height, y + h + margin); row += 1) {
      for (let column = Math.max(0, x - margin); column < Math.min(width, x + w + margin); column += 1) run(row * width + column, column - x, row - y)
    }
  }
  groupIds.forEach((id, groupIndex) => {
    const group = layout.groups.get(id)!
    each(group, (index, dx, dy) => {
      groupAt[index] = groupIndex
      const isRow = dy === 0 || dy === group.height - 1
      const isColumn = dx === 0 || dx === group.width - 1
      if (isRow && isColumn) cells[index] = BOX
      else if (isRow) cells[index] = dy === 0 && dx <= Bun.stringWidth(group.title) + 3 ? BOX : HORIZONTAL_BORDER
      else if (isColumn) cells[index] = VERTICAL_BORDER
    })
  })
  for (const node of layout.nodes.values()) {
    each(node, (index) => { nearBox[index] = 1 }, 1)
    each(node, (index) => { cells[index] = BOX })
  }
  return { width, height, cells, nearBox, groupAt }
}

/** A binary heap of states by cost. */
class Queue {
  private readonly states: number[] = []
  private readonly costs: number[] = []

  push(state: number, cost: number): void {
    let at = this.states.length
    while (at > 0) {
      const parent = (at - 1) >> 1
      if (this.costs[parent]! <= cost) break
      this.states[at] = this.states[parent]!
      this.costs[at] = this.costs[parent]!
      at = parent
    }
    this.states[at] = state
    this.costs[at] = cost
  }

  pop(): number | null {
    if (this.states.length === 0) return null
    const first = this.states[0]!
    const state = this.states.pop()!
    const cost = this.costs.pop()!
    const { length } = this.states
    if (length > 0) {
      let at = 0
      for (;;) {
        let child = 2 * at + 1
        if (child >= length) break
        if (child + 1 < length && this.costs[child + 1]! < this.costs[child]!) child += 1
        if (this.costs[child]! >= cost) break
        this.states[at] = this.states[child]!
        this.costs[at] = this.costs[child]!
        at = child
      }
      this.states[at] = state
      this.costs[at] = cost
    }
    return first
  }
}

interface Anchor {
  cell: number
  side: Side
  cost: number
}

function listAnchors(box: Rect & { title?: string }, preferred: Side, { width, height }: Grid): Anchor[] {
  const anchors: Anchor[] = []
  const middleX = box.x + (box.width - 1) / 2
  const middleY = box.y + (box.height - 1) / 2
  const add = (x: number, y: number, side: Side, offCentre: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const cost = side === preferred ? 0 : side === opposite(preferred) ? COST.backSide : COST.otherSide
    anchors.push({ cell: y * width + x, side, cost: cost + Math.floor(offCentre) * COST.offCentre })
  }
  const titleEnd = box.title === undefined ? 0 : Bun.stringWidth(box.title) + 4
  for (let x = box.x + 1; x < box.x + box.width - 1; x += 1) {
    if (x >= box.x + titleEnd) add(x, box.y - 1, 0, Math.abs(x - middleX))
    add(x, box.y + box.height, 2, Math.abs(x - middleX))
  }
  for (let y = box.y + 1; y < box.y + box.height - 1; y += 1) {
    add(box.x - 1, y, 3, 2 * Math.abs(y - middleY))
    add(box.x + box.width, y, 1, 2 * Math.abs(y - middleY))
  }
  return anchors
}

/** What runs through a cell: which links, and through which of its sides. */
interface Occupied {
  edges: number[]
  sides: number
  hasArrow: boolean
}

const VERTICAL_SIDES = 0b0101
const HORIZONTAL_SIDES = 0b1010

export function routeEdges(layout: FlowLayout, edges: readonly FlowEdge[], isVertical: boolean, isReversed: boolean): Routing {
  const groupIds = [...layout.groups.keys()]
  const grid = buildGrid(layout, groupIds)
  const { width, cells, nearBox, groupAt } = grid
  const boxOf = (id: string) => layout.nodes.get(id) ?? layout.groups.get(id)!
  const parents = new Map<string, string[]>()
  for (const [id, group] of layout.groups) parents.set(id, group.ancestors)
  for (const [id, node] of layout.nodes) {
    const inside = groupIds.filter((groupId) => {
      const group = layout.groups.get(groupId)!
      return node.x > group.x && node.x < group.x + group.width && node.y > group.y && node.y < group.y + group.height
    })
    parents.set(id, inside)
  }

  const occupied = new Map<number, Occupied>()
  const results = new Array<RoutedEdge | null>(edges.length).fill(null)
  const leaveSide: Side = isVertical ? (isReversed ? 0 : 2) : isReversed ? 3 : 1

  /** Links may run together when all of them start, or all of them end, at the same box. */
  const canJoin = (index: number, others: readonly number[]) => {
    const { from, to } = edges[index]!
    return others.every((other) => edges[other]!.from === from) || others.every((other) => edges[other]!.to === to)
  }

  const best = new Float64Array(cells.length * 4)
  const cameFrom = new Int32Array(cells.length * 4)

  const route = (index: number): RoutedEdge | null => {
    const edge = edges[index]!
    const ownGroups = new Set([edge.from, edge.to, ...parents.get(edge.from)!, ...parents.get(edge.to)!])
    const foreign = groupIds.map((id) => !ownGroups.has(id))
    /** Whether an unrelated link runs through a cell. */
    const isForeignLine = (cell: number) => !canJoin(index, occupied.get(cell)?.edges ?? [])

    best.fill(Infinity)
    const queue = new Queue()
    const visit = (cell: number, side: number, cost: number, from: number) => {
      const state = cell * 4 + side
      if (cost >= best[state]!) return
      best[state] = cost
      cameFrom[state] = from
      queue.push(state, cost)
    }
    const goals = new Map<number, Anchor[]>()
    for (const anchor of listAnchors(boxOf(edge.to), opposite(leaveSide), grid)) {
      if (cells[anchor.cell] !== FREE || isForeignLine(anchor.cell)) continue
      const known = goals.get(anchor.cell)
      if (known) known.push(anchor)
      else goals.set(anchor.cell, [anchor])
    }
    for (const { cell, side, cost } of listAnchors(boxOf(edge.from), leaveSide, grid)) {
      // Where a line of the same box already leaves, this one leaves with it.
      if (cells[cell] === FREE && !isForeignLine(cell)) visit(cell, side, occupied.has(cell) ? 0 : cost, -1)
    }

    let end: { state: number; cost: number; arrives: Side } | null = null
    for (let state = queue.pop(); state !== null; state = queue.pop()) {
      const cost = best[state]!
      if (end && cost >= end.cost) break
      const cell = state >> 2
      const heading = state & 3
      for (const goal of goals.get(cell) ?? []) {
        const total = cost + goal.cost + (heading === opposite(goal.side) ? 0 : heading === goal.side ? COST.backSide : COST.turn)
        if (!end || total < end.cost) end = { state, cost: total, arrives: goal.side }
      }

      const x = cell % width
      const onForeignLine = isForeignLine(cell)
      for (let next = 0; next < 4; next += 1) {
        if (next === opposite(heading)) continue
        const turns = next !== heading
        // A line turning on another one, or on a frame, would look joined to it.
        if (turns && (onForeignLine || cells[cell] !== FREE)) continue
        const nextX = x + STEP_X[next]!
        const target = cell + STEP_X[next]! + STEP_Y[next]! * width
        if (nextX < 0 || nextX >= width || target < 0 || target >= cells.length) continue
        const kind = cells[target]!
        const goesDown = next === 0 || next === 2
        if (kind === BOX || (kind === HORIZONTAL_BORDER && !goesDown) || (kind === VERTICAL_BORDER && goesDown)) continue

        let step: number = goesDown ? COST.down : COST.across
        const line = occupied.get(target)
        if (line) {
          if (canJoin(index, line.edges)) step = COST.shared
          else {
            if (line.hasArrow || (line.sides & (goesDown ? VERTICAL_SIDES : HORIZONTAL_SIDES)) !== 0) continue
            step += COST.cross
          }
        } else {
          // Lines right next to each other are hard to tell apart.
          const [before, after] = goesDown ? [target - 1, target + 1] : [target - width, target + width]
          const alongSides = goesDown ? VERTICAL_SIDES : HORIZONTAL_SIDES
          for (const beside of [before, after]) if (((occupied.get(beside)?.sides ?? 0) & alongSides) !== 0) step += COST.beside
        }
        if (kind !== FREE) step += COST.border
        if (nearBox[target]) step += COST.nearBox
        if (groupAt[target]! >= 0 && foreign[groupAt[target]!]) step += COST.foreignGroup
        visit(target, next, cost + step + (turns ? COST.turn : 0), state)
      }
    }
    if (!end) return null

    const path: RoutedEdge['path'] = []
    let leaves = 0
    for (let state = end.state; state !== -1; state = cameFrom[state]!) {
      path.push({ x: (state >> 2) % width, y: Math.floor((state >> 2) / width) })
      leaves = state & 3
    }
    return { edge, path: path.reverse(), leaves: leaves as Side, arrives: end.arrives }
  }

  const occupy = (index: number, { path, leaves, arrives, edge }: RoutedEdge) => {
    path.forEach((point, at) => {
      const cell = point.y * width + point.x
      const entry = occupied.get(cell) ?? { edges: [], sides: 0, hasArrow: false }
      entry.edges.push(index)
      entry.sides |= listSides(path, at, leaves, arrives)
      entry.hasArrow ||= edge.arrow && at === path.length - 1
      occupied.set(cell, entry)
    })
  }

  const distance = (edge: FlowEdge) => {
    const [from, to] = [boxOf(edge.from), boxOf(edge.to)]
    return Math.abs(from.x + from.width / 2 - to.x - to.width / 2) + 2 * Math.abs(from.y + from.height / 2 - to.y - to.height / 2)
  }
  const isDrawable = ({ from, to }: FlowEdge) => from !== to && !parents.get(from)!.includes(to) && !parents.get(to)!.includes(from)
  // Short links first: they have the least choice.
  const order = edges.map((_, index) => index).filter((index) => isDrawable(edges[index]!)).sort((left, right) => distance(edges[left]!) - distance(edges[right]!))
  const drawAll = (indexes: readonly number[]) => {
    for (const index of indexes) {
      const result = route(index)
      results[index] = result
      if (result) occupy(index, result)
    }
  }
  drawAll(order)
  // Whatever found no way goes first in a second try.
  const stuck = order.filter((index) => !results[index])
  if (stuck.length > 0) {
    occupied.clear()
    results.fill(null)
    drawAll([...stuck, ...order.filter((index) => !stuck.includes(index))])
  }
  return {
    routed: results.filter((result) => result !== null),
    missing: edges.filter((edge, index) => !results[index] && edge.from !== edge.to),
  }
}

const sideTowards = (from: { x: number; y: number }, to: { x: number; y: number }): number =>
  to.y < from.y ? 0 : to.x > from.x ? 1 : to.y > from.y ? 2 : 3

/** The sides of a cell a path goes through, as bits. */
export function listSides(path: RoutedEdge['path'], at: number, leaves: Side, arrives: Side): number {
  const previous = path[at - 1]
  const next = path[at + 1]
  return (1 << (previous ? sideTowards(path[at]!, previous) : opposite(leaves))) | (1 << (next ? sideTowards(path[at]!, next) : opposite(arrives)))
}
