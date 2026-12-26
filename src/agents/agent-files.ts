import { homedir } from 'node:os'
import path from 'node:path'
import { Glob } from 'bun'

import { workspaceRoot } from '../config'
import { createCatalogCache } from '../lib/catalog-cache'
import { reportWarning } from '../lib/diagnostics'
import { parseAllowedTools, parseFrontmatter } from '../lib/frontmatter'
import { isReasoningEffort } from '../lib/model'
import { getUserGambitDirectory } from '../session/user-data-paths'
import { parseToolRule } from '../tools/tool-restriction'
import { agentToolIds, readOnlyAgentToolIds, taskToolIds, type AgentToolId } from './agent-tool-policy'
import { BUILT_IN_AGENT_NAMES, type AgentDefinition } from './agent-types'

/**
 * Custom agents: markdown files whose frontmatter sets an agent's limits and
 * whose body is its instructions. Claude Code's agent files load as they are.
 */

export type AgentScope = 'project' | 'user'

export interface CustomAgentDefinition extends AgentDefinition {
  scope: AgentScope
  filePath: string
  /** Settings in the file that Gambit cannot honor, shown by `/agents`. */
  notes: readonly string[]
}

interface AgentDirectory {
  path: string
  scope: AgentScope
}

let directoriesOverride: readonly AgentDirectory[] | null = null

/** Where agent files are read from. Earlier directories win when names repeat. */
function getAgentDirectories(): readonly AgentDirectory[] {
  return directoriesOverride ?? [
    { path: path.join(workspaceRoot, '.gambit', 'agents'), scope: 'project' },
    { path: path.join(workspaceRoot, '.claude', 'agents'), scope: 'project' },
    // Agent runs are stored here too, in a subdirectory each.
    { path: path.join(getUserGambitDirectory(), 'agents'), scope: 'user' },
    { path: path.join(homedir(), '.claude', 'agents'), scope: 'user' },
  ]
}

export function setAgentDirectoriesForTesting(directories: readonly AgentDirectory[] | null): void {
  directoriesOverride = directories
  agentsCache.invalidate()
  reportedProblems.clear()
}

const agentsCache = createCatalogCache<CustomAgentDefinition>({
  key: () => JSON.stringify(getAgentDirectories()),
  scan: scanAgents,
  ttlMs: 5_000,
})

/** Discover custom agents; see {@link CatalogCache.load} for `fresh`. */
export const loadCustomAgents = agentsCache.load

const reportedProblems = new Set<string>()

/** The directories are rescanned every few seconds, so say each thing once. */
function reportOnce(message: string): void {
  if (reportedProblems.has(message)) return
  reportedProblems.add(message)
  reportWarning(message)
}

async function scanAgents(): Promise<CustomAgentDefinition[]> {
  const groups = await Promise.all(getAgentDirectories().map(scanDirectory))
  const agents = new Map<string, CustomAgentDefinition>()
  for (const agent of groups.flat()) {
    if (!agents.has(agent.id)) agents.set(agent.id, agent)
  }
  return [...agents.values()].sort((a, b) => a.id.localeCompare(b.id))
}

async function scanDirectory(directory: AgentDirectory): Promise<CustomAgentDefinition[]> {
  let files: string[]
  try {
    files = await Array.fromAsync(new Glob('*.md').scan({ cwd: directory.path, absolute: true, onlyFiles: true }))
  } catch {
    // Most of these directories do not exist.
    return []
  }
  const agents = await Promise.all(files.sort().map(async (filePath) => {
    try {
      return parseAgentFile(await Bun.file(filePath).text(), filePath, directory.scope)
    } catch (error) {
      reportOnce(`Skipping agent ${filePath}: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }))
  return agents.filter((agent) => agent !== null)
}

/** Claude Code settings that change what an agent may do or see. */
const UNSUPPORTED_SETTINGS = ['hooks', 'mcpServers', 'memory', 'background']

/** Parse one agent file. Throws when it cannot be used at all. */
export function parseAgentFile(content: string, filePath: string, scope: AgentScope): CustomAgentDefinition | null {
  // A nested `tools` belongs to something else, such as an MCP server.
  const { values, body, hasFrontmatter } = parseFrontmatter(content, { topLevelOnly: true })
  // A README next to the agents is not an agent.
  if (!hasFrontmatter) return null

  const name = values.name || path.basename(filePath, path.extname(filePath))
  if (!/^[A-Za-z0-9][\w.:-]{0,63}$/.test(name)) {
    throw new Error(`"${name}" is not a valid name. Use letters, digits, "-" and "_".`)
  }
  if ((BUILT_IN_AGENT_NAMES as readonly string[]).includes(name)) {
    throw new Error(`"${name}" is a built-in agent. Choose another name.`)
  }
  // Claude Code writes line breaks in descriptions as a literal \n.
  const description = values.description?.replace(/\\n|\s+/g, ' ').trim()
  if (!description) {
    throw new Error('it has no description, which is how the model knows when to use it.')
  }

  const notes = UNSUPPORTED_SETTINGS
    .filter((key) => values[key] !== undefined && values[key] !== 'false')
    .map((key) => `"${key}" is not supported and has no effect.`)

  return {
    id: name,
    role: name,
    description,
    scope,
    filePath,
    systemPromptAddendum: body.trim() || undefined,
    ...parseTools(values, notes),
    modelId: parseModel(values.model),
    reasoningEffort: parseEffort(values.effort, notes),
    maxTurns: parseMaxTurns(values.maxTurns, notes),
    skills: splitList(values.skills),
    isolation: parseIsolation(values.isolation, notes),
    notes,
  }
}

/**
 * Work out which tools an agent gets. Anything that cannot be enforced as
 * written removes access instead of being ignored, so a file never grants more
 * than it says.
 */
function parseTools(
  values: Record<string, string>,
  notes: string[],
): Pick<AgentDefinition, 'allowedToolIds' | 'toolRules' | 'sessionTools'> {
  const allowed = values.tools ? parseAllowedTools(values.tools) : ['*']
  const denied = parseAllowedTools(values.disallowedTools ?? '')
  const toolIds = new Set<string>()
  const toolRules: string[] = []
  const sessionTools: string[] = []

  for (const entry of allowed) {
    if (entry === '*') {
      for (const id of agentToolIds) toolIds.add(id)
      continue
    }
    if (entry.startsWith('mcp__')) {
      notes.push(`"${entry}" is only available when Gambit runs as this agent (--agent).`)
      toolRules.push(entry)
      sessionTools.push(entry)
      continue
    }
    const rule = parseToolRule(entry)
    const known = rule.toolIds.filter((id) => (agentToolIds as readonly string[]).includes(id))
    if (known.length === 0) {
      notes.push(`Tool "${entry}" is not available to agents.`)
    } else if (rule.ignoredArgument) {
      notes.push(`"${entry}" was left out: only Bash can be limited with parentheses.`)
    } else {
      toolRules.push(entry)
      for (const id of known) toolIds.add(id)
    }
  }

  for (const entry of denied) {
    const rule = parseToolRule(entry)
    for (const id of rule.toolIds) toolIds.delete(id)
    if (rule.command || rule.ignoredArgument) {
      notes.push(`disallowedTools "${entry}" removes the whole tool: part of a tool cannot be blocked.`)
    }
  }

  const readOnly = values.permissionMode === 'plan'
  if (readOnly) {
    for (const id of agentToolIds) if (!readOnlyAgentToolIds.includes(id)) toolIds.delete(id)
  } else if (values.permissionMode && values.permissionMode !== 'default') {
    notes.push(`permissionMode "${values.permissionMode}" is not supported; the session's mode applies.`)
  }

  // Background work cannot be followed up without these.
  if (['bash', 'spawnAgent', 'runAgents'].some((id) => toolIds.has(id))) {
    for (const id of taskToolIds) toolIds.add(id)
  }

  return {
    sessionTools: readOnly
      ? undefined
      : { allow: allowed.includes('*') ? 'all' : sessionTools, deny: denied.map((entry) => entry.replace(/\(.*$/, '')) },
    allowedToolIds: agentToolIds.filter((id): id is AgentToolId => toolIds.has(id)),
    // The tool list already covers plain names; rules are for `Bash(git diff:*)`.
    toolRules: !allowed.includes('*') && toolRules.some((entry) => parseToolRule(entry).command) ? toolRules : undefined,
  }
}

/** Claude Code's short names and ids mean nothing to other providers, so those inherit. */
function parseModel(value: string | undefined): string | undefined {
  return !value || /^(inherit|default|sonnet|opus|haiku|fable|opusplan)$|^claude-/i.test(value) ? undefined : value
}

function parseEffort(value: string | undefined, notes: string[]): string | undefined {
  if (!value) return undefined
  if (isReasoningEffort(value)) return value
  notes.push(`effort "${value}" is not valid and was ignored.`)
  return undefined
}

function parseMaxTurns(value: string | undefined, notes: string[]): number | undefined {
  if (!value) return undefined
  if (/^[1-9]\d{0,5}$/.test(value)) return Number(value)
  notes.push(`maxTurns "${value}" is not a positive whole number and was ignored.`)
  return undefined
}

function parseIsolation(value: string | undefined, notes: string[]): 'worktree' | undefined {
  if (!value || value === 'none') return undefined
  if (value === 'worktree') return value
  // Running in the shared workspace is what the author asked to avoid.
  notes.push(`isolation "${value}" is not supported; "worktree" is used instead.`)
  return 'worktree'
}

function splitList(value: string | undefined): string[] {
  return (value ?? '').replace(/^\[([\s\S]*)\]$/, '$1').split(',')
    .map((entry) => entry.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean)
}
