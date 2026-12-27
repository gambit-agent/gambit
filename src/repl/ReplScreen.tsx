import { type ScrollBoxRenderable } from '@opentui/core'
import { useRenderer, useTerminalDimensions } from '@opentui/react'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import type { LaunchOptions } from '../app/launch-options'
import { subscribeRuntimeWarnings } from '../app/runtime-warnings'
import { getConversationGoal } from '../conversation/goal'
import { countSteerableEntries } from '../conversation/steering'
import {
  useAppRuntime,
  useConversationSnapshot,
  usePermissionSnapshot,
  useQuestionSnapshot,
  useTaskSnapshot,
} from '../app/providers'
import { describeError } from '../lib/diagnostics'
import { routeInput } from './input-router'
import { layout, theme, useTheme } from '../ui/theme'
import { useAskUserQuestionController } from '../ui/overlays/AskUserQuestionOverlay'
import { ConversationWidthContext } from '../ui/Markdown'
import { AttachmentViewer, type ViewedAttachment } from '../ui/overlays/AttachmentViewer'
import { ConversationPanel } from '../ui/panels/ConversationPanel'
import { TodoStrip } from '../ui/panels/TodoList'
import { WelcomePanel } from '../ui/panels/WelcomePanel'
import type { ImageAttachment } from '../lib/image-attachments'
import { getTodos } from '../lib/todos'
import { writeSidebarPreference } from '../session/user-config'
import { generateId } from '../lib/id'
import { syncImageAttachments } from '../lib/image-markers'
import { useInteractiveController } from '../lib/interactive/controller'
import { ChangesViewer } from './components/ChangesViewer'
import { PendingPrompts } from './components/PendingPrompts'
import { ReplComposer, type TextareaKeyBinding } from './components/ReplComposer'
import { ReplFooter } from './components/ReplFooter'
import { ReplHeader } from './components/ReplHeader'
import { ReplNotices } from './components/ReplNotices'
import { SessionZoom } from './components/SessionZoom'
import { getTeamTodos, hasSidebarRoom, Sidebar, SIDEBAR_WIDTH } from './components/Sidebar'
import {
  ReplOverlayManager,
  getReplOverlayFocus,
} from './components/ReplOverlayManager'
import { useChangedFiles } from './hooks/useChangedFiles'
import { useClipboardSelection } from './hooks/useClipboardSelection'
import { useComposerTextarea } from './hooks/useComposerTextarea'
import { useConversationAutoScroll } from './hooks/useConversationAutoScroll'
import type { TaskRecord } from '../tasks/task-types'
import { useIdleTurn } from './hooks/useIdleTurn'
import { useFollowUpDrain } from './hooks/useFollowUpDrain'
import { useConnectProvider } from './hooks/useConnectProvider'
import { useMentionCompletion } from './hooks/useMentionCompletion'
import { hasRunningBackgroundWork, useNextPromptSuggestion } from './hooks/useNextPromptSuggestion'
import { usePermissionDiff } from './hooks/usePermissionDiff'
import { usePlanApprovalPreview } from './hooks/usePlanApprovalPreview'
import { useReplComposer } from './hooks/useReplComposer'
import { useReplKeyboard } from './hooks/useReplKeyboard'
import { useReplModelSettings } from './hooks/useReplModelSettings'
import { useReplOverlays } from './hooks/useReplOverlays'
import { useReplSessionLaunch } from './hooks/useReplSessionLaunch'
import { useReplStatus } from './hooks/useReplStatus'
import { useReplSubmit } from './hooks/useReplSubmit'
import { useScrolledUp } from './hooks/useScrolledUp'
import { useSessionPicker } from './hooks/useSessionPicker'
import { useTaskDrawer } from './hooks/useTaskDrawer'
import { useUsage } from './hooks/useUsage'
import { filterTasksBySession } from './task-activity-model'

const textareaKeyBindings: TextareaKeyBinding[] = [
  { name: 'return', action: 'submit' as const },
  { name: 'enter', action: 'submit' as const },
  { name: 'return', shift: true, action: 'newline' as const },
  { name: 'enter', shift: true, action: 'newline' as const },
  { name: 'return', ctrl: true, action: 'newline' as const },
  { name: 'enter', ctrl: true, action: 'newline' as const },
  { name: 'return', meta: true, action: 'newline' as const },
  { name: 'enter', meta: true, action: 'newline' as const },
]

type Viewer =
  | { kind: 'changes'; index: number }
  /** What is attached to the message being written. */
  | { kind: 'draft'; index: number }
  | { kind: 'sent'; index: number; images: readonly ImageAttachment[] }

export interface ReplScreenProps {
  launchOptions: LaunchOptions
}

export function ReplScreen({ launchOptions }: ReplScreenProps) {
  const renderer = useRenderer()
  const { width: terminalWidth, height: terminalHeight } = useTerminalDimensions()
  const runtime = useAppRuntime()
  const conversation = useConversationSnapshot()
  const taskSnapshot = useTaskSnapshot()
  const permissionSnapshot = usePermissionSnapshot()
  const questionSnapshot = useQuestionSnapshot()
  const questionController = useAskUserQuestionController({
    record: questionSnapshot.activeRequest,
    onResolve: (id, bundle) => runtime.questionEngine.resolve(id, bundle),
    onReject: (id, reason) => runtime.questionEngine.reject(id, new Error(reason)),
  })

  const composer = useReplComposer({ runtime })
  const { inputValue, setInputValue } = composer
  const overlays = useReplOverlays({ runtime })
  const { isLight, activeThemeId } = useTheme()
  const scrollboxRef = useRef<ScrollBoxRenderable | null>(null)
  const zoomScrollboxRef = useRef<ScrollBoxRenderable | null>(null)
  const planScrollboxRef = useRef<ScrollBoxRenderable | null>(null)

  const {
    state: sessionPickerState,
    options: sessionPickerOptions,
    sessionInitializing,
    setSessionInitializing,
    dismiss: dismissSessionPicker,
    refresh: refreshSessionPicker,
    startFreshConversation,
    open: openSessionPicker,
    moveSelection: moveSessionSelection,
    setSelection: setSessionSelection,
    selectByIndex: selectSessionByIndex,
    handleFilterChange: handleSessionFilterChange,
    handleFilterSubmit: handleSessionFilterSubmit,
  } = useSessionPicker({ runtime, conversation, initialInitializing: launchOptions.mode !== 'new' })

  useReplSessionLaunch({ launchOptions, runtime, refreshSessionPicker, setSessionInitializing })

  const {
    modelId, apiKey, reasoningEffort, providerSlug, contextUsage,
    persistModelSelection, refreshOpenRouterCredential, modelPicker,
  } = useReplModelSettings({
    runtime,
    messages: conversation.messages,
    contextOverheadTokens: conversation.contextOverheadTokens,
  })

  const connectProvider = useConnectProvider({
    runtime,
    onProviderCredentialChange: (providerId) => {
      if (providerId === 'openrouter') refreshOpenRouterCredential()
    },
  })

  const {
    state: modelPickerState, open: openModelPicker, moveSelection: moveModelSelection,
    close: closeModelPicker, handleFilterChange: handleModelFilterChange,
    handleFilterSubmit, moveReasoningEffort: moveModelReasoningEffort,
    moveProviderSelection: moveModelProviderSelection, setProviderSelection: setModelProviderSelection,
    applyOptionsSelection: applyModelOptionsSelection, selectByIndex: selectModelByIndex,
    selectById: selectModelById, setSelection: setModelSelection,
  } = modelPicker

  const currentGoal = useMemo(() => getConversationGoal(conversation.messages), [conversation.messages])
  // The task store is scoped to the workspace, so it accumulates tasks from
  // every past conversation. The activity drawer and footer only surface the
  // current session's tasks — older processes are no longer relevant.
  const sessionTasks = useMemo(
    () => filterTasksBySession(taskSnapshot.tasks, conversation.conversationId),
    [taskSnapshot.tasks, conversation.conversationId],
  )
  const team = useSyncExternalStore(
    runtime.teamRunner.subscribe,
    () => runtime.teamRunner.getTeam(conversation.conversationId)?.getSnapshot() ?? null,
  )
  const runningBackgroundWork = hasRunningBackgroundWork(sessionTasks, team !== null)

  const taskDrawer = useTaskDrawer({ sessionTasks, conversation, runtime, renderer })
  const zoomed = taskDrawer.zoom !== null
  const mention = useMentionCompletion({ inputValue, setInputValue, textareaRef: composer.textareaRef })
  const suggestionMeter = useMemo(
    () => runtime.usage.createMeter({ conversationId: conversation.conversationId, source: 'suggestion' }),
    [conversation.conversationId, runtime.usage],
  )
  const nextPromptSuggestion = useNextPromptSuggestion({
    messages: conversation.messages,
    status: conversation.status,
    error: conversation.error,
    conversationId: conversation.conversationId,
    modelId,
    apiKey,
    providerSlug,
    inputValue,
    setInputValue,
    hasRunningBackgroundWork: runningBackgroundWork,
    meter: suggestionMeter,
  })

  const [viewer, setViewer] = useState<Viewer | null>(null)
  const closeViewer = useCallback(() => setViewer(null), [])
  const openChanges = useCallback((index = 0) => setViewer({ kind: 'changes', index }), [])
  const openSentImages = useCallback(
    (images: readonly ImageAttachment[], index: number) => setViewer({ kind: 'sent', images, index }),
    [],
  )
  /** Set below, once it is known what is attached. */
  const draftItemsRef = useRef<readonly ViewedAttachment[]>([])
  const openDraftAttachments = useCallback((index = 0) => {
    if (draftItemsRef.current.length > 0) setViewer({ kind: 'draft', index })
  }, [])

  const [wantsSidebar, setWantsSidebar] = useState(runtime.showSidebar)
  const toggleSidebar = useCallback(() => {
    if (!hasSidebarRoom(terminalWidth)) {
      runtime.conversationStore.setError('Warning: The terminal is too narrow for the sidebar.')
      return
    }
    setWantsSidebar(!wantsSidebar)
    void writeSidebarPreference(!wantsSidebar).catch((error: unknown) => {
      runtime.conversationStore.setError(describeError(error))
    })
  }, [runtime.conversationStore, terminalWidth, wantsSidebar])

  useReplKeyboard({
    viewerOpen: viewer !== null,
    openChanges: () => openChanges(),
    openAttachments: () => openDraftAttachments(),
    toggleSidebar,
    runtime,
    scrollboxRef,
    zoomScrollboxRef,
    planScrollboxRef,
    conversation,
    permissionSnapshot,
    questionSnapshot,
    questionController,
    modelPickerState,
    openModelPicker,
    closeModelPicker,
    moveModelSelection,
    moveModelReasoningEffort,
    moveModelProviderSelection,
    applyModelOptionsSelection,
    sessionPickerState,
    dismissSessionPicker,
    startFreshConversation,
    moveSessionSelection,
    mcpOverlayOpen: overlays.mcpOpen,
    setMcpOverlayOpen: overlays.setMcpOpen,
    transcriptMode: overlays.transcriptMode,
    setTranscriptMode: overlays.setTranscriptMode,
    toggleTheme: overlays.themePicker.toggle,
    themePicker: {
      isOpen: overlays.themePicker.isOpen,
      moveSelection: overlays.themePicker.moveSelection,
      confirm: overlays.themePicker.confirm,
      cancel: overlays.themePicker.cancel,
    },
    connectPicker: {
      isOpen: connectProvider.state.isOpen,
      step: connectProvider.state.step,
      moveSelection: connectProvider.moveSelection,
      enterSelected: connectProvider.enterSelected,
      confirmDisconnect: connectProvider.confirmDisconnect,
      back: connectProvider.back,
      close: connectProvider.close,
    },
    setPermissionExplainOpen: overlays.setPermissionExplainOpen,
    taskDrawer,
    fileMentionCompletion: {
      isOpen: mention.fileMention.isOpen,
      moveSelection: mention.moveFileMentionSelection,
      selectCurrent: mention.selectFileMention,
      close: mention.closeFileMention,
    },
    slashCompletion: {
      isOpen: mention.slashCompletion.isOpen,
      moveSelection: mention.moveSlashCompletionSelection,
      selectCurrent: mention.selectSlashCompletion,
      close: mention.closeSlashCompletion,
    },
  })

  const performSubmit = useReplSubmit({
    runtime,
    conversation,
    modelId,
    apiKey,
    reasoningEffort,
    providerSlug,
    clearComposer: composer.clearComposer,
    openModelPicker,
    openSessionPicker,
    startFreshConversation,
    persistModelSelection,
    handleModelFilterSubmit: handleFilterSubmit,
    modelPickerFetchState: modelPickerState.fetchState,
    setMcpOverlayOpen: overlays.setMcpOpen,
    openThemesPicker: overlays.themePicker.open,
    openConnectPicker: connectProvider.open,
    openChanges: () => openChanges(),
    toggleSidebar,
  })

  const composerInputActive =
    !sessionInitializing &&
    !viewer &&
    !zoomed &&
    !modelPickerState.isOpen &&
    !sessionPickerState.isOpen &&
    !overlays.mcpOpen &&
    !overlays.themePicker.isOpen &&
    !connectProvider.state.isOpen &&
    !permissionSnapshot.activeRequest &&
    !questionSnapshot.activeRequest

  // Called before the controller so `scrollToBottom` can be handed to it:
  // the user's own submission must scroll the conversation into view even
  // when they had scrolled up, while streaming updates keep respecting the
  // read-scrollback protection inside the hook.
  const { scrollToBottom } = useConversationAutoScroll(scrollboxRef, conversation.messages)

  const interactive = useInteractiveController({
    initialThinkingEnabled: runtime.showThinking,
    inputValue,
    setInputValue,
    attachments: composer.attachments,
    setAttachments: composer.setAttachments,
    onImagePaste: composer.handleImagePaste,
    insertText: composer.insertText,
    createRewindPoint: runtime.rewinder.createPoint,
    isRunning: conversation.status === 'running',
    permissionMode: permissionSnapshot.mode,
    onCyclePermissionMode: () => {
      const newMode = runtime.permissionEngine.cycleMode()
      const activeRequest = runtime.permissionEngine.getSnapshot().activeRequest
      if (newMode === 'Auto-accept' && activeRequest && !activeRequest.metadata?.askedBecause) {
        void runtime.permissionEngine.resolve(activeRequest.id, 'allow')
      }
    },
    performSubmit,
    onAbort: () => {
      // The status turns idle before the turn has wound down.
      runtime.agentReports.pause()
      runtime.conversationStore.setError('Generation cancelled.')
      runtime.conversationStore.setStatus('idle')
    },
    onRewind: (point) => {
      runtime.conversationStore.setError(null)
      runtime.conversationStore.setStatus('idle')
      void runtime.rewinder.rewind(point).catch((error: unknown) => {
        runtime.conversationStore.setError(`Could not rewind: ${describeError(error)}`)
      })
    },
    onBackgroundRequest: (rawCommand) => {
      const routed = routeInput(rawCommand)
      if (routed.kind !== 'local' || routed.channel !== 'shell' || !routed.argument) {
        taskDrawer.setOpen(true)
        return false
      }
      void (async () => {
        try {
          const result = await runtime.runShellCommand(routed.argument, { background: true })
          await runtime.conversationStore.pushMessage({
            id: generateId(),
            role: 'system',
            content: `Started background task ${result.taskId} (${routed.argument}).`,
            timestamp: new Date().toISOString(),
          })
        } catch (error) {
          runtime.conversationStore.setError(error instanceof Error ? error.message : String(error))
        }
      })()
      return true
    },
    onToggleBackgroundTasks: () => taskDrawer.toggleOpen(),
    acceptSuggestion: nextPromptSuggestion.acceptSuggestion,
    onSubmitted: scrollToBottom,
    keyboardEnabled: composerInputActive && !taskDrawer.isOpen,
    historyNavigationEnabled: composerInputActive && !taskDrawer.isOpen && !mention.fileMention.isOpen && !mention.slashCompletion.isOpen,
    completionNavigationActive: composerInputActive && (mention.fileMention.isOpen || mention.slashCompletion.isOpen),
    getComposerCursor: useCallback(() => {
      const textarea = composer.textareaRef.current
      if (!textarea) return null
      const { row } = textarea.logicalCursor
      const lineCount = textarea.plainText.split('\n').length
      return { row, lineCount }
    }, [composer.textareaRef]),
  })

  useFollowUpDrain({
    status: conversation.status,
    // The queue snapshot's identity changes on every mutation, re-running the
    // drain effect even when the status/handlers stay stable (e.g. an entry
    // queued while idle, or leftovers after a local-only slash command).
    queueVersion: interactive.followUpQueue,
    isRunActive: interactive.isRunActive,
    drainFollowUp: interactive.drainFollowUp,
    submit: interactive.submitFollowUp,
  })

  useIdleTurn({
    reports: runtime.agentReports,
    loops: runtime.loopRunner,
    conversationId: conversation.conversationId,
    ready: conversation.status === 'idle' && interactive.followUpQueue.length === 0 && !sessionInitializing,
    continueConversation: interactive.continueConversation,
  })

  // Hand the composer's queue to the running turn. Registered here rather than
  // inside the controller because the bridge belongs to the runtime, which the
  // controller does not see.
  useEffect(() => {
    runtime.steering.setSource(interactive.drainSteerable)
    return () => {
      runtime.steering.setSource(null)
    }
  }, [interactive.drainSteerable, runtime.steering])

  // Whatever the turn is waiting for steps aside, so it gets to the message.
  const newestQueued = interactive.followUpQueue.at(-1)
  const canSteer = countSteerableEntries(interactive.followUpQueue) > 0
  useEffect(() => {
    if (newestQueued) runtime.steering.notifyQueued({ steerable: canSteer })
  }, [canSteer, newestQueued, runtime.steering])

  useEffect(() => {
    overlays.setPermissionExplainOpen(false)
  }, [permissionSnapshot.activeRequest, overlays.setPermissionExplainOpen])

  // Runtime warnings are kept off the terminal (see runtime-warnings.ts) but
  // still surfaced here as a normal notice, coalesced so a burst does not
  // thrash the banner. The full list is written to the warnings log file.
  useEffect(() => {
    const seen = new Set<string>()
    return subscribeRuntimeWarnings((warning) => {
      const message = `${warning.name}: ${warning.message}`
      if (seen.has(message)) {
        return
      }
      seen.add(message)
      runtime.conversationStore.setError(message)
    })
  }, [runtime.conversationStore])

  const overlayFocus = getReplOverlayFocus({
    sessionInitializing,
    modelPickerOpen: modelPickerState.isOpen,
    sessionPickerOpen: sessionPickerState.isOpen,
    mcpOverlayOpen: overlays.mcpOpen,
    themesOverlayOpen: overlays.themePicker.isOpen,
    connectPickerOpen: connectProvider.state.isOpen,
    permissionOpen: Boolean(permissionSnapshot.activeRequest),
    questionOpen: Boolean(questionSnapshot.activeRequest),
  })

  const { pastedTexts, expandPastedText } = interactive
  const draftItems = useMemo((): ViewedAttachment[] => [
    ...composer.attachments.map((image) => ({ kind: 'image' as const, image })),
    ...pastedTexts.map(({ label, text }) => ({ kind: 'text' as const, label, text })),
  ], [composer.attachments, pastedTexts])
  draftItemsRef.current = draftItems
  const chips = useMemo(
    () => [...composer.attachments.flatMap(({ marker }) => marker ?? []), ...pastedTexts.map(({ label }) => label)],
    [composer.attachments, pastedTexts],
  )
  /** Takes the label out of the message, and with it what it stands for. */
  const removeDraftItem = useCallback((item: ViewedAttachment) => {
    const label = item.kind === 'image' ? item.image.marker : item.label
    if (label) setInputValue((current) => current.replace(label, '').replace(/ {2,}/g, ' '))
    if (item.kind === 'image') composer.setAttachments((current) => current.filter(({ id }) => id !== item.image.id))
    if (draftItemsRef.current.length <= 1) closeViewer()
    else setViewer((current) => (current?.kind === 'draft' ? { ...current, index: Math.max(0, current.index - 1) } : current))
  }, [closeViewer, composer.setAttachments, setInputValue])

  const { handleTextareaContentChange, handleTextareaSubmit } = useComposerTextarea({
    chips,
    inputValue,
    textareaRef: composer.textareaRef,
    activeThemeId,
    // The drawer and the zoomed transcript cover the composer: a stray Enter must never submit the draft they are covering.
    enabled: overlayFocus.mainInput && !taskDrawer.isOpen && !zoomed && !viewer,
    onInput: (value) => {
      const displayValue = interactive.handleInput(value)
      // Deleting an `[Image #N]` marker detaches the image it stood for.
      composer.setAttachments((current) => syncImageAttachments(displayValue, current))
      return displayValue
    },
    onSubmit: (value) => {
      if (mention.slashCompletion.isOpen) {
        mention.selectSlashCompletion()
        return
      }
      if (mention.fileMention.isOpen) {
        mention.selectFileMention()
        return
      }
      void interactive.handleSubmit(value)
    },
  })

  const handleMouseUp = useClipboardSelection(renderer, runtime)
  const activePlanContent = usePlanApprovalPreview(
    permissionSnapshot.activeRequest,
    conversation.conversationId,
  )
  const followUpCount = interactive.followUpQueue.length
  // Entries at the head of the queue that the running turn will pick up at its
  // next step boundary, rather than after it finishes.
  const steeringCount =
    conversation.status === 'running' && runtime.steering.isConnected
      ? countSteerableEntries(interactive.followUpQueue)
      : 0
  const {
    shortModelDisplay,
    activeTasks,
    recentTasks,
    footerSegments,
  } = useReplStatus({
    conversation,
    showThinking: interactive.thinkingEnabled,
    tasks: sessionTasks,
    modelId,
    reasoningEffort,
    providerSlug,
    permissionMode: permissionSnapshot.mode,
    agentName: runtime.sessionAgent?.definition.id,
    isLight,
    terminalWidth,
    followUpCount,
    steeringCount,
  })
  const sendToAgent = useCallback(async (task: TaskRecord, message: string): Promise<string> => {
    if (!modelId?.trim()) throw new Error('Select a model first (/model).')
    const defaults = await runtime.conversationRunner.getDelegationDefaults({
      modelId, apiKey: apiKey.trim(), reasoningEffort, providerSlug,
    })
    const { delivered } = await runtime.agentTaskRunner.message({
      ...defaults, taskId: task.id, message, fromUser: true, background: true,
    })
    return delivered ? 'Sent. The agent reads it now.' : 'Sent. The agent is working again.'
  }, [apiKey, modelId, providerSlug, reasoningEffort, runtime])
  const handleConversationClipboardError = useCallback((error: Error) => {
    runtime.conversationStore.setError(error.message)
  }, [runtime.conversationStore])

  const todos = useMemo(() => getTodos(conversation.messages), [conversation.messages])
  const cost = useUsage(runtime.usage, conversation.conversationId)
  const changedFiles = useChangedFiles(runtime.fileHistory, conversation.conversationId)
  const permissionFiles = usePermissionDiff(permissionSnapshot.activeRequest)
  const isScrolledUp = useScrolledUp(scrollboxRef)
  const showSidebar = wantsSidebar && hasSidebarRoom(terminalWidth)
    && (todos.length > 0 || team !== null || changedFiles.length > 0 || activeTasks.length > 0 || Boolean(currentGoal))
  const isEmpty = !sessionInitializing && conversation.messages.every(({ hidden }) => hidden)

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      paddingX={layout.screenPadding}
      backgroundColor={theme.background}
      onMouseUp={handleMouseUp}
    >
      <ReplHeader />

      <box flexDirection="row" flexGrow={1} flexShrink={1} minHeight={0}>
        {isEmpty ? <WelcomePanel model={modelId} isAnimated={runtime.showAnimations} /> : (
          <ConversationWidthContext.Provider value={showSidebar ? terminalWidth - SIDEBAR_WIDTH : null}>
            <ConversationPanel
              showThinking={interactive.thinkingEnabled}
              messages={conversation.messages}
              scrollboxRef={scrollboxRef}
              isLightTheme={isLight}
              activeThemeId={activeThemeId}
              transcriptMode={overlays.transcriptMode}
              onClipboardError={handleConversationClipboardError}
              onOpenImages={openSentImages}
            />
          </ConversationWidthContext.Provider>
        )}
        {showSidebar ? (
          <Sidebar
            todos={todos}
            team={team}
            files={changedFiles}
            jobs={activeTasks}
            goal={currentGoal}
            cost={cost}
            onOpenChanges={openChanges}
            onOpenJobs={() => taskDrawer.setOpen(true)}
          />
        ) : null}
      </box>

      {isScrolledUp && !isEmpty ? (
        <box alignItems="center" flexShrink={0} height={1} onMouseDown={(event) => { event.preventDefault(); scrollToBottom() }}>
          <text fg={theme.headerAccent} bg={theme.selectedBg} content=" ↓ To the latest · Ctrl+End " />
        </box>
      ) : null}
      {showSidebar ? null : <TodoStrip todos={todos} />}
      {showSidebar || !team ? null : <TodoStrip title={`Team ${team.name}`} todos={getTeamTodos(team)} />}

      <ReplNotices
        error={conversation.error}
        historySearch={interactive.historySearch}
        exitPending={interactive.exitPending}
        runningJobs={activeTasks.length}
        transcriptMode={overlays.transcriptMode}
        sessionInitializing={sessionInitializing}
      />

      <PendingPrompts
        prompts={interactive.followUpQueue}
        steeringCount={steeringCount}
        terminalHeight={terminalHeight}
        terminalWidth={terminalWidth}
        canEdit={composerInputActive && !taskDrawer.isOpen && !interactive.historySearch.active && !inputValue}
      />

      <ReplOverlayManager
        showThinking={interactive.thinkingEnabled}
        sessionInitializing={sessionInitializing}
        modelId={modelId}
        modelPickerState={modelPickerState}
        sessionPickerState={sessionPickerState}
        sessionPickerOptions={sessionPickerOptions}
        mcpOverlayOpen={overlays.mcpOpen}
        themesOverlayOpen={overlays.themePicker.isOpen}
        themePickerEntries={overlays.themePicker.entries}
        themePickerIndex={overlays.themePicker.selectedIndex}
        themePickerActiveId={overlays.themePicker.activeId}
        connectPickerState={connectProvider.state}
        permissionRequest={permissionSnapshot.activeRequest}
        permissionExplainOpen={overlays.permissionExplainOpen}
        permissionFiles={permissionFiles}
        activePlanContent={activePlanContent}
        planScrollboxRef={planScrollboxRef}
        questionOpen={Boolean(questionSnapshot.activeRequest)}
        questionController={questionController}
        tasksOpen={taskDrawer.isOpen}
        tasks={sessionTasks}
        taskRows={taskDrawer.rows}
        selectedTaskIndex={taskDrawer.selectedIndex}
        goal={currentGoal}
        taskFilter={taskDrawer.filter}
        taskSearchQuery={taskDrawer.searchQuery}
        taskSearchActive={taskDrawer.searchActive}
        taskDetailFocused={taskDrawer.detailFocused}
        taskOutputExpanded={taskDrawer.outputExpanded}
        taskCosts={cost.byTask}
        onTaskSearchChange={taskDrawer.setSearchQuery}
        terminalWidth={terminalWidth}
        terminalHeight={terminalHeight}
        onModelFilterChange={handleModelFilterChange}
        onModelFilterSubmit={handleFilterSubmit}
        onModelOptionChange={(index) => setModelSelection(index)}
        onModelOptionSelect={(index, modelOptionId) => {
          if (modelOptionId) {
            selectModelById(modelOptionId)
            return
          }
          selectModelByIndex(index)
        }}
        onModelProviderOptionChange={setModelProviderSelection}
        onModelProviderOptionSelect={(index) => {
          setModelProviderSelection(index)
          applyModelOptionsSelection(index)
        }}
        onModelClose={closeModelPicker}
        onTasksClose={taskDrawer.close}
        onSessionFilterChange={handleSessionFilterChange}
        onSessionFilterSubmit={handleSessionFilterSubmit}
        onSessionOptionChange={setSessionSelection}
        onSessionOptionSelect={(index) => {
          void selectSessionByIndex(index)
        }}
        onThemeMove={overlays.themePicker.moveSelection}
        onThemeSelect={overlays.themePicker.confirm}
        onThemeClose={overlays.themePicker.cancel}
        onConnectMove={connectProvider.moveSelection}
        onConnectEnter={connectProvider.enterSelected}
        onConnectInputChange={connectProvider.handleInputChange}
        onConnectSubmitInput={connectProvider.submitInput}
        onConnectConfirmDisconnect={connectProvider.confirmDisconnect}
        onConnectBack={connectProvider.back}
        onConnectClose={connectProvider.close}
      />

      <ReplComposer
        inputValue={inputValue}
        attachments={composer.attachments}
        pastedTexts={pastedTexts}
        terminalWidth={terminalWidth}
        terminalHeight={terminalHeight}
        onRemoveAttachment={(id) => {
          const image = composer.attachments.find((item) => item.id === id)
          if (image) removeDraftItem({ kind: 'image', image })
        }}
        onOpenAttachment={openDraftAttachments}
        textareaRef={composer.textareaRef}
        focused={overlayFocus.mainInput && !taskDrawer.isOpen && !zoomed && !viewer}
        keyBindings={textareaKeyBindings}
        onContentChange={handleTextareaContentChange}
        onSubmit={handleTextareaSubmit}
        suggestion={nextPromptSuggestion.suggestion}
        fileMention={mention.fileMention}
        slashCompletion={mention.slashCompletion}
      />
      <ReplFooter
        segments={footerSegments}
        contextUsage={contextUsage}
        shortModelDisplay={shortModelDisplay}
        activeTasks={activeTasks}
        goalActive={Boolean(currentGoal)}
        cost={showSidebar ? undefined : cost}
      />

      <SessionZoom
        target={taskDrawer.zoom}
        showThinking={interactive.thinkingEnabled}
        isLightTheme={isLight}
        activeThemeId={activeThemeId}
        scrollboxRef={zoomScrollboxRef}
        onClipboardError={handleConversationClipboardError}
        inputFocused={overlayFocus.mainInput && !taskDrawer.isOpen}
        keyBindings={textareaKeyBindings}
        onSendMessage={sendToAgent}
      />

      {viewer?.kind === 'changes' ? (
        <ChangesViewer files={changedFiles} initialIndex={viewer.index} onClose={closeViewer} />
      ) : null}
      {viewer && viewer.kind !== 'changes' ? (
        <AttachmentViewer
          items={viewer.kind === 'draft' ? draftItems : viewer.images.map((image) => ({ kind: 'image', image }))}
          index={viewer.index}
          isDraft={viewer.kind === 'draft'}
          onSelect={(index) => setViewer({ ...viewer, index })}
          onRemove={removeDraftItem}
          onEdit={(label) => {
            expandPastedText(label)
            closeViewer()
          }}
          onClose={closeViewer}
        />
      ) : null}
    </box>
  )
}
