import { DEFAULT_AGENT_DEFINITIONS } from '../agents/agent-definitions'
import { loadCustomAgents } from '../agents/agent-files'
import type { AgentDefinition } from '../agents/agent-types'
import type { AppRuntime } from '../app/bootstrap'
import { fuzzyFilter } from '../lib/fuzzy'
import { loadPromptTemplates } from '../lib/promptTemplates'
import { getWorkspaceFiles } from '../lib/workspace-files'
import { getFileMentionMatches } from './file-mentions'

/**
 * `@name` in a message asks for work to be delegated to that agent. Files and
 * prompt templates use `@` too and keep precedence; `@agent-name` always means
 * the agent.
 */

const AGENT_PREFIX = 'agent-'
const MENTION_PATTERN = /(?:^|[\s([{,;])@([A-Za-z0-9][\w.:-]*)(?![\w/])/g
const MAX_MATCHES = 20
/** Puts `reviewer` before `release-reviewer` for `@rev`, which match equally well otherwise. */
const PREFIX_BONUS = 1_000

export interface MentionMatch {
  kind: 'agent' | 'file'
  label: string
  /** What replaces the typed token, without the `@`. */
  insertText: string
  description?: string
}

type MentionableAgent = Pick<AgentDefinition, 'id' | 'description'>

/** `default` is left out: it is what the model uses when nobody is named. */
const builtInAgents: readonly MentionableAgent[] = [
  DEFAULT_AGENT_DEFINITIONS.explorer,
  DEFAULT_AGENT_DEFINITIONS.worker,
  DEFAULT_AGENT_DEFINITIONS.reviewer,
]

/** Agents mentioned in a message, in order. `taken` holds names that mean something else here. */
export function findAgentMentions<T extends Pick<AgentDefinition, 'id'>>(
  text: string,
  agents: readonly T[],
  taken: ReadonlySet<string> = new Set(),
): T[] {
  const byName = (name: string) =>
    agents.find(({ id }) => id === name) ?? agents.find(({ id }) => id.toLowerCase() === name.toLowerCase())
  const found = new Set<T>()
  for (const match of text.matchAll(MENTION_PATTERN)) {
    const name = match[1]!.replace(/[.:-]+$/, '')
    const agent = (taken.has(name) ? undefined : byName(name))
      ?? (name.toLowerCase().startsWith(AGENT_PREFIX) ? byName(name.slice(AGENT_PREFIX.length)) : undefined)
    if (agent) found.add(agent)
  }
  return [...found]
}

/**
 * Context telling the model which agents a message mentions, or undefined when
 * it mentions none.
 */
export async function describeAgentMentions(
  runtime: Pick<AppRuntime, 'conversationStore' | 'taskRuntime'>,
  text: string,
): Promise<string | undefined> {
  if (text.search(MENTION_PATTERN) === -1) return undefined
  const [customAgents, files] = await Promise.all([loadCustomAgents({ fresh: true }), getWorkspaceFiles()])
  const mentioned = findAgentMentions(text, [...customAgents, ...builtInAgents], new Set(files))
  if (mentioned.length === 0) return undefined

  const { conversationId } = runtime.conversationStore.getSnapshot()
  const { tasks } = runtime.taskRuntime.getSnapshot()
  const lines = mentioned.map(({ id }) => {
    // Newest first; an agent another agent started is not ours to continue.
    const earlier = tasks.find((task) =>
      task.kind === 'agent' && task.sessionId === conversationId && task.metadata?.agentRole === id && !task.metadata.startedBy)
    return `- @${id}: role "${id}"${earlier ? `, last used in task ${earlier.id} ("${earlier.title}", ${earlier.status})` : ''}`
  })
  return [
    '[Gambit note about the user message that follows, not written by the user]',
    'The message mentions agents by name:',
    ...lines,
    'Have each of them do the work the message gives it, with spawnAgent or runAgents and that role, instead of doing it yourself. An agent does not see this conversation, so put everything it needs in its prompt.',
    'If the message follows up on an earlier task listed above, continue that agent with sendMessage instead.',
    'If the message only talks about an agent, just answer it. If you cannot delegate here, say so.',
  ].join('\n')
}

/** Completions for a partly typed `@` mention. */
export async function getMentionMatches(query: string): Promise<MentionMatch[]> {
  const [customAgents, fileMatches] = await Promise.all([loadCustomAgents(), getFileMentionMatches(query)])
  const agentQuery = query.toLowerCase().startsWith(AGENT_PREFIX) ? query.slice(AGENT_PREFIX.length) : query
  // With nothing typed yet, only the agents someone took the trouble to add.
  const agents = fuzzyFilter(agentQuery, query ? [...customAgents, ...builtInAgents] : customAgents, ({ id }) => id)
  const files = fileMatches.map(({ path, score }) => ({
    score,
    match: { kind: 'file', label: path, insertText: path } satisfies MentionMatch,
  }))
  if (agents.length === 0) return files.map(({ match }) => match)

  const [templates, workspaceFiles] = await Promise.all([loadPromptTemplates(), getWorkspaceFiles()])
  const taken = new Set([...templates.map(({ name }) => name), ...workspaceFiles])
  const agentMatches = agents.map(({ item: { id, description }, score }) => ({
    score: agentQuery && id.toLowerCase().startsWith(agentQuery.toLowerCase()) ? score + PREFIX_BONUS : score,
    match: {
      kind: 'agent',
      label: id,
      insertText: taken.has(id) ? `${AGENT_PREFIX}${id}` : id,
      description,
    } satisfies MentionMatch,
  }))
  // The sort is stable, so an agent comes before a file that matches as well.
  return [...agentMatches, ...files]
    .sort((left, right) => right.score - left.score)
    .slice(0, MAX_MATCHES)
    .map(({ match }) => match)
}
