import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'

import type { AppRuntime } from '../../app/bootstrap'
import { getActiveThemeId, getThemeList, useTheme } from '../../ui/theme'
import { writeThemePreference } from '../../session/user-config'

export interface ThemePickerControls {
  isOpen: boolean
  selectedIndex: number
  entries: { id: string; name: string; mode: 'light' | 'dark' }[]
  activeId: string
  open: () => void
  moveSelection: (delta: number) => void
  confirm: () => void
  cancel: () => void
  toggle: () => void
}

export interface ReplOverlayControls {
  mcpOpen: boolean
  setMcpOpen: Dispatch<SetStateAction<boolean>>
  transcriptMode: boolean
  setTranscriptMode: Dispatch<SetStateAction<boolean>>
  permissionExplainOpen: boolean
  setPermissionExplainOpen: Dispatch<SetStateAction<boolean>>
  themePicker: ThemePickerControls
}

/**
 * Owns the overlay open/close cluster: MCP manager, transcript mode,
 * permission explanation, and the theme picker (including its live-preview
 * selection). Extracted from ReplScreen so the screen stays a thin
 * composition root; theme persistence errors surface on the conversation
 * store exactly as before.
 */
export function useReplOverlays({
  runtime,
}: {
  runtime: AppRuntime
}): ReplOverlayControls {
  const [mcpOverlayOpen, setMcpOverlayOpen] = useState(false)
  const [transcriptMode, setTranscriptMode] = useState(false)
  const [permissionExplainOpen, setPermissionExplainOpen] = useState(false)
  const { activeThemeId, applyTheme, toggleTheme } = useTheme()

  const [themesOverlayOpen, setThemesOverlayOpen] = useState(false)
  const [themePickerIndex, setThemePickerIndex] = useState(0)
  const themePickerOriginalIdRef = useRef<string>(getActiveThemeId())
  const themePickerEntries = useMemo(() => getThemeList(), [])

  const openThemesPicker = useCallback(() => {
    themePickerOriginalIdRef.current = getActiveThemeId()
    const idx = themePickerEntries.findIndex((e) => e.id === getActiveThemeId())
    setThemePickerIndex(idx >= 0 ? idx : 0)
    setThemesOverlayOpen(true)
  }, [themePickerEntries])

  const moveThemeSelection = useCallback((delta: number) => {
    setThemePickerIndex((current) => {
      const next = (current + delta + themePickerEntries.length) % themePickerEntries.length
      applyTheme(themePickerEntries[next]!.id)
      return next
    })
  }, [applyTheme, themePickerEntries])

  const confirmThemeSelection = useCallback(() => {
    void writeThemePreference(getActiveThemeId()).catch((error) => {
      runtime.conversationStore.setError(error instanceof Error ? error.message : String(error))
    })
    setThemesOverlayOpen(false)
  }, [runtime.conversationStore])

  const cancelThemePicker = useCallback(() => {
    applyTheme(themePickerOriginalIdRef.current)
    setThemesOverlayOpen(false)
  }, [applyTheme])

  const handleToggleTheme = useCallback(() => {
    toggleTheme()
    void writeThemePreference(getActiveThemeId()).catch((error) => {
      runtime.conversationStore.setError(error instanceof Error ? error.message : String(error))
    })
  }, [runtime.conversationStore, toggleTheme])

  return {
    mcpOpen: mcpOverlayOpen,
    setMcpOpen: setMcpOverlayOpen,
    transcriptMode,
    setTranscriptMode,
    permissionExplainOpen,
    setPermissionExplainOpen,
    themePicker: {
      isOpen: themesOverlayOpen,
      selectedIndex: themePickerIndex,
      entries: themePickerEntries,
      activeId: activeThemeId,
      open: openThemesPicker,
      moveSelection: moveThemeSelection,
      confirm: confirmThemeSelection,
      cancel: cancelThemePicker,
      toggle: handleToggleTheme,
    },
  }
}
