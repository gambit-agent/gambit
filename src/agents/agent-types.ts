import type { ReasoningEffort } from '../lib/model'
import type { AgentToolId } from './agent-tool-policy'
import type { AgentWorktree } from './agent-worktree'

export const BUILT_IN_AGENT_NAMES = ['default', 'explorer', 'worker', 'reviewer'] as const

export type BuiltInAgentName = (typeof BUILT_IN_AGENT_NAMES)[number]

/** A built-in agent name or the name of a custom agent. */
export type AgentRole = string

export interface AgentDefinition {
  id: string
  role: AgentRole
  description: string
  systemPromptAddendum?: string
  allowedToolIds?: readonly AgentToolId[]
  /** Limits within a tool, such as `Bash(git diff:*)`, in `allowed-tools` syntax. */
  toolRules?: readonly string[]
  /**
   * Tools beyond the fixed list agents have. Those of MCP servers apply always,
   * others only when the conversation runs as this agent. Absent for none.
   */
  otherTools?: { allow: 'all' | readonly string[]; deny: readonly string[] }
  /** Runs on this model instead of the one that delegated to it. */
  modelId?: string
  reasoningEffort?: ReasoningEffort
  /** Model steps before the agent is stopped. */
  maxTurns?: number
  /** Skills whose instructions the agent starts with. */
  skills?: readonly string[]
  /** Used when the call does not ask for isolation itself. */
  isolation?: 'worktree'
}

export type AgentRunStatus = 'pending' | 'running' | 'completed' | 'failed'

export interface AgentRunRecord {
  id: string
  agentId: string
  role: AgentRole
  title: string
  status: AgentRunStatus
  createdAt: string
  startedAt: string
  finishedAt?: string
  progressSummary?: string
  transcriptPath: string
  outputPath: string
  error?: string
  /** Model it ran on. A resumed agent stays on it. */
  modelId?: string
  isolation?: 'worktree'
  /** Kept worktree that still holds its changes. */
  worktree?: AgentWorktree
  metadata?: Record<string, unknown>
}
