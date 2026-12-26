import { defaultModel } from '../config'
import type { ConversationTurnRecord } from '../conversation/conversation-types'
import { loadImageAttachment, type ImageAttachment } from '../lib/image-attachments'
import { setMCPConfigPathOverride } from '../lib/mcp-config'
import { modelNeedsOpenRouterApiKey } from '../lib/model'
import { getProviderCredential, isProviderConnected } from '../lib/provider-credentials'
import { getDirectProviderDefinition, parseDirectProviderModelId } from '../lib/providers'
import type { PermissionMode } from '../permissions/permission-rules'
import { readModelSelection } from '../session/model-selection'
import { cleanupAllMCPClients } from '../tools/mcp'
import { resolveToolName } from '../tools/tool-aliases'
import { applyAgentModel } from '../agents/session-agent'
import { type AppRuntime, bootstrapAppRuntime } from './bootstrap'
import type { HeadlessLaunchOptions, HeadlessPermissionMode, LaunchMode, OutputFormat } from './launch-options'
import { sumUsage, type UsageTotals } from '../session/usage-tracker'
import type { StreamEvent, StreamEventResult } from './stream-events'
import {
  AGENT_REPORT_TURN,
  INTERACTIVE_ONLY_TOOL_IDS,
  prepareTurnInput,
  runPreparedTurn,
  type PreparedTurnInput,
} from './turn-input'

export const NO_MODEL_SELECTED_ERROR =
  'Error: no model selected. Set GAMBIT_MODEL/OPENROUTER_MODEL or choose one in the TUI with /model <model-id>.\n'

export function mapPermissionMode(mode: HeadlessPermissionMode): PermissionMode {
  if (mode === 'acceptEdits') return 'Accept-edits'
  return mode
}

export interface RunHeadlessOptions {
  headless: HeadlessLaunchOptions
  sessionMode: LaunchMode
  resumeConversationId?: string
  /** Agent the conversation runs as. */
  agent?: string
  stdout?: NodeJS.WriteStream
  stderr?: NodeJS.WriteStream
}

type StreamJsonEvent = StreamEvent

export interface HeadlessTurnOutcome {
  finalAssistant: string
  errorMessage?: string
  exitCode: number
}

/**
 * Map a finished turn to the headless process outcome. An interrupted turn
 * (SIGINT/SIGTERM aborted the model mid-stream) must surface as an error with
 * a nonzero exit code — the emitted answer is truncated, not a clean result.
 * 130 follows the shell convention for SIGINT-terminated processes.
 */
export function resolveHeadlessTurnOutcome(
  turn: Pick<ConversationTurnRecord, 'assistantOutput' | 'interrupted'>,
): HeadlessTurnOutcome {
  const finalAssistant = turn.assistantOutput ?? ''
  if (turn.interrupted) {
    return { finalAssistant, errorMessage: 'interrupted', exitCode: 130 }
  }
  return { finalAssistant, exitCode: 0 }
}

function describeRunCost(total: UsageTotals): Pick<StreamEventResult, 'total_cost_usd' | 'cost_is_estimated' | 'usage'> {
  return {
    total_cost_usd: total.costUsd,
    cost_is_estimated: total.isEstimated,
    usage: {
      input_tokens: total.input,
      cache_read_input_tokens: total.cacheRead,
      cache_creation_input_tokens: total.cacheWrite,
      output_tokens: total.output,
    },
  }
}

/** Wait for the background agents of this conversation. True when the model has reports to read. */
async function waitForAgentReports(
  runtime: AppRuntime,
  signal: AbortSignal,
  notify: (message: string) => void,
): Promise<boolean> {
  const { agentTaskRunner, agentReports, conversationStore } = runtime
  const sessionId = conversationStore.conversationId
  const running = agentTaskRunner.countDetached(sessionId)
  if (running > 0) {
    notify(`\n[waiting for ${running} background agent${running === 1 ? '' : 's'}]\n`)
    await Promise.race([
      agentTaskRunner.waitForDetached(sessionId),
      new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve(), { once: true })),
    ])
  }
  return !signal.aborted && agentReports.getSnapshot().pending.length > 0
}

export async function runHeadless(options: RunHeadlessOptions): Promise<number> {
  const stdout = options.stdout ?? process.stdout
  const stderr = options.stderr ?? process.stderr
  const { headless } = options

  const trimmedPrompt = headless.prompt.trim()
  if (!trimmedPrompt && !headless.images?.length) {
    stderr.write('Error: --prompt/-p requires a non-empty prompt.\n')
    return 1
  }

  if (headless.maxCostUsd === 0) {
    stderr.write('Error: --max-cost requires an amount in US dollars, such as 0.50.\n')
    return 1
  }

  let imageAttachments: ImageAttachment[] = []
  try {
    imageAttachments = await Promise.all((headless.images ?? []).map(loadImageAttachment))
  } catch (error) {
    stderr.write(`Error: ${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }

  if (headless.mcpConfigPath) {
    setMCPConfigPathOverride(headless.mcpConfigPath)
  }

  let appendSystemPrompt = headless.appendSystemPrompt ?? ''
  if (headless.appendSystemPromptFiles?.length) {
    for (const filePath of headless.appendSystemPromptFiles) {
      try {
        const contents = await Bun.file(filePath).text()
        appendSystemPrompt = appendSystemPrompt ? `${appendSystemPrompt}\n\n${contents}` : contents
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        stderr.write(`Error: failed to read ${filePath}: ${message}\n`)
        return 1
      }
    }
  }

  const deferInit = options.sessionMode === 'continue' || options.sessionMode === 'resume-id'
  const runtime = await bootstrapAppRuntime({
    deferConversationInitialization: deferInit,
    trustWorkspace: headless.trustWorkspace,
    agent: options.agent,
    endsWithTurn: true,
    // Nobody can answer a question here; the turn would wait forever.
    disabledToolIds: INTERACTIVE_ONLY_TOOL_IDS,
  })
  const apiKey = getProviderCredential('openrouter')?.apiKey ?? ''

  const permissionMode: PermissionMode = headless.permissionMode
    ? mapPermissionMode(headless.permissionMode)
    : 'Auto-accept'
  runtime.permissionEngine.setMode(permissionMode)
  const resolvedPermissionRequestIds = new Set<string>()
  const unsubscribePermissions = runtime.permissionEngine.subscribe(() => {
    const activeRequest = runtime.permissionEngine.getSnapshot().activeRequest
    if (!activeRequest || resolvedPermissionRequestIds.has(activeRequest.id)) {
      return
    }
    resolvedPermissionRequestIds.add(activeRequest.id)
    void runtime.permissionEngine.resolve(activeRequest.id, 'deny')
  })

  const allowedToolIds = headless.allowedTools?.map(resolveToolName)

  let sessionId: string
  if (options.sessionMode === 'continue') {
    const summary = await runtime.resumeLatestConversation()
    sessionId = summary ? summary.conversationId : await runtime.resetConversation()
  } else if (options.sessionMode === 'resume-id' && options.resumeConversationId) {
    const summary = await runtime.resumeConversation(options.resumeConversationId)
    sessionId = summary.conversationId
  } else {
    sessionId = await runtime.resetConversation()
  }

  await runtime.usage.load(sessionId)
  const entriesBefore = runtime.usage.getEntries(sessionId).length
  if (headless.maxCostUsd !== undefined) {
    runtime.usage.limitRun(sessionId, sumUsage(runtime.usage.getEntries(sessionId)).costUsd + headless.maxCostUsd)
  }

  const format: OutputFormat = headless.outputFormat
  const startTime = Date.now()

  const emitJsonLine = (event: StreamJsonEvent) => {
    stdout.write(`${JSON.stringify(event)}\n`)
  }

  const controller = new AbortController()
  const onSignal = () => controller.abort()
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)

  const selection = await readModelSelection().catch(() => null)
  const { modelId, reasoningEffort, providerSlug } = applyAgentModel(
    runtime.sessionAgent,
    selection ?? { modelId: defaultModel, reasoningEffort: null, providerSlug: null },
  )

  let exitCode = 0
  let turns = 1
  let finalAssistant = ''
  let errorMessage: string | undefined
  let prepared: PreparedTurnInput

  try {
    prepared = trimmedPrompt
      ? await prepareTurnInput(runtime, trimmedPrompt, { modelId: modelId ?? undefined, apiKey })
      : { kind: 'run', prompt: '' }
  } catch (error) {
    prepared = {
      kind: 'local',
      output: error instanceof Error ? error.message : String(error),
      isError: true,
    }
  }

  if (prepared.kind === 'local') {
    finalAssistant = prepared.output
    errorMessage = prepared.isError ? prepared.output : undefined
    exitCode = prepared.isError ? 1 : 0
  }

  if (prepared.kind === 'run' && !modelId) {
    stderr.write('Error: no model selected. Set GAMBIT_MODEL/OPENROUTER_MODEL or choose one in the TUI with /model <model-id>.\n')
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    unsubscribePermissions()
    await cleanupAllMCPClients().catch(() => undefined)
    return 1
  }

  if (prepared.kind === 'run') {
    const directProviderRef = parseDirectProviderModelId(modelId!)
    if (directProviderRef && !isProviderConnected(directProviderRef.providerId)) {
      const name = getDirectProviderDefinition(directProviderRef.providerId).name
      stderr.write(`Error: ${name} is not connected. Run /connect ${directProviderRef.providerId} in the TUI first.\n`)
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
      unsubscribePermissions()
      await cleanupAllMCPClients().catch(() => undefined)
      return 1
    }

    if (!directProviderRef && modelNeedsOpenRouterApiKey(modelId!) && !apiKey) {
      stderr.write('Error: an OpenRouter API key is required for -p mode with OpenRouter models. Run /connect openrouter in the TUI first.\n')
      process.off('SIGINT', onSignal)
      process.off('SIGTERM', onSignal)
      unsubscribePermissions()
      await cleanupAllMCPClients().catch(() => undefined)
      return 1
    }
  }

  if (format === 'stream-json') {
    emitJsonLine({
      type: 'system',
      subtype: 'init',
      session_id: sessionId,
      model: modelId ?? '',
      provider: providerSlug,
      cwd: process.cwd(),
      permission_mode: permissionMode,
      agent: runtime.sessionAgent?.definition.id ?? null,
      tools: allowedToolIds ?? null,
    })
    emitJsonLine({
      type: 'user',
      session_id: sessionId,
      message: { role: 'user', content: prepared.kind === 'run' ? prepared.prompt : trimmedPrompt },
    })
  }

  const printedAssistantChars = new Map<string, number>()
  const toolStage = new Map<string, number>()

  const unsubscribe = runtime.conversationStore.subscribe(() => {
    const snapshot = runtime.conversationStore.getSnapshot()
    for (const message of snapshot.messages) {
      if (message.hidden) continue

      if (message.role === 'assistant') {
        const already = printedAssistantChars.get(message.id) ?? 0
        const content = message.content ?? ''
        if (format === 'text') {
          if (content.length > already) {
            stdout.write(content.slice(already))
            printedAssistantChars.set(message.id, content.length)
          }
        } else if (format === 'stream-json' && headless.verbose && headless.includePartialMessages) {
          const delta = content.slice(already)
          if (delta) {
            emitJsonLine({
              type: 'stream_event',
              session_id: sessionId,
              message_id: message.id,
              event: { delta: { type: 'text_delta', text: delta } },
            })
            printedAssistantChars.set(message.id, content.length)
          }
        } else {
          printedAssistantChars.set(message.id, content.length)
        }
        continue
      }

      if (message.role === 'tool') {
        const stage = toolStage.get(message.id) ?? 0
        const toolName = (message.metadata?.toolName as string | undefined) ?? 'tool'
        const status = (message.metadata?.toolStatus as string | undefined) ?? 'started'
        const toolCallId = (message.metadata?.toolCallId as string | undefined) ?? message.id

        if (format === 'text' && stage === 0) {
          stderr.write(`\n[${toolName}:${status}]\n`)
          toolStage.set(message.id, 1)
          continue
        }

        if (format === 'stream-json' && headless.verbose) {
          if (stage < 1) {
            emitJsonLine({
              type: 'tool_use',
              session_id: sessionId,
              id: toolCallId,
              name: toolName,
              input: message.metadata?.toolArgs ?? {},
            })
            toolStage.set(message.id, 1)
          }
          if ((status === 'completed' || status === 'failed') && (toolStage.get(message.id) ?? 0) < 2) {
            emitJsonLine({
              type: 'tool_result',
              session_id: sessionId,
              tool_use_id: toolCallId,
              is_error: status === 'failed',
              content: message.metadata?.toolResult ?? message.content ?? '',
            })
            toolStage.set(message.id, 2)
          }
        }
      }
    }
  })

  try {
    if (prepared.kind === 'run') {
      const turnOptions = {
        apiKey,
        modelId: modelId!,
        reasoningEffort,
        providerSlug,
        signal: controller.signal,
        allowedToolIds,
        disabledToolIds: INTERACTIVE_ONLY_TOOL_IDS,
        systemPromptOverride: headless.systemPromptOverride,
        appendSystemPrompt: appendSystemPrompt || undefined,
      }
      let turn = await runPreparedTurn(runtime, prepared, { ...turnOptions, attachments: imageAttachments })
      // Exiting would end background agents, so let them finish and the model
      // act on what they report.
      while (!turn.interrupted && await waitForAgentReports(runtime, controller.signal, (message) => stderr.write(message))) {
        if (format === 'text') stdout.write('\n')
        turns += 1
        turn = await runPreparedTurn(runtime, AGENT_REPORT_TURN, turnOptions)
      }

      const outcome = resolveHeadlessTurnOutcome(controller.signal.aborted ? { ...turn, interrupted: true } : turn)
      finalAssistant = outcome.finalAssistant
      errorMessage = outcome.errorMessage
      exitCode = outcome.exitCode
    }

    if (format === 'text') {
      if (prepared.kind === 'local') {
        if (!prepared.isError) {
          stdout.write(finalAssistant ? `${finalAssistant}\n` : '')
        }
      } else {
        stdout.write('\n')
      }
    }
  } catch (error) {
    errorMessage = error instanceof Error ? error.message : String(error)
    exitCode = 1
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    unsubscribe()
    unsubscribePermissions()

    const durationMs = Date.now() - startTime
    const runCost = sumUsage(runtime.usage.getEntries(sessionId).slice(entriesBefore))
    await runtime.usage.flush()

    if (format === 'stream-json') {
      if (finalAssistant) {
        emitJsonLine({
          type: 'assistant',
          session_id: sessionId,
          message: { role: 'assistant', content: [{ type: 'text', text: finalAssistant }] },
        })
      }
      emitJsonLine({
        type: 'result',
        session_id: sessionId,
        result: finalAssistant,
        is_error: Boolean(errorMessage),
        ...(errorMessage ? { error: errorMessage } : {}),
        duration_ms: durationMs,
        num_turns: turns,
        model: modelId ?? '',
        ...describeRunCost(runCost),
      })
    } else if (format === 'json') {
      emitJsonLine({
        type: 'result',
        session_id: sessionId,
        result: finalAssistant,
        is_error: Boolean(errorMessage),
        ...(errorMessage ? { error: errorMessage } : {}),
        duration_ms: durationMs,
        num_turns: turns,
        model: modelId ?? '',
        ...describeRunCost(runCost),
      })
    } else if (errorMessage) {
      stderr.write(`\nError: ${errorMessage}\n`)
    }

    await Promise.race([
      cleanupAllMCPClients(),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]).catch(() => undefined)
  }

  return exitCode
}
