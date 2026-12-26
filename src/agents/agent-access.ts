import { canonicalToolId } from '../tools/tool-aliases'
import { parseToolRule, toolRuleMatches } from '../tools/tool-restriction'
import { agentToolIds } from './agent-tool-policy'
import type { AgentDefinition } from './agent-types'

/** Which tools a delegated agent gets. */
export interface AgentToolAccess {
  isToolAllowed: (toolId: string) => boolean
  /** Whether servers have to be asked for their tools. */
  usesMcp: boolean
}

function isMcpTool(toolId: string): boolean {
  return toolId.startsWith('mcp__')
}

/** Whether an agent may use a tool that is not one of `agentToolIds`. */
export function allowsOtherTool({ otherTools }: Pick<AgentDefinition, 'otherTools'>, id: string): boolean {
  if (!otherTools) return false
  const toolId = canonicalToolId(id)
  const { allow, deny } = otherTools
  if (deny.some((entry) => toolRuleMatches(parseToolRule(entry), toolId))) return false
  // It can call any MCP tool by name, including a denied one.
  if (toolId === 'call-mcp-tool' && deny.some(isMcpTool)) return false
  return allow === 'all' || allow.some((entry) => toolRuleMatches(parseToolRule(entry), toolId))
}

/**
 * What the definition allows, as far as the caller has it too. Of the tools
 * outside `agentToolIds` only those of MCP servers can be delegated: managing
 * the servers stays with the conversation.
 */
export function getAgentToolAccess(definition: AgentDefinition, callerToolIds?: readonly string[]): AgentToolAccess {
  const callerTools = callerToolIds && new Set(callerToolIds)
  const ownTools: ReadonlySet<string> = new Set(definition.allowedToolIds ?? agentToolIds)
  const { allow } = definition.otherTools ?? { allow: [] }
  return {
    isToolAllowed: (id) =>
      (!callerTools || callerTools.has(id)) && (isMcpTool(id) ? allowsOtherTool(definition, id) : ownTools.has(id)),
    usesMcp: (allow === 'all' || allow.some(isMcpTool)) && (!callerToolIds || callerToolIds.some(isMcpTool)),
  }
}
