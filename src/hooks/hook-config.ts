import path from 'node:path'

import { describeError } from '../lib/diagnostics'
import { explainInvalidRule, getCallIds, PROJECT_HOOKS_FILE } from '../permissions/user-rules'
import { isRecord } from '../session/jsonl'
import { canonicalToolId } from '../tools/tool-aliases'
import { parseToolRule, toolRuleMatches } from '../tools/tool-restriction'

/**
 * Commands that run at certain points, from `hooks.json`. The format is that
 * of Claude Code's settings, so that hooks can be shared between the two.
 */

export const TOOL_HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'PostToolUseFailure'] as const
export const HOOK_EVENTS = [
  'SessionStart', 'UserPromptSubmit', ...TOOL_HOOK_EVENTS, 'Notification', 'Stop', 'SubagentStart', 'SubagentStop', 'TaskCompleted',
] as const
export type HookEventName = (typeof HOOK_EVENTS)[number]

export interface CommandHook {
  event: HookEventName
  /** Which tools, agents or kinds of event it is for. Absent for all. */
  matcher?: string
  /** A permission rule that a tool call has to fit, such as `Bash(git commit:*)`. */
  condition?: string
  command: string
  /** Starts the command directly instead of through a shell. */
  args?: readonly string[]
  shell: 'bash' | 'powershell'
  timeoutMs: number
  /** Nobody waits for it, so it cannot change anything. */
  isAsync: boolean
  /** A failure counts as a no instead of being passed over. */
  blocksOnFailure: boolean
  /** The file it comes from. */
  source: string
}

const DEFAULT_TIMEOUT_MS = 600_000
/** The user is waiting for these before anything happens. */
const SHORT_TIMEOUT_MS = 30_000
const SHORT_EVENTS: ReadonlySet<HookEventName> = new Set(['SessionStart', 'UserPromptSubmit', 'Notification'])

/** Names of the tools in Claude Code, which hooks written for it look for. */
const CLAUDE_CODE_NAMES: Readonly<Record<string, string>> = {
  bash: 'Bash', read: 'Read', edit: 'Edit', patchFile: 'Edit', write: 'Write', glob: 'Glob', grep: 'Grep',
  webFetch: 'WebFetch', webSearch: 'WebSearch', spawnAgent: 'Agent', runAgents: 'Agent', startTeam: 'Agent', activateSkill: 'Skill', updateTodos: 'TodoWrite',
}

export function getHookToolName(toolId: string): string {
  const id = canonicalToolId(toolId)
  return CLAUDE_CODE_NAMES[id] ?? id
}

/** Words and lists of them are names; anything else is a regular expression. */
function isNameList(matcher: string): boolean {
  return /^[\w\s,|-]*$/.test(matcher)
}

function splitNames(matcher: string): string[] {
  return matcher.split(/[|,]/).map((name) => name.trim()).filter(Boolean)
}

export function matchesSubject(matcher: string | undefined, subject: string): boolean {
  if (!matcher || matcher === '*') return true
  return isNameList(matcher) ? splitNames(matcher).includes(subject) : new RegExp(matcher).test(subject)
}

export function matchesTool(matcher: string | undefined, toolId: string, input: unknown): boolean {
  if (!matcher || matcher === '*') return true
  const ids = getCallIds(toolId, isRecord(input) ? input : {})
  if (isNameList(matcher)) return splitNames(matcher).some((name) => ids.some((id) => toolRuleMatches(parseToolRule(name), id)))
  const expression = new RegExp(matcher)
  return [...ids, getHookToolName(toolId)].some((name) => expression.test(name))
}

function parseHandler(value: unknown, event: HookEventName, matcher: string | undefined, source: string): CommandHook {
  if (!isRecord(value)) throw new Error('is not an object')
  if (value.type !== undefined && value.type !== 'command') throw new Error(`has the type "${String(value.type)}"; only "command" is supported`)
  if (typeof value.command !== 'string' || !value.command.trim()) throw new Error('has no command')
  if (value.args !== undefined && !(Array.isArray(value.args) && value.args.every((entry) => typeof entry === 'string'))) {
    throw new Error('has "args" that are not a list of texts')
  }
  if (value.timeout !== undefined && !(typeof value.timeout === 'number' && value.timeout > 0)) throw new Error('has a "timeout" that is not a number of seconds')
  if (value.shell !== undefined && value.shell !== 'bash' && value.shell !== 'powershell') throw new Error('has a "shell" that is neither "bash" nor "powershell"')
  if (value.if !== undefined) {
    if (typeof value.if !== 'string') throw new Error('has an "if" that is not a text')
    if (!(TOOL_HOOK_EVENTS as readonly string[]).includes(event)) throw new Error('has an "if", which only tool events support')
    const problem = explainInvalidRule(value.if)
    if (problem) throw new Error(`has an "if" that ${problem}`)
  }
  return {
    event,
    matcher,
    condition: value.if,
    command: value.command,
    args: value.args as string[] | undefined,
    shell: value.shell ?? 'bash',
    timeoutMs: typeof value.timeout === 'number' ? value.timeout * 1_000 : SHORT_EVENTS.has(event) ? SHORT_TIMEOUT_MS : DEFAULT_TIMEOUT_MS,
    isAsync: value.async === true,
    blocksOnFailure: value.onFailure === 'block',
    source,
  }
}

/** Reads what can be used and reports the rest: a guard that is not active must not go unnoticed. */
export function parseHookConfig(value: unknown, source: string, onProblem: (problem: string) => void): CommandHook[] {
  if (!isRecord(value) || !isRecord(value.hooks)) {
    onProblem('it has no "hooks" object')
    return []
  }
  if (value.disableAllHooks === true) return []
  const hooks: CommandHook[] = []
  for (const [name, groups] of Object.entries(value.hooks)) {
    const event = HOOK_EVENTS.find((known) => known === name)
    if (!event) {
      onProblem(`there is no event "${name}". Events: ${HOOK_EVENTS.join(', ')}`)
      continue
    }
    if (!Array.isArray(groups)) {
      onProblem(`"${name}" is not a list`)
      continue
    }
    for (const group of groups as unknown[]) {
      const { matcher, hooks: handlers } = isRecord(group) ? group : {}
      if (!Array.isArray(handlers) || (matcher !== undefined && typeof matcher !== 'string')) {
        onProblem(`an entry of "${name}" needs a list of "hooks", and its "matcher" has to be a text`)
        continue
      }
      try {
        if (matcher && matcher !== '*' && !isNameList(matcher)) new RegExp(matcher)
      } catch {
        onProblem(`the matcher "${matcher}" of "${name}" is not a valid regular expression`)
        continue
      }
      for (const handler of handlers as unknown[]) {
        try {
          hooks.push(parseHandler(handler, event, matcher, source))
        } catch (error) {
          onProblem(`a hook for "${name}" ${describeError(error)}`)
        }
      }
    }
  }
  return hooks
}

export function getHookConfigPaths(options: { root: string; userDirectory: string; includeProject: boolean }): string[] {
  return [path.join(options.userDirectory, 'hooks.json'), ...(options.includeProject ? [path.join(options.root, PROJECT_HOOKS_FILE)] : [])]
}

/** The user's hooks first, then the project's. The same hook in both runs once. */
export async function loadHookConfigs(paths: readonly string[], onProblem: (file: string, problem: string) => void): Promise<CommandHook[]> {
  const loaded = await Promise.all(paths.map(async (file) => {
    if (!(await Bun.file(file).exists())) return []
    try {
      return parseHookConfig(await Bun.file(file).json(), file, (problem) => onProblem(file, problem))
    } catch (error) {
      onProblem(file, `it is not valid JSON: ${describeError(error)}`)
      return []
    }
  }))
  const seen = new Set<string>()
  return loaded.flat().filter(({ source: _source, ...hook }) => {
    const key = JSON.stringify(hook)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
