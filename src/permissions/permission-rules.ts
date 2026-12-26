import { canonicalToolId, isFileMutationTool } from '../tools/tool-aliases'
import type { PermissionDecision } from './permission-types'
import { isReadOnlyShellCommand } from './shell-command-policy'

export type PermissionMode = 'Normal' | 'Plan' | 'Auto-accept' | 'Accept-edits'

export const DEFAULT_INTERACTIVE_PERMISSION_MODE: PermissionMode = 'Auto-accept'

export interface PermissionEvaluationInput {
  toolId: string
  subject: string
  metadata?: Record<string, unknown>
}

const nextPermissionMode: Record<PermissionMode, PermissionMode> = {
  'Auto-accept': 'Normal',
  Normal: 'Plan',
  Plan: 'Auto-accept',
  // Reached through --permission-mode acceptEdits, not by cycling.
  'Accept-edits': 'Normal',
}

export function cyclePermissionMode(mode: PermissionMode): PermissionMode {
  return nextPermissionMode[mode]
}

/** Tool IDs that are always safe to run (read-only). */
const READ_ONLY_TOOLS = new Set([
  'read',
  'glob',
  'grep',
  'readTaskOutput',
  'listTasks',
  'getTaskStatus',
  'waitForTasks',
  'enterPlanMode',
])

/**
 * Delegation tools Plan and Accept-edits run without prompting. Explorer
 * subagents are the main way a plan gets researched, and every tool the child
 * calls goes through this same gate, so allowing the spawn grants no extra reach.
 */
const DELEGATION_TOOLS = new Set(['spawnAgent', 'runAgents', 'sendMessage', 'startTeam', 'workflow', 'review', 'reviewVerify'])

export function evaluatePermissionMode(
  mode: PermissionMode,
  input: PermissionEvaluationInput,
): PermissionDecision {
  if (mode === 'Auto-accept') {
    return 'allow'
  }

  const toolId = canonicalToolId(input.toolId)

  // Read-only tools are always allowed
  if (READ_ONLY_TOOLS.has(toolId)) {
    return 'allow'
  }

  if (mode === 'Plan') {
    // exitPlanMode triggers the Plan approval overlay
    if (toolId === 'exitPlanMode') {
      return 'ask'
    }

    // Slash commands are prompt expansions, but any embedded `!` shell
    // directives execute immediately — deny those in Plan mode. Directive-free
    // commands never reach the permission gate, but keep them allowed here for
    // defense in depth.
    if (toolId === 'slashCommand') {
      return input.metadata?.hasShellDirectives ? 'deny' : 'allow'
    }

    // Allow writing to Plan files (detected by metadata)
    if (isFileMutationTool(toolId) && input.metadata?.isPlanFileWrite) {
      return 'allow'
    }

    if (DELEGATION_TOOLS.has(toolId)) {
      return 'allow'
    }

    // Research needs shell inspection (ls, cat, git status, grep...). Allow
    // commands that are strictly read-only and hard-deny anything that could
    // mutate the workspace, execute arbitrary code, or touch the network.
    if (toolId === 'bash') {
      const command = typeof input.metadata?.command === 'string' ? input.metadata.command : ''
      return command && isReadOnlyShellCommand(command) ? 'allow' : 'deny'
    }

    // Workspace-mutating edits stay blocked while a Plan is being researched.
    if (isFileMutationTool(toolId)) {
      return 'deny'
    }

    // Unknown tools still ask so the user can decide.
    return 'ask'
  }

  if (mode === 'Accept-edits') {
    if (isFileMutationTool(toolId) || DELEGATION_TOOLS.has(toolId)) {
      return 'allow'
    }
    if (toolId === 'bash') {
      const command = typeof input.metadata?.command === 'string' ? input.metadata.command : ''
      return command && isReadOnlyShellCommand(command) ? 'allow' : 'ask'
    }
    return 'ask'
  }

  // Normal mode: ask for write/execute tools
  return 'ask'
}
