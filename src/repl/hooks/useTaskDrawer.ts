import { useCallback, useEffect, useMemo, useState } from 'react'

import type { AppRuntime } from '../../app/bootstrap'
import type { ConversationMessage } from '../../conversation/conversation-types'
import { copyTextWithRendererClipboard, type ClipboardRenderer } from '../../lib/clipboard'
import { getRunningTasks } from '../../tasks/running-tasks'
import type { TaskRecord } from '../../tasks/task-types'
import { canOpenSession, getDrawerRows } from '../session-navigation'
import { getSessionRuns } from '../session-runs'
import { cycleActivityFilter, isCancellableTask, type ActivityFilter } from '../task-activity-model'

export type TaskDrawerControls = ReturnType<typeof useTaskDrawer>

export function useTaskDrawer({
  sessionTasks,
  conversation,
  runtime,
  renderer,
}: {
  sessionTasks: TaskRecord[]
  conversation: { conversationId: string; messages: readonly ConversationMessage[]; status: string }
  runtime: AppRuntime
  renderer: ClipboardRenderer
}) {
  const [isOpen, setOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [zoomId, setZoomId] = useState<string | null>(null)
  const [filter, setFilter] = useState<ActivityFilter>('all')
  const [searchQuery, setQuery] = useState('')
  const [searchActive, setSearchActive] = useState(false)
  const [detailFocused, setDetailFocused] = useState(false)
  const [outputExpanded, setOutputExpanded] = useState(false)

  const close = useCallback(() => {
    setOpen(false)
    setSearchActive(false)
    setDetailFocused(false)
    setOutputExpanded(false)
  }, [])

  useEffect(() => {
    close()
    setZoomId(null)
    setSelectedId(null)
    setFilter('all')
    setQuery('')
  }, [conversation.conversationId, close])

  const visible = isOpen || zoomId !== null
  // A goal goes on while its agents do, also between turns. A server or loop left running is not work on it.
  const agentsRunning = getRunningTasks(sessionTasks, conversation.conversationId).some(({ kind }) => kind !== 'shell' && kind !== 'loop')
  const runs = useMemo(
    () => visible ? getSessionRuns(conversation.messages, conversation.status === 'running' || agentsRunning) : [],
    [agentsRunning, visible, conversation.messages, conversation.status],
  )
  // Search and filters change what we can select, never the transcript behind the drawer.
  const allRows = useMemo(
    () => visible ? getDrawerRows(sessionTasks, runs, !!zoomId, 'all', '') : [],
    [visible, sessionTasks, runs, zoomId],
  )
  const target = allRows.find((row) => row.id === zoomId)
  const zoom = target && target.kind !== 'main' ? target : null
  const rows = useMemo(
    () => isOpen && (filter !== 'all' || searchQuery)
      ? getDrawerRows(sessionTasks, runs, !!zoomId, filter, searchQuery)
      : allRows,
    [isOpen, filter, searchQuery, sessionTasks, runs, zoomId, allRows],
  )
  const selectedIndex = Math.max(0, rows.findIndex((row) => row.id === selectedId))
  const selected = rows[selectedIndex]
  const selectedTask = selected?.kind === 'task' ? selected.activity.task : null

  // Pin even the initial highlight: running tasks can finish or reorder before Enter or x.
  useEffect(() => {
    if (isOpen) setSelectedId(selected?.id ?? null)
  }, [isOpen, selected?.id])
  useEffect(() => {
    if (!zoom) setZoomId(null)
  }, [zoom])

  function moveSelection(delta: number) {
    if (!rows.length) return
    setSelectedId((id) => {
      // An unpinned selection is drawn on row 0, so the move has to start there.
      const found = rows.findIndex((row) => row.id === id)
      const current = found < 0 ? 0 : found
      return rows[(current + delta + rows.length) % rows.length]!.id
    })
  }

  function setSearchQuery(value: string) {
    setQuery(value)
    setSelectedId(null)
  }

  function openSelected() {
    if (!selected || !canOpenSession(selected)) return
    setZoomId(selected.kind === 'main' ? null : selected.id)
    setFilter('all')
    setQuery('')
    close()
  }

  const copySelectedPath = useCallback(() => {
    const path = selectedTask?.outputPath ?? selectedTask?.transcriptPath
    if (!path) return
    void copyTextWithRendererClipboard(renderer, path).catch((error: unknown) => {
      runtime.conversationStore.setError(
        error instanceof Error ? error.message : 'Failed to copy task path to clipboard.',
      )
    })
  }, [renderer, runtime.conversationStore, selectedTask])

  const killSelected = useCallback(() => {
    if (!selectedTask || !isCancellableTask(selectedTask)) return
    void runtime.taskRuntime.cancelTask(selectedTask.id).catch((error: unknown) => {
      runtime.conversationStore.setError(
        error instanceof Error ? error.message : 'Failed to cancel task.',
      )
    })
  }, [runtime.conversationStore, runtime.taskRuntime, selectedTask])

  return {
    isOpen, filter, searchQuery, searchActive, detailFocused, outputExpanded,
    rows, selectedIndex, zoom, openSelected,
    returnToMain: () => setZoomId(null),
    setOpen,
    toggleOpen: () => setOpen((current) => !current),
    close,
    moveSelection,
    selectFirst: () => setSelectedId(rows.at(0)?.id ?? null),
    selectLast: () => setSelectedId(rows.at(-1)?.id ?? null),
    cycleFilter: (delta: number) => {
      setFilter((current) => cycleActivityFilter(current, delta))
      setSelectedId(null)
    },
    openSearch: () => setSearchActive(true),
    closeSearch: (options?: { clear?: boolean }) => {
      setSearchActive(false)
      if (options?.clear) setSearchQuery('')
    },
    setSearchQuery,
    setDetailFocused,
    toggleOutputExpanded: () => {
      if (selectedTask) setOutputExpanded((current) => !current)
    },
    copySelectedPath,
    killSelected,
  }
}
