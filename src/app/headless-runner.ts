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
import { bootstrapAppRuntime } from './bootstrap'
import type { HeadlessLaunchOptions, HeadlessPermissionMode, LaunchMode, OutputFormat } from './launch-options'
import type { StreamEvent } from './stream-events'
import { INTERACTIVE_ONLY_TOOL_IDS, prepareTurnInput, runPreparedTurn, type PreparedTurnInput } from './turn-input'

const TOOL_NAME_ALIASES: Record<string, string> = {
  read: 'read',
  readfile: 'readFile',
  glob: 'glob',
  globfiles: 'globFiles',
  grep: 'grep',
  grepfiles: 'grepFiles',
  search: 'grep',
  searchfiles: 'searchFiles',
  write: 'write',
  writefile: 'writeFile',
  edit: 'edit',
  editfile: 'editFile',
  patch: 'patchFile',
  patchfile: 'patchFile',
  bash: 'bash',
  shell: 'bash',
  exec: 'bash',
  executeshell: 'executeShell',
  task: 'spawnAgent',
  spawnagent: 'spawnAgent',
  runagents: 'runAgents',
  waitfortasks: 'waitForTasks',
  workflow: 'workflow',
  slashcommand: 'slashCommand',
  readtaskoutput: 'readTaskOutput',
  listtasks: 'listTasks',
  taskstatus: 'getTaskStatus',
  gettaskstatus: 'getTaskStatus',
  canceltask: 'cancelTask',
  writememory: 'writeMemory',
  deletememory: 'deleteMemory',
}

function normalizeToolName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return trimmed
  if (trimmed.startsWith('mcp__')) return trimmed
  const mapped = TOOL_NAME_ALIASES[trimmed.toLowerCase()]
  return mapped ?? trimmed
}

export function mapPermissionMode(mode: HeadlessPermissionMode): PermissionMode {
  if (mode === 'acceptEdits') return 'Accept-edits'
  return mode
}

export interface RunHeadlessOptions {
  headless: HeadlessLaunchOptions
  sessionMode: LaunchMode
  resumeConversationId?: string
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

export async function runHeadless(options: RunHeadlessOptions): Promise<number> {
  const stdout = options.stdout ?? process.stdout
  const stderr = options.stderr ?? process.stderr
  const { headless } = options

  const trimmedPrompt = headless.prompt.trim()
  if (!trimmedPrompt && !headless.images?.length) {
    stderr.write('Error: --prompt/-p requires a non-empty prompt.\n')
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

  const allowedToolIds = headless.allowedTools?.map(normalizeToolName)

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
  const modelId = selection?.modelId ?? defaultModel
  const reasoningEffort = selection?.reasoningEffort ?? null
  const providerSlug = selection?.providerSlug ?? null

  let exitCode = 0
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
    stderr.write('Error: no model selected. Set GAMBIT_MODEL/OPENROUTER_MODEL or choose one in the TUI with :model <model-id>.\n')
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
      const turn = await runPreparedTurn(runtime, prepared, {
        attachments: imageAttachments,
        apiKey,
        modelId: modelId!,
        reasoningEffort,
        providerSlug,
        signal: controller.signal,
        allowedToolIds,
        disabledToolIds: INTERACTIVE_ONLY_TOOL_IDS,
        systemPromptOverride: headless.systemPromptOverride,
        appendSystemPrompt: appendSystemPrompt || undefined,
      })

      const outcome = resolveHeadlessTurnOutcome(turn)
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
        num_turns: 1,
        model: modelId ?? '',
      })
    } else if (format === 'json') {
      emitJsonLine({
        type: 'result',
        session_id: sessionId,
        result: finalAssistant,
        is_error: Boolean(errorMessage),
        ...(errorMessage ? { error: errorMessage } : {}),
        duration_ms: durationMs,
        num_turns: 1,
        model: modelId ?? '',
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
