import { type ScrollBoxRenderable } from '@opentui/core'
import { useRenderer, useTerminalDimensions } from '@opentui/react'
import { useCallback, useEffect, useMemo, useRef, type SetStateAction } from 'react'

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
import type { UIMessage } from '../types/chat'
import { routeInput } from './input-router'
import { layout, theme, useTheme } from '../ui/theme'
import { useAskUserQuestionController } from '../ui/overlays/AskUserQuestionOverlay'
import { ConversationPanel } from '../ui/panels/ConversationPanel'
import { generateId } from '../lib/id'
import { syncImageAttachments } from '../lib/image-markers'
import { useInteractiveController } from '../lib/interactive/controller'
import { PendingPrompts } from './components/PendingPrompts'
import { ReplComposer, type TextareaKeyBinding } from './components/ReplComposer'
import { ReplFooter } from './components/ReplFooter'
import { ReplHeader } from './components/ReplHeader'
import { ReplNotices } from './components/ReplNotices'
import { SessionZoom } from './components/SessionZoom'
import {
  ReplOverlayManager,
  getReplOverlayFocus,
} from './components/ReplOverlayManager'
import { useClipboardSelection } from './hooks/useClipboardSelection'
import { useComposerTextarea } from './hooks/useComposerTextarea'
import { useConversationAutoScroll } from './hooks/useConversationAutoScroll'
import type { TaskRecord } from '../tasks/task-types'
import { useAgentReportTurn } from './hooks/useAgentReportTurn'
import { useFollowUpDrain } from './hooks/useFollowUpDrain'
import { useConnectProvider } from './hooks/useConnectProvider'
import { useMentionCompletion } from './hooks/useMentionCompletion'
import { useNextPromptSuggestion } from './hooks/useNextPromptSuggestion'
import { usePlanApprovalPreview } from './hooks/usePlanApprovalPreview'
import { useReplComposer } from './hooks/useReplComposer'
import { useReplKeyboard } from './hooks/useReplKeyboard'
import { useReplModelSettings } from './hooks/useReplModelSettings'
import { useReplOverlays } from './hooks/useReplOverlays'
import { useReplSessionLaunch } from './hooks/useReplSessionLaunch'
import { useReplStatus } from './hooks/useReplStatus'
import { useReplSubmit } from './hooks/useReplSubmit'
import { useSessionPicker } from './hooks/useSessionPicker'
import { useTaskDrawer } from './hooks/useTaskDrawer'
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

  const interactiveMessages = useMemo<UIMessage[]>(
    () => conversation.messages.map((message) => ({ ...message, timestamp: new Date(message.timestamp) })),
    [conversation.messages],
  )
  const currentGoal = useMemo(() => getConversationGoal(conversation.messages), [conversation.messages])
  // The task store is scoped to the workspace, so it accumulates tasks from
  // every past conversation. The activity drawer and footer only surface the
  // current session's tasks — older processes are no longer relevant.
  const sessionTasks = useMemo(
    () => filterTasksBySession(taskSnapshot.tasks, conversation.conversationId),
    [taskSnapshot.tasks, conversation.conversationId],
  )

  const taskDrawer = useTaskDrawer({ sessionTasks, conversation, runtime, renderer })
  const zoomed = taskDrawer.zoom !== null
  const mention = useMentionCompletion({ inputValue, setInputValue, textareaRef: composer.textareaRef })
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
  })

  useReplKeyboard({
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
  })

  const setConversationMessages = useCallback(
    (next: SetStateAction<UIMessage[]>) => {
      const resolvedMessages = typeof next === 'function' ? next(interactiveMessages) : next
      void runtime.conversationStore.replaceMessages(
        resolvedMessages.map((message) => ({ ...message, timestamp: message.timestamp.toISOString() })),
      )
    },
    [interactiveMessages, runtime.conversationStore],
  )

  const composerInputActive =
    !sessionInitializing &&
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
    messages: interactiveMessages,
    setMessages: setConversationMessages,
    isRunning: conversation.status === 'running',
    permissionMode: permissionSnapshot.mode,
    onCyclePermissionMode: () => {
      const newMode = runtime.permissionEngine.cycleMode()
      const activeRequest = runtime.permissionEngine.getSnapshot().activeRequest
      if (newMode === 'Auto-accept' && activeRequest) {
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
    onRewind: () => {
      runtime.agentReports.pause()
      runtime.conversationStore.setError(null)
      runtime.conversationStore.setStatus('idle')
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

  useAgentReportTurn({
    reports: runtime.agentReports,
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

  const { handleTextareaContentChange, handleTextareaSubmit } = useComposerTextarea({
    inputValue,
    textareaRef: composer.textareaRef,
    activeThemeId,
    // The drawer and the zoomed transcript cover the composer: a stray Enter must never submit the draft they are covering.
    enabled: overlayFocus.mainInput && !taskDrawer.isOpen && !zoomed,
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

  return (
    <box
      flexDirection="column"
      flexGrow={1}
      paddingX={layout.screenPadding}
      backgroundColor={theme.background}
      onMouseUp={handleMouseUp}
    >
      <ReplHeader />

      <ConversationPanel
        showThinking={interactive.thinkingEnabled}
        messages={conversation.messages}
        scrollboxRef={scrollboxRef}
        isLightTheme={isLight}
        activeThemeId={activeThemeId}
        transcriptMode={overlays.transcriptMode}
        onClipboardError={handleConversationClipboardError}
      />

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
        onRemoveAttachment={(id) => composer.setAttachments((current) => current.filter((item) => item.id !== id))}
        textareaRef={composer.textareaRef}
        focused={overlayFocus.mainInput && !taskDrawer.isOpen && !zoomed}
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
    </box>
  )
}
