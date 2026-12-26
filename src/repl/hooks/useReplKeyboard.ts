import type { ParsedKey, ScrollBoxRenderable } from '@opentui/core'
import { useKeyboard } from '@opentui/react'
import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react'

import type { AppRuntime } from '../../app/bootstrap'
import { matchShortcut } from '../../lib/interactive/shortcuts'
import type { ZoomTarget } from '../session-navigation'
import type { SessionPickerState } from './useSessionPicker'

function consumeKey(key: ParsedKey): void {
  const event = key as ParsedKey & {
    preventDefault?: () => void
    stopPropagation?: () => void
  }
  event.preventDefault?.()
  event.stopPropagation?.()
}

interface ReplKeyboardOptions {
  /** A full-screen viewer is open and handles the keys itself. */
  viewerOpen: boolean
  openChanges: () => void
  openAttachments: () => void
  toggleSidebar: () => void
  runtime: AppRuntime
  scrollboxRef: RefObject<ScrollBoxRenderable | null>
  zoomScrollboxRef: RefObject<ScrollBoxRenderable | null>
  planScrollboxRef: RefObject<ScrollBoxRenderable | null>
  conversation: {
    error: string | null
    initialized: boolean
  }
  permissionSnapshot: {
    activeRequest: { id: string; metadata?: Record<string, unknown> } | null
  }
  questionSnapshot: {
    activeRequest: unknown | null
  }
  questionController: {
    handleKey: (key: ParsedKey) => boolean
  }
  modelPickerState: {
    isOpen: boolean
    mode: string
  }
  openModelPicker: () => void
  closeModelPicker: () => void
  moveModelSelection: (delta: number) => void
  moveModelReasoningEffort: (delta: number) => void
  moveModelProviderSelection: (delta: number) => void
  applyModelOptionsSelection: () => void
  sessionPickerState: SessionPickerState
  dismissSessionPicker: () => void
  startFreshConversation: () => Promise<void>
  moveSessionSelection: (delta: number) => void
  mcpOverlayOpen: boolean
  setMcpOverlayOpen: Dispatch<SetStateAction<boolean>>
  themePicker?: {
    isOpen: boolean
    moveSelection: (delta: number) => void
    confirm: () => void
    cancel: () => void
  }
  connectPicker?: {
    isOpen: boolean
    step: 'list' | 'input' | 'oauth' | 'disconnect-confirm'
    moveSelection: (delta: number) => void
    enterSelected: () => void
    confirmDisconnect: () => void
    back: () => void
    close: () => void
  }
  transcriptMode: boolean
  setTranscriptMode: Dispatch<SetStateAction<boolean>>
  toggleTheme: () => void
  setPermissionExplainOpen: Dispatch<SetStateAction<boolean>>
  taskDrawer: {
    isOpen: boolean
    zoom: ZoomTarget | null
    searchActive: boolean
    detailFocused: boolean
    close: () => void
    setOpen: (open: boolean) => void
    openSelected: () => void
    returnToMain: () => void
    moveSelection: (delta: number) => void
    selectFirst: () => void
    selectLast: () => void
    cycleFilter: (delta: number) => void
    openSearch: () => void
    closeSearch: (options?: { clear?: boolean }) => void
    setDetailFocused: Dispatch<SetStateAction<boolean>>
    toggleOutputExpanded: () => void
    copySelectedPath: () => void
    killSelected: () => void
  }
  fileMentionCompletion?: {
    isOpen: boolean
    moveSelection: (delta: number) => void
    selectCurrent: () => void
    close: () => void
  }
  slashCompletion?: {
    isOpen: boolean
    moveSelection: (delta: number) => void
    selectCurrent: () => void
    close: () => void
  }
}

export function useReplKeyboard(options: ReplKeyboardOptions): void {
  useKeyboard(
    useCallback(
      async (key: ParsedKey) => {
        if (options.viewerOpen) return
        if (key.name === 'm' && key.ctrl && !key.meta && !key.shift && !key.option) {
          consumeKey(key)
          options.taskDrawer.close()
          options.openModelPicker()
          return
        }

        if (options.taskDrawer.isOpen) {
          const drawer = options.taskDrawer

          // While the search field owns the keyboard, only arrows and Esc/Enter
          // are handled here — every letter has to reach the input untouched.
          if (drawer.searchActive) {
            if (key.name === 'escape') {
              drawer.closeSearch({ clear: true })
              return
            }
            if (key.name === 'return' || key.name === 'enter') {
              drawer.closeSearch()
              return
            }
            if (key.name === 'up' || (key.name === 'p' && key.ctrl)) {
              drawer.moveSelection(-1)
              return
            }
            if (key.name === 'down' || (key.name === 'n' && key.ctrl)) {
              drawer.moveSelection(1)
              return
            }
            return
          }

          if (key.name === 'escape' || (key.name === 'b' && key.ctrl && !key.meta && !key.shift)) {
            drawer.close()
            return
          }
          if (key.name === 'return' || key.name === 'enter') {
            drawer.openSelected()
            return
          }
          if (key.name === 'up' || key.name === 'k' || (key.name === 'p' && key.ctrl)) {
            drawer.moveSelection(-1)
            return
          }
          if (key.name === 'down' || key.name === 'j' || (key.name === 'n' && key.ctrl)) {
            drawer.moveSelection(1)
            return
          }
          if (key.name === 'home') {
            drawer.selectFirst()
            return
          }
          if (key.name === 'end') {
            drawer.selectLast()
            return
          }
          if (key.name === 'left' || (key.name === 'h' && !key.ctrl)) {
            drawer.setDetailFocused(false)
            return
          }
          if (key.name === 'right' || (key.name === 'l' && !key.ctrl)) {
            drawer.setDetailFocused(true)
            return
          }
          if (key.name === 'f' && !key.ctrl && !key.meta) {
            drawer.cycleFilter(key.shift ? -1 : 1)
            return
          }
          if (key.name === '/' || (key.name === 'slash' && !key.ctrl)) {
            drawer.openSearch()
            return
          }
          if (key.name === 'o' && !key.ctrl && !key.meta) {
            drawer.toggleOutputExpanded()
            return
          }
          if (key.name === 'c' && !key.ctrl && !key.meta) {
            drawer.copySelectedPath()
            return
          }
          if (key.name === 'x' && !key.ctrl && !key.meta) {
            drawer.killSelected()
            return
          }
          return
        }

        if (options.questionSnapshot.activeRequest && !options.permissionSnapshot.activeRequest) {
          if (options.questionController.handleKey(key)) consumeKey(key)
          return
        }

        // The plan review overlay owns the scroll keys while it is up, so a long
        // plan can be read end to end before answering Y/N. Everything else
        // falls through to the permission branch below.
        if (options.permissionSnapshot.activeRequest?.metadata?.isPlanApproval) {
          const planBox = options.planScrollboxRef.current
          if (planBox) {
            const pageHeight = planBox.viewport.height ?? 20
            const maxScroll = Math.max(0, planBox.scrollHeight - pageHeight)
            const scrollBy = (delta: number) => {
              planBox.scrollTo(Math.min(maxScroll, Math.max(0, planBox.scrollTop + delta)))
            }
            switch (key.name) {
              case 'up':
                scrollBy(-1)
                return
              case 'down':
                scrollBy(1)
                return
              case 'pageup':
                scrollBy(-pageHeight)
                return
              case 'pagedown':
                scrollBy(pageHeight)
                return
              case 'home':
                planBox.scrollTo(0)
                return
              case 'end':
                planBox.scrollTo(maxScroll)
                return
            }
          }
        }

        const scrollShortcut = matchShortcut(key)
        if (scrollShortcut) {
          const sb = options.taskDrawer.zoom
            ? options.zoomScrollboxRef.current
            : options.scrollboxRef.current
          if (sb) {
            const pageHeight = sb.viewport.height ?? 20
            switch (scrollShortcut.action) {
              case 'scroll-page-up':
                sb.scrollTo(Math.max(0, sb.scrollTop - pageHeight))
                return
              case 'scroll-page-down': {
                const maxScroll = Math.max(0, sb.scrollHeight - pageHeight)
                sb.scrollTo(Math.min(maxScroll, sb.scrollTop + pageHeight))
                return
              }
              case 'scroll-top':
                sb.scrollTo(0)
                return
              case 'scroll-bottom': {
                const maxScroll = Math.max(0, sb.scrollHeight - (sb.viewport.height ?? 0))
                sb.scrollTo(maxScroll)
                return
              }
            }
          }
        }

        const hasDialog = options.permissionSnapshot.activeRequest || options.mcpOverlayOpen || options.themePicker?.isOpen
          || options.connectPicker?.isOpen || options.sessionPickerState.isOpen || options.modelPickerState.isOpen
        if (!hasDialog && key.ctrl && !key.meta && !key.option && !key.shift) {
          if (key.name === 'g') {
            consumeKey(key)
            options.openChanges()
            return
          }
          if (key.name === 'y') {
            consumeKey(key)
            options.openAttachments()
            return
          }
        }
        if (!hasDialog && key.name === 's' && (key.meta || key.option) && !key.ctrl && !key.shift) {
          consumeKey(key)
          options.toggleSidebar()
          return
        }

        if (key.name === 't' && key.ctrl) {
          options.toggleTheme()
          return
        }

        if (scrollShortcut?.action === 'toggle-transcript' && !options.taskDrawer.zoom) {
          options.setTranscriptMode((prev) => !prev)
          return
        }

        if (options.transcriptMode && !options.taskDrawer.zoom) {
          if (key.name === 'q' || key.name === 'escape' || (key.name === 'c' && key.ctrl)) {
            options.setTranscriptMode(false)
            return
          }
        }

        if (options.permissionSnapshot.activeRequest) {
          if (key.name === 'y' || key.name === 'return' || key.name === 'enter') {
            await options.runtime.permissionEngine.resolve(options.permissionSnapshot.activeRequest.id, 'allow')
            return
          }
          if (key.name === 'a' && !key.ctrl && !key.meta) {
            // Does nothing when no rule was offered.
            await options.runtime.permissionEngine.resolveAlways(options.permissionSnapshot.activeRequest.id)
            return
          }
          if (key.name === 'n' || key.name === 'escape') {
            await options.runtime.permissionEngine.resolve(options.permissionSnapshot.activeRequest.id, 'deny')
            return
          }
          const permShortcut = matchShortcut(key)
          if (permShortcut?.action === 'cycle-permission') {
            const newMode = options.runtime.permissionEngine.cycleMode()
            // A rule that asks does so in Auto as well.
            if (newMode === 'Auto-accept' && !options.permissionSnapshot.activeRequest.metadata?.askedBecause) {
              await options.runtime.permissionEngine.resolve(options.permissionSnapshot.activeRequest.id, 'allow')
            }
            return
          }
          if (permShortcut?.action === 'permission-explain') {
            options.setPermissionExplainOpen((prev) => !prev)
            return
          }
          return
        }

        if (options.mcpOverlayOpen) {
          if (key.name === 'escape') {
            options.setMcpOverlayOpen(false)
          }
          return
        }

        if (options.themePicker?.isOpen) {
          if (key.name === 'escape') {
            options.themePicker.cancel()
            return
          }
          if (key.name === 'up' || key.name === 'k' || (key.name === 'p' && key.ctrl)) {
            options.themePicker.moveSelection(-1)
            return
          }
          if (key.name === 'down' || key.name === 'j' || (key.name === 'n' && key.ctrl)) {
            options.themePicker.moveSelection(1)
            return
          }
          if (key.name === 'return' || key.name === 'enter') {
            options.themePicker.confirm()
          }
          return
        }

        if (options.connectPicker?.isOpen) {
          if (options.connectPicker.step === 'list') {
            if (key.name === 'escape') {
              options.connectPicker.close()
              return
            }
            if (key.name === 'up' || key.name === 'k' || (key.name === 'p' && key.ctrl)) {
              options.connectPicker.moveSelection(-1)
              return
            }
            if (key.name === 'down' || key.name === 'j' || (key.name === 'n' && key.ctrl)) {
              options.connectPicker.moveSelection(1)
              return
            }
            if (key.name === 'return' || key.name === 'enter') {
              options.connectPicker.enterSelected()
              return
            }
            return
          }

          if (options.connectPicker.step === 'disconnect-confirm') {
            if (key.name === 'escape') {
              options.connectPicker.back()
              return
            }
            if (key.name === 'return' || key.name === 'enter') {
              options.connectPicker.confirmDisconnect()
              return
            }
            return
          }

          if (options.connectPicker.step === 'oauth') {
            if (key.name === 'escape') {
              options.connectPicker.back()
              return
            }
            if (key.name === 'return' || key.name === 'enter') {
              options.connectPicker.enterSelected()
              return
            }
            return
          }

          // step === 'input': the focused <input> handles typing and Enter via
          // onSubmit; only Esc needs global handling to step back to the list.
          if (key.name === 'escape') {
            options.connectPicker.back()
            return
          }
          return
        }

        if (options.sessionPickerState.isOpen) {
          if (key.name === 'escape') {
            if (options.conversation.initialized) {
              options.dismissSessionPicker()
            } else {
              await options.startFreshConversation()
            }
            return
          }

          if (key.name === 'up' || key.name === 'k' || (key.name === 'p' && key.ctrl)) {
            options.moveSessionSelection(-1)
            return
          }

          if (key.name === 'down' || key.name === 'j' || (key.name === 'n' && key.ctrl)) {
            options.moveSessionSelection(1)
            return
          }
        }

        if (options.modelPickerState.isOpen) {
          if (key.name === 'escape') {
            options.closeModelPicker()
            return
          }

          if (options.modelPickerState.mode === 'list') {
            if (key.name === 'up' || key.name === 'k' || (key.name === 'p' && key.ctrl)) {
              options.moveModelSelection(-1)
              return
            }
            if (key.name === 'down' || key.name === 'j' || (key.name === 'n' && key.ctrl)) {
              options.moveModelSelection(1)
              return
            }
            return
          }

          if (options.modelPickerState.mode === 'options') {
            if (key.name === 'left' || key.name === 'h') {
              options.moveModelReasoningEffort(-1)
              return
            }
            if (key.name === 'right' || key.name === 'l') {
              options.moveModelReasoningEffort(1)
              return
            }
            if (key.name === 'up' || key.name === 'k' || (key.name === 'p' && key.ctrl)) {
              options.moveModelProviderSelection(-1)
              return
            }
            if (key.name === 'down' || key.name === 'j' || (key.name === 'n' && key.ctrl)) {
              options.moveModelProviderSelection(1)
              return
            }
            if (key.name === 'return' || key.name === 'enter') {
              options.applyModelOptionsSelection()
            }
            return
          }

          return
        }

        // A zoomed view has its own input; besides that only navigation works here.
        // Permission and question overlays above are handled before this.
        if (options.taskDrawer.zoom) {
          if (key.name === 'escape') {
            options.taskDrawer.returnToMain()
            return
          }
          if (key.name === 'b' && key.ctrl && !key.meta && !key.shift) {
            options.taskDrawer.setOpen(true)
            return
          }
          return
        }

        if (options.conversation.error && key.name === 'escape') {
          options.runtime.conversationStore.setError(null)
          return
        }

        if (options.slashCompletion?.isOpen) {
          if (key.name === 'escape') {
            options.slashCompletion.close()
            return
          }
          if (key.name === 'up' || key.name === 'k' || (key.name === 'p' && key.ctrl)) {
            options.slashCompletion.moveSelection(-1)
            return
          }
          if (key.name === 'down' || key.name === 'j' || (key.name === 'n' && key.ctrl)) {
            options.slashCompletion.moveSelection(1)
            return
          }
          if (key.name === 'tab') {
            options.slashCompletion.selectCurrent()
            return
          }
        }

        if (options.fileMentionCompletion?.isOpen) {
          if (key.name === 'escape') {
            options.fileMentionCompletion.close()
            return
          }
          if (key.name === 'up' || key.name === 'k' || (key.name === 'p' && key.ctrl)) {
            options.fileMentionCompletion.moveSelection(-1)
            return
          }
          if (key.name === 'down' || key.name === 'j' || (key.name === 'n' && key.ctrl)) {
            options.fileMentionCompletion.moveSelection(1)
            return
          }
          if (key.name === 'tab') {
            options.fileMentionCompletion.selectCurrent()
            return
          }
        }

        return
      },
      [options],
    ),
  )
}
