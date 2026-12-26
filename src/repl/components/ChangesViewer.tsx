import { type KeyEvent, TextAttributes } from '@opentui/core'
import { useKeyboard, useTerminalDimensions } from '@opentui/react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { workspaceRoot } from '../../config'
import type { DiffFile } from '../../lib/diff-model'
import { readGitChanges } from '../../lib/git-changes'
import { type DiffLayout, DiffRows, DiffStat, layoutDiff } from '../../ui/components/DiffView'
import { KeyHints } from '../../ui/components/KeyHints'
import { theme } from '../../ui/theme'
import { truncateMiddle } from '../repl-format'

type Source = 'conversation' | 'git'

const LIST_WIDTH = 36
/** Title, hints and the space around them. */
const CHROME_ROWS = 6
/** Below this, two versions next to each other are too narrow to read. */
const MIN_SPLIT_WIDTH = 120
const SCROLL_COLUMNS = 8

const STATUS_LETTER: Record<DiffFile['status'], string> = { added: 'A', deleted: 'D', modified: 'M', renamed: 'R' }

/** Looks through the changes of this conversation, or everything not committed. */
export function ChangesViewer({ files: conversationFiles, initialIndex, onClose }: {
  files: readonly DiffFile[]
  initialIndex: number
  onClose: () => void
}) {
  const { width, height } = useTerminalDimensions()
  const [source, setSource] = useState<Source>(conversationFiles.length > 0 ? 'conversation' : 'git')
  const [gitFiles, setGitFiles] = useState<readonly DiffFile[] | null | undefined>(undefined)
  const [index, setIndex] = useState(initialIndex)
  const [scroll, setScroll] = useState({ top: 0, left: 0 })
  const canSplit = width >= MIN_SPLIT_WIDTH
  const [wantsSplit, setWantsSplit] = useState(false)
  const layout: DiffLayout = canSplit && wantsSplit ? 'split' : 'unified'

  useEffect(() => {
    if (source !== 'git') return
    let isCurrent = true
    setGitFiles(undefined)
    void readGitChanges(workspaceRoot).then((next) => {
      if (isCurrent) setGitFiles(next)
    })
    return () => {
      isCurrent = false
    }
  }, [source])

  const files = source === 'conversation' ? conversationFiles : gitFiles ?? []
  const selected = Math.min(index, Math.max(0, files.length - 1))
  const file = files[selected]
  const rows = useMemo(() => (file ? layoutDiff(file, layout) : []), [file, layout])
  const pageRows = Math.max(1, height - CHROME_ROWS)
  const maxTop = Math.max(0, rows.length - pageRows)
  const top = Math.min(scroll.top, maxTop)

  const select = useCallback((next: number) => {
    if (files.length === 0) return
    setIndex((next + files.length) % files.length)
    setScroll({ top: 0, left: 0 })
  }, [files.length])
  const scrollTo = useCallback((next: number) => {
    setScroll((current) => ({ ...current, top: Math.min(maxTop, Math.max(0, next)) }))
  }, [maxTop])

  useKeyboard((key: KeyEvent) => {
    const isPlain = !key.ctrl && !key.meta && !key.option
    const run = (): boolean => {
      if (key.name === 'escape' || (key.name === 'q' && isPlain) || (key.ctrl && (key.name === 'c' || key.name === 'g'))) {
        onClose()
        return true
      }
      if (key.shift && (key.name === 'left' || key.name === 'right')) {
        setScroll((current) => ({ ...current, left: Math.max(0, current.left + (key.name === 'left' ? -SCROLL_COLUMNS : SCROLL_COLUMNS)) }))
        return true
      }
      if (!isPlain) return false
      switch (key.name) {
        case 'left': case 'h': select(selected - 1); return true
        case 'right': case 'l': case 'tab': select(selected + 1); return true
        case 'up': case 'k': scrollTo(top - 1); return true
        case 'down': case 'j': scrollTo(top + 1); return true
        case 'pageup': scrollTo(top - pageRows); return true
        case 'pagedown': case 'space': scrollTo(top + pageRows); return true
        case 'home': scrollTo(0); return true
        case 'end': scrollTo(maxTop); return true
        case 's': setWantsSplit((current) => !current); return true
        case 'g':
          setSource((current) => (current === 'git' ? 'conversation' : 'git'))
          setIndex(0)
          setScroll({ top: 0, left: 0 })
          return true
        default: return false
      }
    }
    if (run()) key.preventDefault()
  })

  const showList = width >= 90 && files.length > 1
  const listTop = Math.max(0, Math.min(selected - Math.floor(pageRows / 2), files.length - pageRows))
  const emptyText = source === 'conversation'
    ? 'Nothing changed in this conversation yet. G shows everything that is not committed.'
    : gitFiles === undefined ? 'Reading…' : gitFiles === null ? 'This folder is not in a git repository.' : 'Everything is committed.'
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      zIndex={95}
      flexDirection="column"
      paddingX={2}
      paddingY={1}
      backgroundColor={theme.background}
      onMouseScroll={(event) => scrollTo(top + (event.scroll?.direction === 'up' ? -3 : 3))}
    >
      <box flexDirection="row" justifyContent="space-between" flexShrink={0} marginBottom={1}>
        <text wrapMode="none" truncate>
          <span fg={theme.headerAccent} attributes={TextAttributes.BOLD}>{source === 'conversation' ? 'Changes in this conversation' : 'Not committed'}</span>
          {file ? <span fg={theme.headingFg}>{`  ${file.oldPath ? `${file.oldPath} → ` : ''}${file.path}`}</span> : null}
        </text>
        <box flexDirection="row" gap={2} flexShrink={0}>
          {file ? <DiffStat {...file} /> : null}
          {files.length > 1 ? <text fg={theme.mutedFg} content={`${selected + 1} of ${files.length}`} /> : null}
        </box>
      </box>
      <box flexDirection="row" flexGrow={1} minHeight={0} gap={2}>
        {showList ? (
          <box flexDirection="column" width={LIST_WIDTH} flexShrink={0}>
            {files.slice(listTop, listTop + pageRows).map((entry, offset) => {
              const isSelected = listTop + offset === selected
              return (
                <box
                  key={entry.path}
                  height={1}
                  paddingX={1}
                  backgroundColor={isSelected ? theme.selectedBg : undefined}
                  onMouseDown={() => select(listTop + offset)}
                >
                  <text wrapMode="none">
                    <span fg={entry.status === 'added' ? theme.diffAddedFg : entry.status === 'deleted' ? theme.diffRemovedFg : theme.mutedFg}>{`${STATUS_LETTER[entry.status]} `}</span>
                    <span fg={isSelected ? theme.selectedFg : theme.assistantFg}>{truncateMiddle(entry.path, LIST_WIDTH - 4)}</span>
                  </text>
                </box>
              )
            })}
          </box>
        ) : null}
        <box flexDirection="column" flexGrow={1} flexShrink={1} overflow="hidden">
          {!file ? <text fg={theme.mutedFg} content={emptyText} /> : null}
          {file && rows.length === 0 ? <text fg={theme.mutedFg} content="No text to show: a binary, very large or renamed file." /> : null}
          {file ? <DiffRows file={file} rows={rows.slice(top, top + pageRows)} scrollX={scroll.left} /> : null}
        </box>
      </box>
      <box flexDirection="row" justifyContent="space-between" flexShrink={0} marginTop={1}>
        <KeyHints
          hints={[
            files.length > 1 && ['← →', 'file'],
            ['↑ ↓', 'scroll'],
            canSplit && ['S', layout === 'split' ? 'one column' : 'side by side'],
            ['G', source === 'git' ? 'this conversation' : 'all not committed'],
            ['Esc', 'close'],
          ]}
        />
        {rows.length > pageRows ? <text flexShrink={0} fg={theme.mutedFg} content={`${Math.round(((top + pageRows) / rows.length) * 100)}%`} /> : null}
      </box>
    </box>
  )
}
