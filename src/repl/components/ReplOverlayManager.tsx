import type { ScrollBoxRenderable } from '@opentui/core'
import type { RefObject } from 'react'

import type { ModelPickerState } from '../../lib/modelPicker'
import type { ConnectProviderState } from '../hooks/useConnectProvider'
import type { ThemePickerEntry } from '../../ui/overlays/ThemePickerOverlay'
import type { PermissionRequestRecord } from '../../permissions/permission-types'
import type { TaskRecord } from '../../tasks/task-types'
import { MCPServerManagerOverlay } from '../../ui/overlays/MCPServerManagerOverlay'
import {
  AskUserQuestionOverlay,
  type AskUserQuestionController,
} from '../../ui/overlays/AskUserQuestionOverlay'
import { PermissionOverlay } from '../../ui/overlays/PermissionOverlay'
import { PlanApprovalOverlay } from '../../ui/overlays/PlanApprovalOverlay'
import {
  SessionPickerOverlay,
  type SessionPickerOption,
} from '../../ui/overlays/SessionPickerOverlay'
import { ThemePickerOverlay } from '../../ui/overlays/ThemePickerOverlay'
import { ConnectProviderOverlay } from '../../ui/overlays/ConnectProviderOverlay'
import { ModelPickerOverlay } from '../../ui/model-picker/ModelPickerOverlay'
import type { DiffFile } from '../../lib/diff-model'
import { listMCPServerConfigs } from '../../lib/mcp-config'
import type { SessionPickerState } from '../hooks/useSessionPicker'
import { TaskDrawer } from './TaskDrawer'
import type { DrawerRow } from '../session-navigation'
import type { UsageTotals } from '../../session/usage-tracker'
import type { ActivityFilter } from '../task-activity-model'

type FocusedOverlay = 'permission' | 'question' | 'mcp' | 'themes' | 'connect' | 'model' | 'session' | null

export interface ReplOverlayManagerProps {
  showThinking: boolean
  sessionInitializing: boolean
  modelId: string | null
  modelPickerState: ModelPickerState
  sessionPickerState: SessionPickerState
  sessionPickerOptions: SessionPickerOption[]
  mcpOverlayOpen: boolean
  themesOverlayOpen: boolean
  themePickerEntries: ThemePickerEntry[]
  themePickerIndex: number
  themePickerActiveId: string
  connectPickerState: ConnectProviderState
  permissionRequest: PermissionRequestRecord | null
  permissionExplainOpen: boolean
  permissionFiles: readonly DiffFile[]
  activePlanContent: string | null
  planScrollboxRef: RefObject<ScrollBoxRenderable | null>
  questionOpen: boolean
  questionController: AskUserQuestionController
  tasksOpen: boolean
  tasks: TaskRecord[]
  taskRows: DrawerRow[]
  selectedTaskIndex: number
  goal: string | null
  taskFilter: ActivityFilter
  taskSearchQuery: string
  taskSearchActive: boolean
  taskDetailFocused: boolean
  taskOutputExpanded: boolean
  taskCosts?: ReadonlyMap<string, UsageTotals>
  onTaskSearchChange: (value: string) => void
  terminalWidth: number
  terminalHeight: number
  onModelFilterChange: (value: string) => void
  onModelFilterSubmit: (value: string) => void
  onModelOptionChange: (index: number, modelId?: string) => void
  onModelOptionSelect: (index: number, modelId?: string) => void
  onModelProviderOptionChange: (index: number) => void
  onModelProviderOptionSelect: (index: number) => void
  onModelClose: () => void
  onTasksClose: () => void
  onSessionFilterChange: (value: string) => void
  onSessionFilterSubmit: (value: string) => void
  onSessionOptionChange: (index: number) => void
  onSessionOptionSelect: (index: number) => void
  onThemeMove: (delta: number) => void
  onThemeSelect: () => void
  onThemeClose: () => void
  onConnectMove: (delta: number) => void
  onConnectEnter: () => void
  onConnectInputChange: (value: string) => void
  onConnectSubmitInput: () => void
  onConnectConfirmDisconnect: () => void
  onConnectBack: () => void
  onConnectClose: () => void
}

export function getReplOverlayFocus(options: {
  sessionInitializing: boolean
  modelPickerOpen: boolean
  sessionPickerOpen: boolean
  mcpOverlayOpen: boolean
  themesOverlayOpen: boolean
  connectPickerOpen: boolean
  permissionOpen: boolean
  questionOpen: boolean
}): {
  focusedOverlay: FocusedOverlay
  mainInput: boolean
  modelPicker: boolean
  sessionPicker: boolean
  questionOverlay: boolean
} {
  const focusedOverlay =
    options.permissionOpen
      ? 'permission'
      : options.questionOpen
        ? 'question'
        : options.mcpOverlayOpen
          ? 'mcp'
          : options.themesOverlayOpen
            ? 'themes'
          : options.connectPickerOpen
            ? 'connect'
          : options.modelPickerOpen
            ? 'model'
            : options.sessionPickerOpen
              ? 'session'
              : null

  return {
    focusedOverlay,
    mainInput: !focusedOverlay && !options.sessionInitializing,
    modelPicker: focusedOverlay === 'model',
    sessionPicker: focusedOverlay === 'session',
    questionOverlay: focusedOverlay === 'question',
  }
}

export function ReplOverlayManager({
  showThinking,
  sessionInitializing,
  modelId,
  modelPickerState,
  sessionPickerState,
  sessionPickerOptions,
  mcpOverlayOpen,
  themesOverlayOpen,
  themePickerEntries,
  themePickerIndex,
  themePickerActiveId,
  connectPickerState,
  permissionRequest,
  permissionExplainOpen,
  permissionFiles,
  activePlanContent,
  planScrollboxRef,
  questionOpen,
  questionController,
  tasksOpen,
  tasks,
  taskRows,
  selectedTaskIndex,
  taskFilter,
  taskSearchQuery,
  taskSearchActive,
  taskDetailFocused,
  taskOutputExpanded,
  taskCosts,
  onTaskSearchChange,
  goal,
  terminalWidth,
  terminalHeight,
  onModelFilterChange,
  onModelFilterSubmit,
  onModelOptionChange,
  onModelOptionSelect,
  onModelProviderOptionChange,
  onModelProviderOptionSelect,
  onModelClose,
  onTasksClose,
  onSessionFilterChange,
  onSessionFilterSubmit,
  onSessionOptionChange,
  onSessionOptionSelect,
  onThemeMove,
  onThemeSelect,
  onThemeClose,
  onConnectMove,
  onConnectEnter,
  onConnectInputChange,
  onConnectSubmitInput,
  onConnectConfirmDisconnect,
  onConnectBack,
  onConnectClose,
}: ReplOverlayManagerProps) {
  const focus = getReplOverlayFocus({
    sessionInitializing,
    modelPickerOpen: modelPickerState.isOpen,
    sessionPickerOpen: sessionPickerState.isOpen,
    mcpOverlayOpen,
    themesOverlayOpen,
    connectPickerOpen: connectPickerState.isOpen,
    permissionOpen: Boolean(permissionRequest),
    questionOpen,
  })

  return (
    <>
      {modelPickerState.isOpen ? (
        <ModelPickerOverlay
          state={modelPickerState}
          currentModelId={modelId ?? ''}
          hasFocus={focus.modelPicker}
          onFilterChange={onModelFilterChange}
          onFilterSubmit={onModelFilterSubmit}
          onOptionChange={onModelOptionChange}
          onOptionSelect={onModelOptionSelect}
          onProviderOptionChange={onModelProviderOptionChange}
          onProviderOptionSelect={onModelProviderOptionSelect}
          onClose={onModelClose}
        />
      ) : null}

      {sessionPickerState.isOpen ? (
        <SessionPickerOverlay
          isOpen={sessionPickerState.isOpen}
          hasFocus={focus.sessionPicker}
          filterValue={sessionPickerState.filterValue}
          selectedIndex={sessionPickerState.selectedIndex}
          fetchState={sessionPickerState.fetchState}
          fetchError={sessionPickerState.fetchError}
          options={sessionPickerOptions}
          onFilterChange={onSessionFilterChange}
          onFilterSubmit={onSessionFilterSubmit}
          onOptionChange={onSessionOptionChange}
          onOptionSelect={onSessionOptionSelect}
        />
      ) : null}

      {mcpOverlayOpen ? <MCPServerManagerOverlay servers={listMCPServerConfigs()} /> : null}

      {themesOverlayOpen ? (
        <ThemePickerOverlay
          isOpen={themesOverlayOpen}
          entries={themePickerEntries}
          selectedIndex={themePickerIndex}
          activeThemeId={themePickerActiveId}
          onMove={onThemeMove}
          onSelect={onThemeSelect}
          onClose={onThemeClose}
        />
      ) : null}

      {connectPickerState.isOpen ? (
        <ConnectProviderOverlay
          state={connectPickerState}
          onMove={onConnectMove}
          onEnter={onConnectEnter}
          onInputChange={onConnectInputChange}
          onSubmitInput={onConnectSubmitInput}
          onConfirmDisconnect={onConnectConfirmDisconnect}
          onBack={onConnectBack}
          onClose={onConnectClose}
        />
      ) : null}

      {permissionRequest ? (
        permissionRequest.metadata?.isPlanApproval ? (
          <PlanApprovalOverlay
            request={permissionRequest}
            planContent={activePlanContent}
            scrollboxRef={planScrollboxRef}
          />
        ) : (
          <PermissionOverlay request={permissionRequest} files={permissionFiles} showExplanation={permissionExplainOpen} />
        )
      ) : null}

      {questionOpen ? (
        <AskUserQuestionOverlay controller={questionController} hasFocus={focus.questionOverlay} />
      ) : null}

      {tasksOpen ? (
        <TaskDrawer
          showThinking={showThinking}
          tasks={tasks}
          rows={taskRows}
          selectedIndex={selectedTaskIndex}
          goal={goal}
          filter={taskFilter}
          searchQuery={taskSearchQuery}
          searchActive={taskSearchActive}
          detailFocused={taskDetailFocused}
          outputExpanded={taskOutputExpanded}
          costs={taskCosts}
          terminalWidth={terminalWidth}
          terminalHeight={terminalHeight}
          onSearchChange={onTaskSearchChange}
          onClose={onTasksClose}
        />
      ) : null}
    </>
  )
}
