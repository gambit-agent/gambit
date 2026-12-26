import { type CustomAgentDefinition, loadCustomAgents } from './agent-files'
import type { AgentDefinition, BuiltInAgentName } from './agent-types'
import { agentToolIds, readOnlyAgentToolIds } from './agent-tool-policy'

export const DEFAULT_AGENT_DEFINITIONS: Record<BuiltInAgentName, AgentDefinition> = {
  default: {
    id: 'default',
    role: 'default',
    description: 'General-purpose delegated agent with the broad default tool set.',
    allowedToolIds: agentToolIds,
    otherTools: { allow: 'all', deny: [] },
  },
  explorer: {
    id: 'explorer',
    role: 'explorer',
    description: 'Read-only delegated agent for searching and summarizing the workspace and the web.',
    allowedToolIds: readOnlyAgentToolIds,
  },
  worker: {
    id: 'worker',
    role: 'worker',
    description: 'Delegated agent for constrained edits, shell work, and implementation checks.',
    otherTools: { allow: ['mcp__*'], deny: [] },
    allowedToolIds: [
      'read',
      'glob',
      'grep',
      'edit',
      'write',
      'patchFile',
      'webFetch',
      'webSearch',
      'bash',
      'slashCommand',
      'readTaskOutput',
      'listTasks',
      'getTaskStatus',
      'waitForTasks',
      'cancelTask',
      'spawnAgent',
      'runAgents',
      'sendMessage',
      'activateSkill',
    ],
  },
}

/** Find a built-in or custom agent by name, reading custom ones as they are now. */
export async function resolveAgentDefinition(name: string): Promise<AgentDefinition> {
  if (Object.hasOwn(DEFAULT_AGENT_DEFINITIONS, name)) {
    return DEFAULT_AGENT_DEFINITIONS[name as BuiltInAgentName]
  }
  const custom = await loadCustomAgents({ fresh: true })
  const definition = custom.find((agent) => agent.id === name)
  if (!definition) {
    const available = [...Object.keys(DEFAULT_AGENT_DEFINITIONS), ...custom.map((agent) => agent.id)]
    throw new Error(`Unknown agent role: ${name}. Available: ${available.join(', ')}`)
  }
  return definition
}

const MAX_CATALOG_DESCRIPTION_CHARS = 300
const MAX_CATALOG_CHARS = 6_000

function clip(description: string): string {
  return description.length <= MAX_CATALOG_DESCRIPTION_CHARS
    ? description
    : `${description.slice(0, MAX_CATALOG_DESCRIPTION_CHARS).trimEnd()}…`
}

/** The custom agents, for a tool description. Empty when there are none. */
export function describeCustomAgents(agents: readonly CustomAgentDefinition[]): string {
  if (agents.length === 0) return ''
  const lines = ['Custom agents, usable as the role when a task matches:']
  let used = 0
  for (const agent of agents) {
    const line = `- ${agent.id}: ${clip(agent.description)}`
    used += line.length
    if (used > MAX_CATALOG_CHARS) {
      lines.push(`Also available: ${agents.slice(lines.length - 1).map(({ id }) => id).join(', ')}`)
      break
    }
    lines.push(line)
  }
  return lines.join('\n')
}

/** What `/agents` prints. */
export function formatAgentList(custom: readonly CustomAgentDefinition[]): string {
  const describeTools = ({ toolRules, allowedToolIds = [], otherTools }: CustomAgentDefinition): string => {
    if (toolRules) return toolRules.join(', ')
    const { allow = [], deny = [] } = otherTools ?? {}
    return [
      ...(allowedToolIds.length === agentToolIds.length ? ['all'] : [...allowedToolIds, ...(allow === 'all' ? ['MCP tools'] : allow)]),
      ...deny.filter((entry) => entry.startsWith('mcp__')).map((entry) => `not ${entry}`),
    ].join(', ') || 'none'
  }
  const describe = (agent: CustomAgentDefinition): string => {
    const settings = [
      `tools: ${describeTools(agent)}`,
      agent.modelId && `model: ${agent.modelId}`,
      agent.reasoningEffort && `effort: ${agent.reasoningEffort}`,
      agent.maxTurns && `max turns: ${agent.maxTurns}`,
      agent.skills?.length && `skills: ${agent.skills.join(', ')}`,
      agent.isolation && `isolation: ${agent.isolation}`,
    ].filter(Boolean)
    return [
      `- ${agent.id} [${agent.scope}] - ${clip(agent.description)}`,
      `  ${settings.join(' | ')}`,
      `  ${agent.filePath}`,
      ...agent.notes.map((note) => `  Note: ${note}`),
    ].join('\n')
  }
  return [
    'Built-in agents:',
    ...Object.values(DEFAULT_AGENT_DEFINITIONS).map((agent) => `- ${agent.id} - ${agent.description}`),
    '',
    'Custom agents:',
    ...(custom.length > 0 ? custom.map(describe) : ['- None found.']),
    '',
    'Add one as .gambit/agents/<name>.md in a project, or ~/.gambit/agents/<name>.md for every project.',
  ].join('\n')
}
