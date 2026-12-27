import { mkdir } from 'node:fs/promises'
import path from 'node:path'

import { MAX_INLINE_TOOL_RESULT_CHARS, workspaceRoot as defaultWorkspaceRoot } from '../config'
import { runInWorkspace } from '../lib/workspace-scope'
import { describeError, reportWarning } from '../lib/diagnostics'
import { generateId } from '../lib/id'
import { getUserGambitDirectory } from '../session/user-data-paths'
import { formatHookContext, type HookCall, type HookOutcome } from '../hooks/command-hooks'
import { PermissionPolicy } from '../permissions/permission-policy'
import { isUserDecision } from '../permissions/user-rules'
import type { AnyToolDefinition, ToolCapability, ToolEventRecord, ToolExecutionContext } from './tool-types'
import type { ToolRegistry } from './tool-registry'

export interface ToolExecutionResult<Output = unknown> {
  toolId: string
  toolCallId: string
  input: unknown
  output: Output
  summary: string
  artifactPath?: string
  event: ToolEventRecord
}

export interface ToolExecutionPipeline {
  run(toolId: string, input: unknown, context?: Partial<ToolExecutionContext>): Promise<ToolExecutionResult>
}

export interface ToolExecutionPipelineOptions {
  workspaceRoot?: string
  outputDirectory?: string
  maxInlineResultChars?: number
  onEvent?: (event: ToolEventRecord) => void
}

interface ExecutionState {
  definition: AnyToolDefinition
  toolId: string
  toolCallId: string
  startedAt: string
  startEvent: ToolEventRecord
  rawInput: unknown
  parsedInput?: unknown
  afterHookRan?: boolean
  /** What PreToolUse hooks said about the call. */
  hooks?: HookOutcome
  /** Everything that could still refuse the call has let it through. */
  hasStarted?: boolean
}

const capabilityAccessors: Record<ToolCapability, (context: ToolExecutionContext) => boolean> = {
  taskRuntime: (context) => Boolean(context.taskRuntime),
  permissions: (context) => Boolean(context.permissionEngine),
  questions: (context) => Boolean(context.questionEngine),
  shell: (context) => Boolean(context.shellTaskRunner),
  memory: (context) => Boolean(context.memoryStore),
  agents: (context) => Boolean(context.agentTaskRunner && context.agentExecutionOptions),
  hooks: (context) => Boolean(context.hookManager),
}

export class DefaultToolExecutionPipeline implements ToolExecutionPipeline {
  private readonly workspaceRoot: string
  private readonly outputDirectory: string
  private readonly maxInlineResultChars: number
  private readonly onEvent?: (event: ToolEventRecord) => void
  private readonly permissionPolicy = new PermissionPolicy()

  constructor(
    private readonly registry: ToolRegistry,
    options: ToolExecutionPipelineOptions = {},
  ) {
    this.workspaceRoot = options.workspaceRoot ?? defaultWorkspaceRoot
    this.outputDirectory = options.outputDirectory ?? path.join(getUserGambitDirectory(), 'tool-results')
    this.maxInlineResultChars = options.maxInlineResultChars ?? MAX_INLINE_TOOL_RESULT_CHARS
    this.onEvent = options.onEvent
  }

  async run(
    toolId: string,
    input: unknown,
    context: Partial<ToolExecutionContext> = {},
  ): Promise<ToolExecutionResult> {
    // Permission checks and the tool resolve paths against the same root.
    return runInWorkspace(context.workspaceRoot ?? this.workspaceRoot, () => this.runInScope(toolId, input, context))
  }

  private async runInScope(
    toolId: string,
    input: unknown,
    context: Partial<ToolExecutionContext>,
  ): Promise<ToolExecutionResult> {
    const state = this.createState(toolId, input, context)
    this.emitStart(state)

    try {
      await context.hookManager?.emit({
        type: 'tool.execute.before',
        sessionID: context.sessionId,
        data: { tool: state.toolId, callID: state.toolCallId },
      })
      state.parsedInput = await this.parseInput(state, context)
    } catch (error) {
      throw await this.fail(state, context, error)
    }

    let result: ToolExecutionResult
    try {
      context.signal?.throwIfAborted()
      await this.evaluatePermission(state, context)
      context.signal?.throwIfAborted()
      const executionContext = this.createExecutionContext(context, state.toolCallId)
      this.assertCapabilities(state.definition, executionContext)

      state.hasStarted = true
      // Heterogeneous-registry boundary: the parsed input was validated by
      // the definition's own zod schema above, so the schema-typed execute
      // parameter is satisfied; `never` avoids an `any` cast at the call site.
      const output = await state.definition.execute(state.parsedInput as never, executionContext)
      const normalized = await this.normalizeOutput(
        state.definition,
        output,
        state.parsedInput,
        state.toolCallId,
        context,
      )
      const hookedOutput = await this.runAfterHook(state, context, normalized)
      result = this.complete(state, await this.addHookContext(state, context, hookedOutput), normalized)
    } catch (error) {
      throw await this.fail(state, context, error)
    }

    // The tool has run: a failing observer must not turn success into an error.
    await this.emitAfterEvent(state, context, { status: 'completed' })
    return result
  }

  private createState(
    toolId: string,
    input: unknown,
    context: Partial<ToolExecutionContext>,
  ): ExecutionState {
    const definition = this.registry.get(toolId)
    if (!definition) {
      throw new Error(`Tool not found: ${toolId}`)
    }

    const toolCallId = context.toolCallId ?? generateId()
    const startedAt = new Date().toISOString()
    return {
      definition,
      toolId,
      toolCallId,
      startedAt,
      rawInput: input,
      startEvent: {
        kind: 'tool',
        toolId,
        toolCallId,
        status: 'started',
        input,
        startedAt,
      },
    }
  }

  private emitStart(state: ExecutionState): void {
    this.onEvent?.(state.startEvent)
  }

  private async parseInput(
    state: ExecutionState,
    context: Partial<ToolExecutionContext>,
  ): Promise<unknown> {
    const hookedInput = context.hookManager
      ? await context.hookManager.runToolBefore({
          tool: state.toolId,
          sessionID: context.sessionId,
          callID: state.toolCallId,
          args: state.rawInput,
        })
      : state.rawInput

    const parsed: unknown = state.definition.inputSchema.parse(hookedInput)
    if (!context.hookManager) return parsed
    state.hooks = await context.hookManager.commands.run('PreToolUse', this.describeCall(state, context, parsed))
    if (state.hooks.blocked) throw new Error(`A hook of the user stopped this call: ${state.hooks.blocked}`)
    return state.hooks.updatedInput ? state.definition.inputSchema.parse(state.hooks.updatedInput) : parsed
  }

  private describeCall(state: ExecutionState, context: Partial<ToolExecutionContext>, input: unknown): HookCall {
    const { agentTaskId, agentRole } = context.agentExecutionOptions ?? {}
    return {
      tool: { id: state.toolId, input },
      data: { tool_use_id: state.toolCallId },
      agent: agentTaskId ? { id: agentTaskId, type: agentRole } : undefined,
      cwd: context.workspaceRoot ?? this.workspaceRoot,
      signal: context.signal,
    }
  }

  /** Runs the hooks for what a call returned, and adds what they and those before it have to say. */
  private async addHookContext<Result extends { output: unknown; summary?: string }>(
    state: ExecutionState,
    context: Partial<ToolExecutionContext>,
    result: Result,
  ): Promise<Result> {
    if (!context.hookManager) return result
    const call = this.describeCall(state, context, state.parsedInput)
    const after = await context.hookManager.commands.run('PostToolUse', { ...call, data: { ...call.data, tool_response: result.output } })
    const note = formatHookContext([...(state.hooks?.context ?? []), ...after.context])
    if (!note) return result
    const { output } = result
    if (typeof output === 'string') return { ...result, output: `${output}\n\n${note}` }
    return { ...result, output: output && typeof output === 'object' && !Array.isArray(output) ? { ...output, hookContext: note } : { output, hookContext: note } }
  }

  private async evaluatePermission(
    state: ExecutionState,
    context: Partial<ToolExecutionContext>,
  ): Promise<void> {
    const { definition } = state
    const restricted = context.toolRestriction?.explainDenial(state.toolId, state.parsedInput)
    if (restricted) {
      throw new Error(restricted)
    }
    const { permissionEngine } = context
    if (!permissionEngine) {
      return
    }

    const input = state.parsedInput
    const needed = definition.getPermissionRequest
      ? await definition.getPermissionRequest(input)
      : definition.readOnly ? null : { subject: `Run ${definition.displayName}` }
    let ruling = await permissionEngine.checkRules(state.toolId, {
      ...(input as Record<string, unknown>),
      shellDirectives: needed?.metadata?.shellDirectives,
    })
    if (ruling?.action === 'deny') {
      throw new Error(`Permission denied for ${state.toolId} by the rule "${ruling.rule}". The user set it on purpose: do not reach the same result another way.`)
    }
    const { permission, permissionReason } = state.hooks ?? {}
    if (permission === 'ask') ruling = { action: 'ask', rule: permissionReason ?? 'a hook' }
    // The user's own rules and questions to the user come before a hook's yes.
    else if (permission === 'allow' && !ruling && !isUserDecision(state.toolId)) ruling = { action: 'allow', rule: 'a hook' }
    if (!needed && ruling?.action !== 'ask') {
      return
    }

    const target = (input as { path?: unknown } | null)?.path
    const request = this.permissionPolicy.buildToolRequest(
      state.definition,
      input,
      needed ?? { subject: `${definition.displayName}${typeof target === 'string' ? `: ${target}` : ''}` },
    )
    const decision = await permissionEngine.request({
      ...request,
      metadata: {
        ...request.metadata,
        toolCallId: state.toolCallId,
        input,
      },
    }, ruling)
    if (decision === 'deny') {
      throw new Error(`Permission denied for ${state.toolId}.`)
    }
  }

  private createExecutionContext(
    context: Partial<ToolExecutionContext>,
    toolCallId: string,
  ): ToolExecutionContext {
    return {
      workspaceRoot: context.workspaceRoot ?? this.workspaceRoot,
      callTool: async (name, input, signal) => {
        const visible = context.agentExecutionOptions?.toolIds
        const target = this.registry.get(name)
        if (!target || target.hiddenFromModel || (visible && !visible.includes(name))) {
          throw new Error(`Tool unavailable in this context: ${name}`)
        }
        const result = await this.run(name, input, {
          ...context, signal: signal ?? context.signal, toolCallId: generateId(),
          // A script waits for its own calls; it cannot act on a message.
          onInterrupt: undefined,
        })
        return result.output
      },
      toolCallId,
      signal: context.signal,
      onInterrupt: context.onInterrupt,
      endsWithTurn: context.endsWithTurn,
      cwd: context.cwd ?? context.workspaceRoot ?? this.workspaceRoot,
      outputDirectory: context.outputDirectory ?? this.outputDirectory,
      sessionId: context.sessionId,
      taskRuntime: context.taskRuntime,
      permissionEngine: context.permissionEngine,
      questionEngine: context.questionEngine,
      shellTaskRunner: context.shellTaskRunner,
      memoryStore: context.memoryStore,
      agentTaskRunner: context.agentTaskRunner,
      teamRunner: context.teamRunner,
      loopRunner: context.loopRunner,
      hookManager: context.hookManager,
      fileHistory: context.fileHistory,
      usage: context.usage,
      toolRestriction: context.toolRestriction,
      agentExecutionOptions: context.agentExecutionOptions,
    }
  }

  private assertCapabilities(definition: AnyToolDefinition, context: ToolExecutionContext): void {
    const missing = (definition.requiredCapabilities ?? []).filter(
      (capability) => !capabilityAccessors[capability](context),
    )
    if (missing.length > 0) {
      throw new Error(`Tool ${definition.id} is missing required runtime capability: ${missing.join(', ')}.`)
    }
  }

  private async normalizeOutput<Output>(
    definition: AnyToolDefinition,
    output: Output,
    input: unknown,
    toolCallId: string,
    context: Partial<ToolExecutionContext>,
  ): Promise<{ output: Output | string; summary: string; artifactPath?: string }> {
    // AnyToolDefinition (heterogeneous registry boundary, see tool-types.ts).
    // Narrow the definition-specific callbacks through unknown to avoid `any`:
    const summarize = definition.summarize as
      | ((result: Output, context: { input: unknown; artifactPath?: string }) => string)
      | undefined
    const shouldPersistLargeResult = definition.shouldPersistLargeResult ?? true
    const maxInlineResultChars = definition.maxInlineResultChars ?? this.maxInlineResultChars

    if (typeof output === 'string') {
      return await this.normalizeStringOutput({
        definition,
        output,
        input,
        toolCallId,
        shouldPersistLargeResult,
        maxInlineResultChars,
        outputDirectory: context.outputDirectory ?? this.outputDirectory,
      })
    }

    const serialized = JSON.stringify(output, null, 2)
    if (!shouldPersistLargeResult || serialized.length <= maxInlineResultChars) {
      return {
        output,
        summary: summarize ? summarize(output, { input }) : serialized,
      }
    }

    const artifactPath = await this.writeArtifact(toolCallId, serialized, context.outputDirectory ?? this.outputDirectory)
    const summary = summarize
      ? summarize(output, { input, artifactPath })
      : `Stored large tool result in ${artifactPath}.`
    return { output, summary, artifactPath }
  }

  private async normalizeStringOutput(options: {
    definition: AnyToolDefinition
    output: string
    input: unknown
    toolCallId: string
    shouldPersistLargeResult: boolean
    maxInlineResultChars: number
    outputDirectory: string
  }): Promise<{ output: string; summary: string; artifactPath?: string }> {
    const { definition, output, input, toolCallId, shouldPersistLargeResult, maxInlineResultChars, outputDirectory } =
      options
    // Same boundary narrowing as normalizeOutput above.
    const summarize = definition.summarize as
      | ((result: unknown, context: { input: unknown; artifactPath?: string }) => string)
      | undefined
    if (!shouldPersistLargeResult || output.length <= maxInlineResultChars) {
      return {
        output,
        summary: summarize ? summarize(output, { input }) : output,
      }
    }

    const artifactPath = await this.writeArtifact(toolCallId, output, outputDirectory)
    const summary = summarize
      ? summarize(output, { input, artifactPath })
      : `Stored large tool result in ${artifactPath}.`
    return { output, summary, artifactPath }
  }

  private async runAfterHook(
    state: ExecutionState,
    context: Partial<ToolExecutionContext>,
    normalized: { output: unknown; summary: string; artifactPath?: string },
  ): Promise<{ output: unknown; summary?: string; metadata?: Record<string, unknown> }> {
    if (!context.hookManager) {
      return normalized
    }

    // Marked before awaiting so a throwing hook cannot be replayed by `fail`.
    state.afterHookRan = true
    return context.hookManager.runToolAfter({
      tool: state.toolId,
      sessionID: context.sessionId,
      callID: state.toolCallId,
      args: state.parsedInput,
      output: normalized.output,
      summary: normalized.summary,
      metadata: normalized.artifactPath ? { artifactPath: normalized.artifactPath } : undefined,
    })
  }

  private complete(
    state: ExecutionState,
    hookedOutput: { output: unknown; summary?: string },
    normalized: { summary: string; artifactPath?: string },
  ): ToolExecutionResult {
    const summary = hookedOutput.summary ?? normalized.summary
    const event: ToolEventRecord = {
      kind: 'tool',
      toolId: state.toolId,
      toolCallId: state.toolCallId,
      status: 'completed',
      input: state.parsedInput,
      output: hookedOutput.output,
      summary,
      artifactPath: normalized.artifactPath,
      startedAt: state.startedAt,
      finishedAt: new Date().toISOString(),
    }
    this.onEvent?.(event)
    return {
      toolId: state.toolId,
      toolCallId: state.toolCallId,
      input: state.parsedInput,
      output: hookedOutput.output,
      summary,
      artifactPath: normalized.artifactPath,
      event,
    }
  }

  private async fail(
    state: ExecutionState,
    context: Partial<ToolExecutionContext>,
    error: unknown,
  ): Promise<unknown> {
    const failedEvent: ToolEventRecord = {
      kind: 'tool',
      toolId: state.toolId,
      toolCallId: state.toolCallId,
      status: 'failed',
      input: state.parsedInput ?? state.rawInput,
      error: describeError(error),
      startedAt: state.startedAt,
      finishedAt: new Date().toISOString(),
    }
    this.onEvent?.(failedEvent)
    // Hooks run while the real error is in flight; one that throws (e.g. by
    // reading the undefined output) must not replace it.
    try {
      await this.notifyAfterHookFailure(state, context, failedEvent.error)
    } catch (hookError) {
      reportWarning(`A tool.execute.after hook failed for ${state.toolId}:`, hookError)
    }
    await this.emitAfterEvent(state, context, { status: 'failed', error: failedEvent.error })
    if (!state.hasStarted || !context.hookManager || context.signal?.aborted) return error
    const call = this.describeCall(state, context, state.parsedInput)
    const { context: notes } = await context.hookManager.commands
      .run('PostToolUseFailure', { ...call, data: { ...call.data, error: failedEvent.error } })
      .catch(() => ({ context: [] }))
    const note = formatHookContext([...(state.hooks?.context ?? []), ...notes])
    return note ? new Error(`${failedEvent.error}\n\n${note}`, { cause: error }) : error
  }

  /** Notify plugins that observe tool calls through the generic `event` hook. */
  private async emitAfterEvent(
    state: ExecutionState,
    context: Partial<ToolExecutionContext>,
    outcome: { status: 'completed' | 'failed'; error?: string },
  ): Promise<void> {
    try {
      await context.hookManager?.emit({
        type: 'tool.execute.after',
        sessionID: context.sessionId,
        data: { tool: state.toolId, callID: state.toolCallId, ...outcome },
      })
    } catch (error) {
      reportWarning(`An event hook failed for ${state.toolId}:`, error)
    }
  }

  /**
   * `tool.execute.after` fires exactly once per call, whether the tool
   * succeeded or failed. On failure the hook is observation-only: its mutations
   * are discarded because the error is rethrown to the caller.
   */
  private async notifyAfterHookFailure(
    state: ExecutionState,
    context: Partial<ToolExecutionContext>,
    error: string | undefined,
  ): Promise<void> {
    if (!context.hookManager || state.afterHookRan) {
      return
    }

    state.afterHookRan = true
    await context.hookManager.runToolAfter({
      tool: state.toolId,
      sessionID: context.sessionId,
      callID: state.toolCallId,
      args: state.parsedInput ?? state.rawInput,
      output: undefined,
      metadata: { status: 'failed', error },
    })
  }

  private async writeArtifact(toolCallId: string, content: string, outputDirectory: string): Promise<string> {
    await mkdir(outputDirectory, { recursive: true })
    const artifactPath = path.join(outputDirectory, `${toolCallId}.txt`)
    await Bun.write(artifactPath, content)
    return artifactPath
  }
}
