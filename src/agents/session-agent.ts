import { reportWarning } from '../lib/diagnostics'
import type { ReasoningEffort } from '../lib/model'
import { canonicalToolId } from '../tools/tool-aliases'
import { parseToolRule, ToolRestriction, toolRuleMatches } from '../tools/tool-restriction'
import { resolveAgentDefinition } from './agent-definitions'
import { buildAgentInstructions } from './agent-instructions'
import { agentToolIds } from './agent-tool-policy'
import type { AgentDefinition } from './agent-types'

/** The agent a whole conversation runs as, chosen with `--agent`. */
export interface SessionAgent {
  definition: AgentDefinition
  /** Added to the system prompt. Read once, so the prompt stays cacheable. */
  instructions: string
}

export interface ModelChoice {
  modelId: string | null
  reasoningEffort: ReasoningEffort | null
  providerSlug: string | null
}

/** How the user and the conversation talk to each other. None of them changes anything. */
const CONVERSATION_TOOLS = new Set(['askUserQuestion', 'enterPlanMode', 'exitPlanMode', 'updateTodos'])

const delegatedToolIds: ReadonlySet<string> = new Set(agentToolIds)

/** Find the agent named with `--agent`, or throw what to tell the user. */
export async function resolveSessionAgent(name: string): Promise<AgentDefinition> {
  if (!name) throw new Error('--agent needs the name of an agent, for example: gambit --agent explorer')
  return resolveAgentDefinition(name)
}

export async function loadSessionAgent(name: string): Promise<SessionAgent> {
  const definition = await resolveSessionAgent(name)
  if (definition.isolation) {
    reportWarning(`"isolation" has no effect with --agent: ${definition.id} works in the current folder.`)
  }
  const instructions = await buildAgentInstructions(definition)
  return {
    definition,
    instructions: [
      `# Agent: ${definition.id}`,
      `This conversation runs as the "${definition.id}" agent: ${definition.description}`,
      instructions && `Its instructions follow. They take precedence over the general ones above.\n\n${instructions}`,
    ].filter(Boolean).join('\n\n'),
  }
}

/**
 * Whether the conversation may use a tool. The main conversation has tools
 * that delegated agents never get, such as MCP ones; those need an agent that
 * is not limited to a list, or one whose list names them.
 */
export function allowsSessionTool({ allowedToolIds, sessionTools }: AgentDefinition, id: string): boolean {
  const toolId = canonicalToolId(id)
  if (CONVERSATION_TOOLS.has(toolId)) return true
  if (delegatedToolIds.has(toolId)) return (allowedToolIds as readonly string[] | undefined)?.includes(toolId) ?? true
  if (!sessionTools) return false
  const { allow, deny } = sessionTools
  if (deny.some((entry) => toolRuleMatches(parseToolRule(entry), toolId))) return false
  // It can call any MCP tool by name, including a denied one.
  if (toolId === 'call-mcp-tool' && deny.some((entry) => entry.startsWith('mcp__'))) return false
  return allow === 'all' || allow.some((entry) => toolRuleMatches(parseToolRule(entry), toolId))
}

/** Limits within a tool, such as `Bash(git diff:*)`. */
export function createSessionRestriction({ id, toolRules }: AgentDefinition): ToolRestriction | undefined {
  return toolRules && new ToolRestriction({ source: `agent "${id}"`, allowedTools: toolRules })
}

/** The agent's model and effort where it sets them, otherwise the user's selection. */
export function applyAgentModel(agent: SessionAgent | null, selection: ModelChoice): ModelChoice {
  if (!agent) return selection
  const { modelId = selection.modelId, reasoningEffort = selection.reasoningEffort } = agent.definition
  return {
    modelId,
    reasoningEffort,
    // Pins one host of the selected model; another model may not be there.
    providerSlug: modelId === selection.modelId ? selection.providerSlug : null,
  }
}
