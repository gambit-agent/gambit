export interface ItemRange {
  start: number
  /** Exclusive. */
  end: number
}

interface VisibleRangeInput {
  /** Rows of every item, measured or estimated. */
  rows: readonly number[]
  /** Empty rows between two items. */
  gap: number
  /** First row in view, or null to follow the end. */
  top: number | null
  viewportRows: number
  /** Kept for as long as it covers enough, so that scrolling does not change it row by row. */
  previous?: ItemRange | null
}

/** Rows that items `from` up to `to` take, each with the gap after it. */
export function sumRows(rows: readonly number[], gap: number, from: number, to: number): number {
  let sum = 0
  for (let index = from; index < to; index += 1) sum += rows[index]! + gap
  return sum
}

/** Which items to build: those in view, and about a screen more on both sides. */
export function getVisibleRange({ rows, gap, top, viewportRows, previous }: VisibleRangeInput): ItemRange {
  const viewport = Math.max(1, viewportRows)
  const first = top ?? Math.max(0, sumRows(rows, gap, 0, rows.length) - gap - viewport)

  const cover = (margin: number): ItemRange => {
    const from = first - margin
    const to = first + viewport + margin
    let start = 0
    let offset = 0
    while (start < rows.length - 1 && offset + rows[start]! + gap <= from) {
      offset += rows[start]! + gap
      start += 1
    }
    let end = start
    while (end < rows.length && (end === start || offset < to)) {
      offset += rows[end]! + gap
      end += 1
    }
    return { start, end: top === null ? rows.length : end }
  }

  const wanted = cover(viewport)
  if (!previous) return wanted
  const kept = { start: previous.start, end: top === null ? rows.length : Math.min(previous.end, rows.length) }
  const needed = cover(Math.ceil(viewport / 2))
  const most = cover(viewport * 2)
  const isEnough = kept.start <= needed.start && kept.end >= needed.end
  return isEnough && kept.start >= most.start && kept.end <= most.end ? kept : wanted
}
