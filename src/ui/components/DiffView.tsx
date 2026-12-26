import { TextAttributes } from '@opentui/core'
import type { ReactNode } from 'react'

import { inferFiletype } from '../../lib/change-diff'
import { type DiffFile, type DiffRow, type DisplayRow, listDiffRows, pairDiffRows, type SplitRow } from '../../lib/diff-model'
import { getSyntaxColor, type SyntaxToken, tokenizeCode } from '../syntax'
import { mixColors, theme } from '../theme'

export type DiffLayout = 'unified' | 'split'
export type LayoutRow = DisplayRow | SplitRow

/** Rows as they are drawn, so that a viewer can show just the visible ones. */
export function layoutDiff(file: DiffFile, layout: DiffLayout): LayoutRow[] {
  const rows = listDiffRows(file)
  return layout === 'split' ? pairDiffRows(rows) : rows
}

/** Characters that would move the cursor or change its style. */
function clean(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what this removes.
  return text.replaceAll('\t', '  ').replace(/\u001b\[[0-9;?]*[A-Za-z]|[\u0000-\u001f\u007f]/g, '')
}

interface Piece extends SyntaxToken {
  changed: boolean
}

/** Split coloured text where the changed part begins and ends. */
function markChanged(tokens: readonly SyntaxToken[], changed: DiffRow['changed']): Piece[] {
  const pieces: Piece[] = []
  let position = 0
  for (const { text, kind } of tokens) {
    const cuts = changed ? [changed.start, changed.end].map((at) => Math.min(text.length, Math.max(0, at - position))) : [0, 0]
    const [start = 0, end = 0] = cuts
    for (const [part, isChanged] of [[text.slice(0, start), false], [text.slice(start, end), true], [text.slice(end), false]] as const) {
      if (part) pieces.push({ text: part, kind, changed: isChanged })
    }
    position += text.length
  }
  return pieces
}

function DiffLine({ row, filetype, digits, side, scrollX, width }: {
  row: DiffRow | null
  filetype: string | undefined
  digits: number
  side?: 'left' | 'right'
  scrollX: number
  width?: number | `${number}%`
}) {
  if (!row) return <box width={width} flexGrow={width ? 0 : 1} height={1} backgroundColor={theme.panel} />
  const isAdded = row.kind === 'added'
  const isRemoved = row.kind === 'removed'
  const lineBg = isAdded ? theme.successBg : isRemoved ? theme.errorBg : undefined
  const signFg = isAdded ? theme.diffAddedFg : isRemoved ? theme.diffRemovedFg : theme.diffLineNumberFg
  const number = side === 'left' || isRemoved ? row.oldLine : row.newLine
  const pieces = markChanged(tokenizeCode(row.text, filetype), row.changed)
  let skipped = 0
  return (
    <box width={width} flexGrow={width ? 0 : 1} flexShrink={1} height={1} backgroundColor={lineBg} overflow="hidden">
      <text selectable wrapMode="none" truncate fg={row.kind === 'context' ? theme.mutedFg : theme.codeBlockFg}>
        <span fg={signFg}>{`${String(number ?? '').padStart(digits)} ${isAdded ? '+' : isRemoved ? '-' : ' '} `}</span>
        {pieces.map(({ text: part, kind, changed }, index) => {
          let shown = clean(part)
          const hidden = Math.min(shown.length, Math.max(0, scrollX - skipped))
          skipped += shown.length
          shown = shown.slice(hidden)
          if (!shown) return null
          return (
            <span
              key={index}
              fg={row.kind === 'context' ? undefined : getSyntaxColor(kind, theme)}
              bg={changed && lineBg ? mixColors(lineBg, signFg, 0.32) : undefined}
            >
              {shown}
            </span>
          )
        })}
        {row.text ? '' : ' '}
      </text>
    </box>
  )
}

function Gap({ hidden, digits }: { hidden: number; digits: number }) {
  return (
    <text wrapMode="none" fg={theme.mutedFg} attributes={TextAttributes.DIM} content={`${' '.repeat(digits)} ⋯ ${hidden} unchanged line${hidden === 1 ? '' : 's'}`} />
  )
}

export function DiffRows({ file, rows, scrollX = 0 }: { file: DiffFile; rows: readonly LayoutRow[]; scrollX?: number }): ReactNode {
  const filetype = inferFiletype(file.path)
  const digits = Math.max(3, ...file.hunks.map(({ rows: all }) => String(Math.max(all.at(-1)?.oldLine ?? 0, all.at(-1)?.newLine ?? 0)).length))
  return rows.map((row, index) => {
    if ('hidden' in row) return <Gap key={index} hidden={row.hidden} digits={digits} />
    if ('left' in row) {
      return (
        <box key={index} flexDirection="row" height={1} gap={1}>
          <DiffLine row={row.left} filetype={filetype} digits={digits} side="left" scrollX={scrollX} width="50%" />
          <DiffLine row={row.right} filetype={filetype} digits={digits} side="right" scrollX={scrollX} />
        </box>
      )
    }
    return <DiffLine key={index} row={row} filetype={filetype} digits={digits} scrollX={scrollX} />
  })
}

export function DiffStat({ additions, removals }: Pick<DiffFile, 'additions' | 'removals'>) {
  return (
    <text wrapMode="none">
      {additions > 0 ? <span fg={theme.diffAddedFg}>{`+${additions}`}</span> : null}
      {additions > 0 && removals > 0 ? ' ' : null}
      {removals > 0 ? <span fg={theme.diffRemovedFg}>{`-${removals}`}</span> : null}
    </text>
  )
}

/** The changes of one or more files, cut off after `maxRows`. */
export function DiffPreview({ files, maxRows, context = 1, hint }: {
  files: readonly DiffFile[]
  maxRows: number
  context?: number
  /** How to see the rest. */
  hint?: string
}) {
  let left = maxRows
  let hidden = 0
  return (
    <box flexDirection="column" width="100%">
      {files.map((file, index) => {
        const all = listDiffRows(file, context)
        const rows = all.slice(0, left)
        left -= rows.length
        hidden += all.slice(rows.length).filter(({ kind }) => kind === 'added' || kind === 'removed').length
        if (rows.length === 0) return null
        return (
          <box key={`${file.path}-${index}`} flexDirection="column" width="100%">
            {files.length > 1 ? (
              <box flexDirection="row" gap={1}>
                <text fg={theme.headingFg} wrapMode="none" content={file.path} />
                <DiffStat {...file} />
              </box>
            ) : null}
            <DiffRows file={file} rows={rows} />
          </box>
        )
      })}
      {hidden > 0 ? (
        <text fg={theme.mutedFg} content={`    … ${hidden} more changed line${hidden === 1 ? '' : 's'}${hint ? ` · ${hint}` : ''}`} />
      ) : null}
    </box>
  )
}
