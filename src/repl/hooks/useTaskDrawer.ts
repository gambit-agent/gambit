import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'

import type { AppRuntime } from '../../app/bootstrap'
import { copyTextWithRendererClipboard, type ClipboardRenderer } from '../../lib/clipboard'
import type { TaskRecord } from '../../tasks/task-types'
import {
  buildActivityRows,
  cycleActivityFilter,
  isCancellableTask,
  splitTaskLists,
  type ActivityFilter,
  type ActivityRow,
} from '../task-activity-model'

export interface TaskDrawerControls {
  /** Whether the drawer is open. */
  isOpen: boolean
  /** Filter tab currently applied to the drawer rows. */
  filter: ActivityFilter
  /** Search query currently applied to the drawer rows. */
  searchQuery: string
  /** Whether the drawer's search field owns the keyboard. */
  searchActive: boolean
  /** Whether the detail pane (rather than the list) has focus. */
  detailFocused: boolean
  /** Whether the task output panel is expanded. */
  outputExpanded: boolean
  /** Rows in the exact order the drawer renders, after filter + search. */
  drawerRows: ActivityRow[]
  /** Row count, for clamping the keyboard selection. */
  drawerTaskCount: number
  /** Currently highlighted task, or null when the drawer is empty. */
  selectedTask: TaskRecord | null
  /** Highlighted row index (already clamped to the visible rows). */
  selectedIndex: number
  setOpen: Dispatch<SetStateAction<boolean>>
  toggleOpen: () => void
  close: () => void
  moveSelection: (delta: number) => void
  selectFirst: () => void
  selectLast: () => void
  cycleFilter: (delta: number) => void
  openSearch: () => void
  closeSearch: (options?: { clear?: boolean }) => void
  setSearchQuery: (value: string) => void
  setDetailFocused: Dispatch<SetStateAction<boolean>>
  toggleOutputExpanded: () => void
  copySelectedPath: () => void
  killSelected: () => void
}

/**
 * Owns the task-drawer cluster: open flag, filter/search/selection state, the
 * derived drawer rows, and the copy/kill callbacks. Extracted from ReplScreen
 * so the screen stays a thin composition root; the rows memo stays next to
 * the selection state so the highlighted index can never point at a row the
 * filter or search has hidden.
 */
export function useTaskDrawer({
  sessionTasks,
  runtime,
  renderer,
}: {
  sessionTasks: TaskRecord[]
  runtime: AppRuntime
  renderer: ClipboardRenderer
}): TaskDrawerControls {
  const [tasksOpen, setTasksOpen] = useState(false)
  const [taskDrawerSelectedIndex, setTaskDrawerSelectedIndex] = useState(0)
  const [taskFilter, setTaskFilter] = useState<ActivityFilter>('all')
  const [taskSearchQuery, setTaskSearchQuery] = useState('')
  const [taskSearchActive, setTaskSearchActive] = useState(false)
  const [taskDetailFocused, setTaskDetailFocused] = useState(false)
  const [taskOutputExpanded, setTaskOutputExpanded] = useState(false)

  // Built from the same helper the drawer renders from, so the highlighted
  // index can never point at a row the filter or search has hidden.
  const drawerRows = useMemo(() => {
    const { activeTasks: active, recentTasks: recent } = splitTaskLists(sessionTasks)
    return buildActivityRows(active, recent, taskFilter, taskSearchQuery)
  }, [sessionTasks, taskFilter, taskSearchQuery])
  const drawerTaskCount = drawerRows.length
  const selectedDrawerTask = drawerTaskCount > 0
    ? drawerRows[Math.min(Math.max(taskDrawerSelectedIndex, 0), drawerTaskCount - 1)]?.task ?? null
    : null

  useEffect(() => {
    setTaskDrawerSelectedIndex((current) => {
      if (drawerTaskCount === 0) {
        return 0
      }
      return Math.min(current, drawerTaskCount - 1)
    })
  }, [drawerTaskCount])

  const moveSelection = useCallback((delta: number) => {
    setTaskDrawerSelectedIndex((current) => {
      if (drawerTaskCount === 0) {
        return 0
      }
      return (current + delta + drawerTaskCount) % drawerTaskCount
    })
  }, [drawerTaskCount])

  const close = useCallback(() => {
    setTasksOpen(false)
    setTaskSearchActive(false)
    setTaskDetailFocused(false)
    setTaskOutputExpanded(false)
  }, [])

  const cycleFilter = useCallback((delta: number) => {
    setTaskFilter((current) => cycleActivityFilter(current, delta))
    setTaskDrawerSelectedIndex(0)
  }, [])

  const closeSearch = useCallback((options?: { clear?: boolean }) => {
    setTaskSearchActive(false)
    if (options?.clear) {
      setTaskSearchQuery('')
      setTaskDrawerSelectedIndex(0)
    }
  }, [])

  const openSearch = useCallback(() => {
    setTaskSearchActive(true)
  }, [])

  const setSearchQuery = useCallback((value: string) => {
    setTaskSearchQuery(value)
    setTaskDrawerSelectedIndex(0)
  }, [])

  const selectFirst = useCallback(() => {
    setTaskDrawerSelectedIndex(0)
  }, [])

  const selectLast = useCallback(() => {
    setTaskDrawerSelectedIndex(Math.max(0, drawerTaskCount - 1))
  }, [drawerTaskCount])

  const toggleOutputExpanded = useCallback(() => {
    setTaskOutputExpanded((current) => !current)
  }, [])

  const toggleOpen = useCallback(() => {
    setTasksOpen((current) => !current)
  }, [])

  const copySelectedPath = useCallback(() => {
    const path = selectedDrawerTask?.outputPath ?? selectedDrawerTask?.transcriptPath
    if (!path) {
      return
    }
    void copyTextWithRendererClipboard(renderer, path).catch((error: unknown) => {
      runtime.conversationStore.setError(
        error instanceof Error ? error.message : 'Failed to copy task path to clipboard.',
      )
    })
  }, [renderer, runtime.conversationStore, selectedDrawerTask])

  const killSelected = useCallback(() => {
    if (!selectedDrawerTask || !isCancellableTask(selectedDrawerTask)) {
      return
    }
    void runtime.taskRuntime.cancelTask(selectedDrawerTask.id).catch((error: unknown) => {
      runtime.conversationStore.setError(
        error instanceof Error ? error.message : 'Failed to cancel task.',
      )
    })
  }, [runtime.conversationStore, runtime.taskRuntime, selectedDrawerTask])

  return {
    isOpen: tasksOpen,
    filter: taskFilter,
    searchQuery: taskSearchQuery,
    searchActive: taskSearchActive,
    detailFocused: taskDetailFocused,
    outputExpanded: taskOutputExpanded,
    drawerRows,
    drawerTaskCount,
    selectedTask: selectedDrawerTask,
    selectedIndex: taskDrawerSelectedIndex,
    setOpen: setTasksOpen,
    toggleOpen,
    close,
    moveSelection,
    selectFirst,
    selectLast,
    cycleFilter,
    openSearch,
    closeSearch,
    setSearchQuery,
    setDetailFocused: setTaskDetailFocused,
    toggleOutputExpanded,
    copySelectedPath: copySelectedPath,
    killSelected: killSelected,
  }
}
