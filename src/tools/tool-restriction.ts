import { isCommandCovered } from '../permissions/command-match'
import { canonicalToolId, resolveToolName } from './tool-aliases'

/**
 * Enforces `allowed-tools` from skills and slash commands. The list limits the
 * turn it was activated in, and the agents that turn delegates to.
 */

export interface ToolRule {
  toolIds: readonly string[]
  /** Restricts bash to matching commands, from `Bash(git add:*)`. */
  command?: string
  /** An argument such as `src/**` in `Read(src/**)`, which is not enforced. */
  ignoredArgument?: string
}

/** Never blocked: they cannot change anything, and are how work is finished or handed back. */
const ALWAYS_ALLOWED = new Set([
  'activateSkill',
  'askUserQuestion',
  'enterPlanMode',
  'exitPlanMode',
  'listTasks',
  'getTaskStatus',
  'readTaskOutput',
  'waitForTasks',
  'cancelTask',
  'updateTodos',
])

/** Names that stand for more than one Gambit tool. */
const TOOL_GROUPS: Readonly<Record<string, readonly string[]>> = {
  // A patch is another way to edit or create files.
  edit: ['edit', 'patchFile'],
  write: ['write', 'patchFile'],
  spawnAgent: ['spawnAgent', 'runAgents', 'sendMessage', 'startTeam', 'teamTasks', 'messageTeam'],
}

/** Parse one `allowed-tools` entry. */
export function parseToolRule(entry: string): ToolRule {
  const [, name = entry, argument] = /^([^(]+)\(([^)]*)\)$/.exec(entry) ?? []
  const toolId = canonicalToolId(resolveToolName(name))
  const limit = argument?.trim()
  const effective = limit && limit !== '*' ? limit : undefined
  return {
    toolIds: TOOL_GROUPS[toolId] ?? [toolId],
    command: toolId === 'bash' ? effective : undefined,
    ignoredArgument: toolId === 'bash' ? undefined : effective,
  }
}

/** Whether a rule is about a tool, leaving aside any limit on its input. */
export function toolRuleMatches(rule: ToolRule, toolId: string): boolean {
  return rule.toolIds.some((allowed) => {
    if (allowed === toolId) return true
    if (!allowed.startsWith('mcp__')) return false
    return toolId.startsWith(`${allowed.replace(/(?:__)?\*$/, '')}__`)
  })
}

interface Layer {
  source: string
  entries: readonly string[]
  rules: readonly ToolRule[]
}

function createLayer(source: string, allowedTools: readonly string[] | undefined): Layer | null {
  return allowedTools?.length ? { source, entries: allowedTools, rules: allowedTools.map(parseToolRule) } : null
}

export class ToolRestriction {
  /** Set by what the user invoked; nothing the model does can widen it. */
  private readonly base: Layer | null
  private readonly parent: ToolRestriction | undefined
  /** Skills and commands the model activated itself; their lists add up. */
  private activated: Layer[] = []
  private activatedUnrestricted = false

  constructor(
    options: { source?: string; allowedTools?: readonly string[]; parent?: ToolRestriction } = {},
  ) {
    this.base = createLayer(options.source ?? 'the current command', options.allowedTools)
    this.parent = options.parent
  }

  /** The model activated a skill or command. One without a list lifts earlier ones. */
  activate(source: string, allowedTools: readonly string[] | undefined): void {
    const layer = createLayer(source, allowedTools)
    if (layer) this.activated.push(layer)
    else this.activatedUnrestricted = true
  }

  /** Why a call is not allowed, or null when it is. */
  explainDenial(id: string, input: unknown): string | null {
    const inherited = this.parent?.explainDenial(id, input)
    if (inherited) return inherited

    const toolId = canonicalToolId(id)
    if (ALWAYS_ALLOWED.has(toolId)) return null
    if (this.base && !this.permits([this.base], toolId, input)) return this.describe([this.base], id)
    if (this.activated.length > 0 && !this.activatedUnrestricted && !this.permits(this.activated, toolId, input)) {
      return this.describe(this.activated, id)
    }
    return null
  }

  private permits(layers: readonly Layer[], toolId: string, input: unknown): boolean {
    const command = (input as { command?: unknown } | null | undefined)?.command
    return layers.some((layer) => layer.rules.some((rule) =>
      toolRuleMatches(rule, toolId)
      && (rule.command === undefined || (typeof command === 'string' && isCommandCovered(rule.command, command)))))
  }

  private describe(layers: readonly Layer[], id: string): string {
    const sources = layers.map((layer) => layer.source).join(', ')
    const entries = [...new Set(layers.flatMap((layer) => layer.entries))].join(', ')
    return `${id} is not permitted here: ${sources} limits this turn to ${entries}. A command rule matches one simple command, without pipes, redirects or chaining.`
  }
}
