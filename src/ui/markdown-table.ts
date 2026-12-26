import { RGBA, type TextChunk, TextAttributes } from '@opentui/core'

import { theme } from './theme'

/**
 * Prepares GFM tables for OpenTUI's `TextTable`. That draws borders at fixed
 * cells and measures text the way the terminal says it does, so the grid holds
 * whatever width an emoji takes there.
 */

export type RunStyle = 'strong' | 'em' | 'code' | 'link' | 'del'

/** A piece of a cell in one style. */
export interface CellRun {
  text: string
  style?: RunStyle
  href?: string
}

export type TableCell = readonly CellRun[]

/** Padding on both sides of a cell and the border before it. */
const COLUMN_CHROME = 3
/** Narrower columns than this break most words, which reads worse than a list. */
const READABLE_COLUMN = 8

export type TableForm = 'compact' | 'grid' | 'list'

function measureCell(cell: TableCell | undefined): number {
  return cell?.reduce((sum, { text }) => sum + Bun.stringWidth(text), 0) ?? 0
}

/**
 * How to show a table: without lines between rows when each fits on one line,
 * as a grid when cells have to wrap, and as a list when there are too many
 * columns for that.
 */
export function chooseTableForm(rows: ReadonlyArray<readonly TableCell[]>, availableWidth: number): TableForm {
  const columns = Math.max(1, ...rows.map((row) => row.length))
  const natural = Array.from({ length: columns }, (_, index) => Math.max(1, ...rows.map((row) => measureCell(row[index]))))
  const room = availableWidth - columns * COLUMN_CHROME - 1
  if (natural.reduce((sum, width) => sum + width, 0) <= room) return 'compact'
  return natural.reduce((sum, width) => sum + Math.min(width, READABLE_COLUMN), 0) <= room ? 'grid' : 'list'
}

export function toChunks(cell: TableCell, { isHeader = false, strongColor = theme.tableFg } = {}): TextChunk[] {
  return cell.map(({ text, style, href }): TextChunk => {
    const color = isHeader ? theme.headingFg
      : style === 'code' ? theme.codeInlineFg
        : style === 'link' ? theme.linkFg
          : style === 'strong' ? strongColor : theme.tableFg
    return {
      __isChunk: true,
      text,
      fg: RGBA.fromHex(color),
      ...(style === 'code' ? { bg: RGBA.fromHex(theme.codeInlineBg) } : {}),
      ...(href ? { link: { url: href } } : {}),
      attributes: (isHeader || style === 'strong' ? TextAttributes.BOLD : 0)
        | (style === 'em' ? TextAttributes.ITALIC : 0)
        | (style === 'del' ? TextAttributes.STRIKETHROUGH : 0)
        | (style === 'link' ? TextAttributes.UNDERLINE : 0),
    }
  })
}
