import type { z, ZodTypeAny } from 'zod'
import type { ReasoningEffort } from '../lib/model'
import type { AgentTaskRunner } from '../tasks/agent-task-runner'
import type { MemoryStore } from '../memory/memory-store'
import type { PermissionEngine } from '../permissions/permission-engine'
import type { QuestionEngine } from '../questions/question-engine'
import type { ShellTaskRunner } from '../tasks/shell-task-runner'
import type { HookManager } from '../hooks/plugin-hooks'
import type { LoopRunner } from '../loops/loop-runner'
import type { TaskRuntime } from '../tasks/task-runtime'
import type { TeamRunner } from '../teams/team-runner'
import type { OnInterrupt } from '../lib/interrupts'
import type { FileHistory } from '../session/file-history'
import type { UsageTracker } from '../session/usage-tracker'
import type { ToolRestriction } from './tool-restriction'

/**
 * Context object passed to every tool execution. It carries references to the
 * broader application runtime so tools can interact with permissions,
 * background tasks, memory, and child agents without tight coupling.
 */
export interface ToolExecutionContext {
  workspaceRoot: string
  toolCallId: string
  callTool?: (name: string, input: unknown, signal?: AbortSignal) => Promise<unknown>
  signal?: AbortSignal
  /** Lets a tool that waits for something hear that a message has arrived. */
  onInterrupt?: OnInterrupt
  /** Nothing is reported after the turn, because the process ends with it. */
  endsWithTurn?: boolean
  cwd?: string
  outputDirectory?: string
  sessionId?: string
  taskRuntime?: TaskRuntime
  permissionEngine?: PermissionEngine
  questionEngine?: QuestionEngine
  shellTaskRunner?: ShellTaskRunner
  memoryStore?: MemoryStore
  agentTaskRunner?: AgentTaskRunner
  /** Absent for agents, which cannot start teams. */
  teamRunner?: TeamRunner
  /** Absent for agents, which end with their task. */
  loopRunner?: LoopRunner
  hookManager?: HookManager
  /** Remembers files as they were before a change, for rewinding. */
  fileHistory?: FileHistory
  /** Counts what paid tools cost. */
  usage?: UsageTracker
  /** Limits from the `allowed-tools` of active skills and commands. */
  toolRestriction?: ToolRestriction
  agentExecutionOptions?: {
    apiKey: string
    modelId: string
    reasoningEffort?: ReasoningEffort | null
    providerSlug?: string | null
    baseSystemPrompt: string
    delegationDepth?: number
    maxDelegationDepth?: number
    maxSteps?: number
    toolIds?: readonly string[]
    /** Set when the agent works outside the main workspace, in a git worktree. */
    workspaceRoot?: string
    /** Task of the agent making the calls. Absent for the main conversation. */
    agentTaskId?: string
    /** Name of that agent's definition. */
    agentRole?: string
    /** The delegating agent's restriction, which its children inherit. */
    toolRestriction?: ToolRestriction
  }
}

export type ToolCapability =
  | 'taskRuntime'
  | 'permissions'
  | 'questions'
  | 'shell'
  | 'memory'
  | 'agents'
  | 'hooks'

export interface ToolPermissionMetadata<Input> {
  planFilePath?: (input: Input) => string | null | undefined
}

/**
 * Describes a permission gate for a tool invocation. When a tool provides
 * `getPermissionRequest`, the permission engine will show a prompt to the user
 * (unless the current mode auto-approves).
 */
export interface ToolPermissionRequest {
  subject: string
  metadata?: Record<string, unknown>
}

/**
 * Immutable record of a single tool execution lifecycle. Emitted by the
 * executor and consumed by the UI for real-time status indicators and logging.
 */
export interface ToolEventRecord {
  kind: 'tool'
  toolId: string
  toolCallId: string
  status: 'started' | 'completed' | 'failed'
  input: unknown
  output?: unknown
  summary?: string
  artifactPath?: string
  error?: string
  startedAt: string
  finishedAt?: string
}

/**
 * Core contract for a built-in tool. Each tool declares:
 * - a Zod schema for input validation
 * - an execute function
 * - optional summarization, permission gating, and large-result persistence rules
 */
export interface ToolDefinition<InputSchema extends ZodTypeAny, Output> {
  id: string
  displayName: string
  description: string
  inputSchema: InputSchema
  execute: (input: z.infer<InputSchema>, context: ToolExecutionContext) => Promise<Output>
  summarize?: (
    result: Output,
    context: {
      input: z.infer<InputSchema>
      artifactPath?: string
    },
  ) => string
  shouldPersistLargeResult?: boolean
  maxInlineResultChars?: number
  hiddenFromModel?: boolean
  /** Rarely needed: the model only gets the name, and loads the rest when it wants the tool. */
  onDemand?: boolean
  /**
   * Declares that the tool cannot change anything the user would want to
   * approve. A tool that is neither `readOnly` nor provides
   * `getPermissionRequest` goes through a generic permission request, so a
   * forgotten callback fails closed.
   */
  readOnly?: boolean
  getPermissionRequest?: (
    input: z.infer<InputSchema>,
  ) => ToolPermissionRequest | null | Promise<ToolPermissionRequest | null>
  requiredCapabilities?: readonly ToolCapability[]
  permissionMetadata?: ToolPermissionMetadata<z.infer<InputSchema>>
}

// Heterogeneity boundary: the registry/pipeline hold tools with different
// input/output shapes in one collection. Runtime narrowing happens via zod
// `parse` in the execution pipeline, so this alias stays generic.
// biome-ignore lint/suspicious/noExplicitAny: intentional boundary (see above).
export type AnyToolDefinition = ToolDefinition<any, any>
