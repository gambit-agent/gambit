import { tool, type ToolSet } from 'ai'

import { workspaceRoot } from '../config'
import { agentToolIds, type AgentToolId } from '../agents/agent-tool-policy'
import { generateId } from '../lib/id'
import { createBuiltInToolDefinitions } from './builtins'
import { createOnDemandTools, splitTools } from './on-demand-tools'
import { ToolExecutor, createToolExecutor } from './tool-executor'
import { createToolRegistry, ToolRegistry } from './tool-registry'
import type { AnyToolDefinition, ToolEventRecord, ToolExecutionContext } from './tool-types'

/** Options used when constructing the runtime tool registry and executor. */
export interface RuntimeToolOptions extends Partial<ToolExecutionContext> {
  includeSpawnAgent?: boolean
  includeMCPTools?: boolean
  discoverMCPServerTools?: boolean
  allowedToolIds?: readonly string[]
  disabledToolIds?: readonly string[]
  /** Further narrows the tools, by id. */
  isToolAllowed?: (toolId: string) => boolean
  /** Only name the tools that are rarely needed or many, for the model to load. */
  loadOnDemand?: boolean
  onEvent?: (event: ToolEventRecord) => void
}

export interface RuntimeToolSuite {
  registry: ToolRegistry
  executor: ToolExecutor
}

export interface RuntimeToolSuiteOptions {
  includeSpawnAgent?: boolean
  includeMCPTools?: boolean
  discoverMCPServerTools?: boolean
  workspaceRoot?: string
  outputDirectory?: string
  onEvent?: (event: ToolEventRecord) => void
}

/**
 * Wrap a single ToolDefinition into the shape expected by the Vercel AI SDK.
 * The wrapper invokes our ToolExecutor so that hooks, permissions, and artifacts
 * are handled uniformly.
 *
 * AI-SDK bridge boundary: the SDK's `tool()` generics require a concrete
 * input/output pair, but the registry holds heterogeneous definitions whose
 * inputs are only known at runtime (validated by zod `parse` in the
 * pipeline). Hence the boundary cast below — it stays at this one call site.
 */
function toAiTool(
  definition: AnyToolDefinition,
  executor: ToolExecutor,
  context: Partial<ToolExecutionContext>,
) {
  return tool({
    description: definition.description,
    inputSchema: definition.inputSchema,
    execute: async (input: unknown, executionOptions: { toolCallId?: string } = {}) => {
      const result = await executor.execute(definition.id, input, {
        ...context,
        workspaceRoot: context.workspaceRoot ?? workspaceRoot,
        toolCallId: executionOptions.toolCallId ?? generateId(),
      })
      return result.output
    },
    // AI-SDK bridge boundary cast (see comment above): ToolSet[string] is the
    // SDK's own heterogeneous member type.
  } as unknown as ToolSet[string])
}

/** Build a ToolRegistry containing all built-in tools (plus optionally MCP tools). */
async function createDefaultToolRegistry(
  options: { includeSpawnAgent?: boolean; includeMCPTools?: boolean; discoverMCPServerTools?: boolean } = {},
): Promise<ToolRegistry> {
  const definitions = await createBuiltInToolDefinitions(options)
  return createToolRegistry(definitions)
}

/** Convenience factory for the default executor backed by the default registry. */
/** Re-export for consumers that want to create a fresh registry each turn. */
export async function createRuntimeToolRegistry(
  options: { includeSpawnAgent?: boolean; includeMCPTools?: boolean; discoverMCPServerTools?: boolean } = {},
): Promise<ToolRegistry> {
  return createDefaultToolRegistry(options)
}

/** Build a scoped registry/executor pair using the same construction path everywhere. */
export async function createRuntimeToolSuite(
  options: RuntimeToolSuiteOptions = {},
): Promise<RuntimeToolSuite> {
  const registry = await createRuntimeToolRegistry({
    includeSpawnAgent: options.includeSpawnAgent,
    includeMCPTools: options.includeMCPTools,
    discoverMCPServerTools: options.discoverMCPServerTools,
  })
  const executor = createToolExecutor(registry, {
    workspaceRoot: options.workspaceRoot ?? workspaceRoot,
    outputDirectory: options.outputDirectory,
    onEvent: options.onEvent,
  })
  return { registry, executor }
}

function selectTools(registry: ToolRegistry, options: RuntimeToolOptions): AnyToolDefinition[] {
  return registry
    .list()
    .filter((definition) => {
      if (options.allowedToolIds && !options.allowedToolIds.includes(definition.id)) {
        return false
      }
      if (options.disabledToolIds?.includes(definition.id)) {
        return false
      }
      if (options.isToolAllowed && !options.isToolAllowed(definition.id)) {
        return false
      }
      if (!options.allowedToolIds && definition.hiddenFromModel) {
        return false
      }
      return true
    })
}

/** The tools that `createAiToolMap` only names when it is told to `loadOnDemand`. */
export function listOnDemandTools(registry: ToolRegistry, options: RuntimeToolOptions = {}): AnyToolDefinition[] {
  return splitTools(selectTools(registry, options)).onDemand
}

/**
 * Create an AI SDK-compatible tool map from a registry + executor pair.
 * Filters by `allowedToolIds` if provided.
 */
export function createAiToolMap(
  registry: ToolRegistry,
  executor: ToolExecutor,
  options: RuntimeToolOptions = {},
): ToolSet {
  const definitions = selectTools(registry, options)
  const { direct, onDemand } = options.loadOnDemand ? splitTools(definitions) : { direct: definitions, onDemand: [] }
  const toolIds = definitions.map(definition => definition.id)
  const context: Partial<ToolExecutionContext> = {
    workspaceRoot: options.workspaceRoot ?? workspaceRoot,
    cwd: options.cwd,
    outputDirectory: options.outputDirectory,
    sessionId: options.sessionId,
    signal: options.signal,
    onInterrupt: options.onInterrupt,
    endsWithTurn: options.endsWithTurn,
    taskRuntime: options.taskRuntime,
    permissionEngine: options.permissionEngine,
    questionEngine: options.questionEngine,
    shellTaskRunner: options.shellTaskRunner,
    memoryStore: options.memoryStore,
    agentTaskRunner: options.agentTaskRunner,
    teamRunner: options.teamRunner,
    loopRunner: options.loopRunner,
    hookManager: options.hookManager,
    fileHistory: options.fileHistory,
    usage: options.usage,
    toolRestriction: options.toolRestriction,
    agentExecutionOptions: options.agentExecutionOptions && { ...options.agentExecutionOptions, toolIds },
  }
  return {
    ...Object.fromEntries(direct.map((definition) => [definition.id, toAiTool(definition, executor, context)])),
    ...(onDemand.length > 0 && createOnDemandTools(onDemand, async (toolId, input, toolCallId) =>
      (await executor.execute(toolId, input, { ...context, toolCallId })).output)),
  }
}

export interface AgentTool<Output = unknown> {
  execute(input: unknown): Promise<Output>
}
export type AgentTools = { [K in AgentToolId]: AgentTool }

/**
 * Create a scoped tool map for agents/tests. Callers provide runtime
 * capabilities explicitly; this module owns no mutable singleton state.
 */
export async function createAgentToolMap(options: RuntimeToolOptions = {}): Promise<AgentTools> {
  const { registry, executor } = await createRuntimeToolSuite({
    includeSpawnAgent: true,
    includeMCPTools: options.includeMCPTools,
    discoverMCPServerTools: options.discoverMCPServerTools,
    workspaceRoot: options.workspaceRoot,
    outputDirectory: options.outputDirectory,
    onEvent: options.onEvent,
  })
  const toolIds = agentToolIds.filter(id =>
    (!options.allowedToolIds || options.allowedToolIds.includes(id)) && !options.disabledToolIds?.includes(id),
  )
  const entries = agentToolIds.map((id) => {
    return [
      id,
      {
        execute: async (input: unknown) => {
          // activateSkill is only registered when skills are installed.
          if (!toolIds.includes(id) || !registry.get(id)) throw new Error(`Tool unavailable in this context: ${id}`)
          const result = await executor.execute(id, input, {
            ...options,
            agentExecutionOptions: options.agentExecutionOptions && { ...options.agentExecutionOptions, toolIds },
            workspaceRoot: options.workspaceRoot ?? workspaceRoot,
            toolCallId: generateId(),
          })
          return result.output
        },
      },
    ] as const
  })
  return Object.fromEntries(entries) as AgentTools
}

export type { AgentToolId }
