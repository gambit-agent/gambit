import type { BoxRenderable, ScrollBoxRenderable } from '@opentui/core'
import { useRenderer } from '@opentui/react'
import { type RefObject, useCallback, useLayoutEffect, useReducer, useRef } from 'react'

import { getVisibleRange, type ItemRange, sumRows } from './visible-range'

/** A selection stays after it was copied, and must not make the list grow for hours. */
const MAX_KEPT_FOR_SELECTION = 300

interface VisibleItemsOptions<Item> {
  scrollboxRef: RefObject<ScrollBoxRenderable | null>
  items: readonly Item[]
  getKey: (item: Item) => string
  /** A guess at the rows of an item that was never on screen. */
  estimateRows: (item: Item, columns: number) => number
  gap: number
  /** Measured rows are only good for as long as this stays the same. */
  layoutKey: string
}

interface VisibleItems extends ItemRange {
  /** Rows to leave empty for the items that are not built. */
  rowsAbove: number
  rowsBelow: number
  /** Connects an item to its box, to measure it. */
  setNode: (key: string, node: BoxRenderable | null) => void
}

/**
 * Builds only the items near the part of a scrollbox that is in view. A long
 * conversation would otherwise keep thousands of boxes and text buffers alive
 * and lay all of them out on every change.
 *
 * Follows the end while the scrollbox is there. Further up, whatever is in view
 * stays where it is when items above turn out larger or smaller than estimated.
 */
export function useVisibleItems<Item>({ scrollboxRef, items, getKey, estimateRows, gap, layoutKey }: VisibleItemsOptions<Item>): VisibleItems {
  const renderer = useRenderer()
  const [, refresh] = useReducer((count: number) => count + 1, 0)
  const nodes = useRef(new Map<string, BoxRenderable>())
  const measured = useRef({ layout: '', rows: new Map<string, number>() })
  const shown = useRef<ItemRange | null>(null)
  const followsEnd = useRef(true)
  const releaseAnchor = useRef<(() => void) | null>(null)

  const box = scrollboxRef.current
  const columns = box?.viewport.width || renderer.width

  const getRows = (): number[] => {
    const layout = `${layoutKey} ${columns}`
    if (measured.current.layout !== layout) measured.current = { layout, rows: new Map() }
    const { rows } = measured.current
    return items.map((item) => rows.get(getKey(item)) ?? Math.max(1, estimateRows(item, columns)))
  }

  const getRange = (rows: readonly number[]): ItemRange => {
    const range = getVisibleRange({
      rows,
      gap,
      top: followsEnd.current ? null : scrollboxRef.current?.scrollTop ?? null,
      viewportRows: scrollboxRef.current?.viewport.height || renderer.height,
      previous: shown.current,
    })
    // Text that is being selected must not go away.
    if (!renderer.hasSelection || !shown.current) return range
    const start = Math.min(range.start, shown.current.start)
    const end = Math.min(items.length, Math.max(range.end, shown.current.end))
    return end - start <= MAX_KEPT_FOR_SELECTION || renderer.getSelection()?.isDragging ? { start, end } : range
  }

  const rows = getRows()
  const range = getRange(rows)

  /** After every layout and scroll: remember how large the items are, and see whether others are needed. */
  const update = () => {
    const scrollbox = scrollboxRef.current
    if (!scrollbox || scrollbox.isDestroyed) return
    const layout = `${layoutKey} ${scrollbox.viewport.width}`
    if (measured.current.layout !== layout) {
      refresh()
      return
    }
    for (const [key, node] of nodes.current) {
      if (node.height > 0) measured.current.rows.set(key, node.height)
    }
    const { height } = scrollbox.viewport
    followsEnd.current = scrollbox.scrollTop >= scrollbox.scrollHeight - height
    const next = getRange(getRows())
    if (next.start === shown.current?.start && next.end === shown.current.end) return
    if (!followsEnd.current) {
      const top = scrollbox.viewport.y
      const inView = items.slice(next.start, next.end)
        .map((item) => nodes.current.get(getKey(item)))
        .find((node) => node && node.y + node.height > top && node.y < top + height)
      if (inView) releaseAnchor.current = scrollbox.anchor(inView)
    }
    refresh()
  }
  const latestUpdate = useRef(update)

  useLayoutEffect(() => {
    latestUpdate.current = update
    shown.current = range
    const release = releaseAnchor.current
    if (!release) return
    releaseAnchor.current = null
    scrollboxRef.current?.afterLayout(release)
  })

  useLayoutEffect(() => {
    if (!scrollboxRef.current) return
    const { verticalScrollBar, viewport, content } = scrollboxRef.current
    const onLayout = () => latestUpdate.current()
    verticalScrollBar.on('change', onLayout)
    viewport.on('resize', onLayout)
    content.on('resize', onLayout)
    return () => {
      verticalScrollBar.off('change', onLayout)
      viewport.off('resize', onLayout)
      content.off('resize', onLayout)
    }
  }, [scrollboxRef])

  const setNode = useCallback((key: string, node: BoxRenderable | null) => {
    if (node) nodes.current.set(key, node)
    else nodes.current.delete(key)
  }, [])

  return {
    ...range,
    rowsAbove: Math.max(0, sumRows(rows, gap, 0, range.start) - gap),
    rowsBelow: Math.max(0, sumRows(rows, gap, range.end, rows.length) - gap),
    setNode,
  }
}
