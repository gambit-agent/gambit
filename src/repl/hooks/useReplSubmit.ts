import { useCallback } from 'react'
import type { Dispatch, SetStateAction } from 'react'

import type { AppRuntime } from '../../app/bootstrap'
import { AGENT_REPORT_TURN,
  prepareLoopRun,
  prepareTurnInput,
  runPreparedTurn,
  type PreparedLocalInput,
  type PreparedRunInput,
  type PreparedTurnInput,
} from '../../app/turn-input'
import { describeError } from '../../lib/diagnostics'
import { generateId } from '../../lib/id'
import type { ConversationMessage } from '../../conversation/conversation-types'
import type { ImageAttachment } from '../../lib/image-attachments'
import { modelNeedsOpenRouterApiKey, type ReasoningEffort } from '../../lib/model'
import { buildPromptTemplateListDescription, loadPromptTemplates } from '../../lib/promptTemplates'
import { isProviderConnected } from '../../lib/provider-credentials'
import { getDirectProviderDefinition, parseDirectProviderModelId } from '../../lib/providers'
import { loadSkills } from '../../lib/skills'
import { loadSlashCommands } from '../../lib/slashCommands'
import { formatInteractiveHelp } from '../help'
import { routeInput } from '../input-router'

interface SubmitConversationSnapshot {
  initialized: boolean
  status: 'idle' | 'running'
}

interface RunConfig {
  modelId: string
  apiKey: string
}

export function useReplSubmit({
  runtime,
  conversation,
  modelId,
  apiKey,
  reasoningEffort,
  providerSlug,
  clearComposer,
  openModelPicker,
  openSessionPicker,
  startFreshConversation,
  persistModelSelection,
  handleModelFilterSubmit,
  modelPickerFetchState,
  setMcpOverlayOpen,
  openThemesPicker,
  openConnectPicker,
  openChanges,
  toggleSidebar,
}: {
  runtime: AppRuntime
  conversation: SubmitConversationSnapshot
  modelId: string | null
  apiKey: string
  reasoningEffort: ReasoningEffort | null
  providerSlug: string | null
  clearComposer: () => void
  openModelPicker: (query?: string) => void
  openSessionPicker: (query?: string) => void
  startFreshConversation: () => Promise<void>
  persistModelSelection: (nextModelId: string, nextReasoningEffort: ReasoningEffort | null) => void
  handleModelFilterSubmit: (value: string) => void
  modelPickerFetchState: string
  setMcpOverlayOpen: Dispatch<SetStateAction<boolean>>
  openThemesPicker: () => void
  openConnectPicker: (providerId?: string) => void
  openChanges: () => void
  toggleSidebar: () => void
}) {
  const getRunConfig = useCallback(
    (action: string): RunConfig | null => {
      const selectedModelId = modelId?.trim()
      if (!selectedModelId) {
        runtime.conversationStore.setError(`Select a model before ${action} (/model).`)
        return null
      }

      const trimmedKey = apiKey.trim()
      const directProviderRef = parseDirectProviderModelId(selectedModelId)
      if (directProviderRef) {
        if (!isProviderConnected(directProviderRef.providerId)) {
          const name = getDirectProviderDefinition(directProviderRef.providerId).name
          runtime.conversationStore.setError(`${name} is not connected before ${action} (/connect ${directProviderRef.providerId}).`)
          return null
        }
        return { modelId: selectedModelId, apiKey: trimmedKey }
      }

      if (modelNeedsOpenRouterApiKey(selectedModelId) && !trimmedKey) {
        runtime.conversationStore.setError(`Connect OpenRouter before ${action} (/connect openrouter).`)
        return null
      }

      return { modelId: selectedModelId, apiKey: trimmedKey }
    },
    [apiKey, modelId, runtime.conversationStore],
  )

  const runTurn = useCallback(
    async (input: PreparedRunInput, signal: AbortSignal, attachments: ImageAttachment[]): Promise<boolean> => {
      const runConfig = getRunConfig(input.sessionRun?.kind === 'goal' ? 'running a goal' : 'chatting')
      if (!runConfig) return false

      try {
        await runPreparedTurn(runtime, input, {
          ...runConfig,
          attachments,
          reasoningEffort,
          providerSlug,
          // Keep provider summaries available for live Tab toggles and activity counts.
          showReasoning: true,
          signal,
        })
        return true
      } catch {
        // Error already surfaced via conversationStore.setError by the runner.
        return false
      }
    },
    [getRunConfig, providerSlug, reasoningEffort, runtime],
  )

  return useCallback(
    async (
      value: string,
      { signal, attachments, continuation, dueLoop }: {
        signal: AbortSignal
        attachments: ImageAttachment[]
        continuation?: boolean
        dueLoop?: string
      },
    ) => {
      const model = { modelId: modelId?.trim() || undefined, apiKey: apiKey.trim(), providerSlug, signal }
      const showLocal = async (prepared: PreparedLocalInput) => {
        if (prepared.isError && prepared.delivery !== 'transcript') {
          runtime.conversationStore.setError(prepared.output)
        } else if (prepared.output && prepared.delivery !== 'recorded') {
          await pushSystemMessage(runtime, prepared.output, { contextBreakdown: prepared.contextBreakdown })
        }
      }

      if (continuation) {
        await runTurn(AGENT_REPORT_TURN, signal, [])
        return
      }
      if (dueLoop) {
        const run = runtime.loopRunner.begin(dueLoop)
        // Stopped at the last moment.
        if (!run) return
        let hasWorked = false
        try {
          const prepared = await prepareLoopRun(runtime, run, model)
          if (prepared.kind === 'run') {
            hasWorked = await runTurn(prepared, signal, [])
          } else {
            await showLocal(prepared)
            hasWorked = !prepared.isError
          }
        } catch (error) {
          runtime.conversationStore.setError(describeError(error))
        } finally {
          runtime.loopRunner.end(dueLoop, signal.aborted ? 'interrupted' : hasWorked ? 'done' : 'failed')
        }
        return
      }
      const routed = routeInput(value)

      // Commands this screen owns; everything else is shared with the other
      // front ends through prepareTurnInput.
      if (routed.kind !== 'prompt' && routed.channel === 'slash') {
        switch (routed.name) {
          case 'model':
            clearComposer()
            openModelPicker(routed.argument)
            if (routed.argument && modelPickerFetchState === 'success') {
              handleModelFilterSubmit(routed.argument)
            }
            return
          case 'resume':
            clearComposer()
            openSessionPicker(routed.argument)
            return
          case 'themes':
            clearComposer()
            openThemesPicker()
            return
          case 'connect':
            clearComposer()
            openConnectPicker(routed.argument || undefined)
            return
          case 'diff':
            clearComposer()
            openChanges()
            return
          case 'sidebar':
            clearComposer()
            toggleSidebar()
            return
          case 'mcp':
            setMcpOverlayOpen(true)
            return
          case 'clear':
          case 'reset':
            await startFreshConversation()
            return
          case 'help': {
            const [commands, templates, skills] = await Promise.all([
              loadSlashCommands(),
              loadPromptTemplates(),
              loadSkills(),
            ])
            await pushSystemMessage(
              runtime,
              formatInteractiveHelp(commands, buildPromptTemplateListDescription(templates), skills),
            )
            return
          }
          case 'compact':
          case 'fork':
            if (conversation.status === 'running') {
              const action = routed.name === 'fork' ? 'forking' : 'compacting'
              runtime.conversationStore.setError(`Finish or cancel the current run before ${action}.`)
              return
            }
            if (routed.name === 'compact' && !modelId?.trim()) {
              runtime.conversationStore.setError('Select a model before compacting (/model).')
              return
            }
            break
        }
      }

      if (!conversation.initialized) {
        await runtime.resetConversation()
      }

      // An image can be sent on its own; there is no text to interpret then.
      if (!value.trim()) {
        if (attachments.length > 0) {
          await runTurn({ kind: 'run', prompt: '' }, signal, attachments)
        }
        return
      }

      let prepared: PreparedTurnInput
      try {
        prepared = await prepareTurnInput(runtime, value, model)
      } catch (error) {
        runtime.conversationStore.setError(describeError(error))
        return
      }

      if (prepared.kind === 'run') {
        await runTurn(prepared, signal, attachments)
      } else {
        await showLocal(prepared)
      }
    },
    [
      clearComposer,
      conversation.initialized,
      conversation.status,
      handleModelFilterSubmit,
      apiKey,
      modelPickerFetchState,
      modelId,
      openModelPicker,
      openSessionPicker,
      runTurn,
      runtime,
      setMcpOverlayOpen,
      openThemesPicker,
      openConnectPicker,
      openChanges,
      toggleSidebar,
      providerSlug,
      startFreshConversation,
    ],
  )
}

async function pushSystemMessage(
  runtime: AppRuntime,
  content: string,
  metadata: ConversationMessage['metadata'] = {},
): Promise<void> {
  await runtime.conversationStore.pushMessage({
    id: generateId(),
    role: 'system',
    content,
    timestamp: new Date().toISOString(),
    metadata: { ...metadata, localOutput: true },
  })
}
