import { realpathSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

import { reportWarning } from '../lib/diagnostics'
import { getSite, matchesSite, parseSitePattern, parseWebUrl } from '../lib/web-url'
import { getActiveWorkspaceRoot } from '../lib/workspace-scope'
import { findProjectRoot, isSameProject } from '../memory/memory-paths'
import { withFileLock } from '../session/file-lock'
import { isRecord } from '../session/jsonl'
import { getUserGambitDirectory } from '../session/user-data-paths'
import { listPatchTargets } from '../tools/builtins/patch-file'
import { canonicalToolId } from '../tools/tool-aliases'
import { parseToolRule, toolRuleMatches } from '../tools/tool-restriction'
import { isCommandCovered, mayRunCommand, suggestCommandRule } from './command-match'

/** Rules of the user and the project that decide before the permission mode does. */

export const RULE_ACTIONS = ['deny', 'ask', 'allow'] as const
export type RuleAction = (typeof RULE_ACTIONS)[number]
/** `everywhere` and `here` are the user's own; `project` is shared through the repository. */
export type RuleSource = 'everywhere' | 'here' | 'project'

export interface PermissionRule {
  action: RuleAction
  /** As written, such as `Bash(git push:*)`. */
  text: string
  source: RuleSource
}

export interface RuleDecision {
  action: RuleAction
  rule: string
}

type RuleLists = Partial<Record<RuleAction, string[]>>

/** Tools a rule for one of them is about. Whoever forbids editing does not mean only `edit`. */
const RULE_GROUPS: Readonly<Record<string, readonly string[]>> = {
  edit: ['edit', 'write', 'patchFile'],
  write: ['edit', 'write', 'patchFile'],
  patchFile: ['edit', 'write', 'patchFile'],
  read: ['read', 'grep', 'glob'],
}
const FILE_TOOLS = new Set(['read', 'grep', 'glob', 'edit', 'write', 'patchFile'])
const AGENT_TOOLS = new Set(['spawnAgent', 'runAgents', 'startTeam'])
/** Questions to the user, which no rule can answer. */
const USER_DECISIONS = new Set(['exitPlanMode', 'enterPlanMode', 'askUserQuestion'])

/** Rules a repository shares, from its top folder. */
export const PROJECT_RULES_FILE = '.gambit/permissions.json'
/** Commands a repository runs at certain points. */
export const PROJECT_HOOKS_FILE = '.gambit/hooks.json'

export function getProjectRulesPath(root: string): string {
  return path.join(findProjectRoot(root), PROJECT_RULES_FILE)
}

export function getUserRulesPath(): string {
  return path.join(getUserGambitDirectory(), 'permission-rules.json')
}

/** Why a rule cannot be used, or null. */
export function explainInvalidRule(text: string): string | null {
  const [, argument] = /^[^()]+\((.*)\)$/s.exec(text.trim()) ?? []
  if (!text.trim() || (/[()]/.test(text) && argument === undefined)) return 'is not of the form Tool or Tool(limit)'
  if (argument === undefined || argument.trim() === '*') return null
  const { toolIds } = splitRule(text)
  if (toolIds.includes('webFetch')) {
    return parseSitePattern(argument) ? null : 'needs the name of a site in parentheses, such as docs.python.org or *.python.org'
  }
  return toolIds.every((id) => id === 'bash' || FILE_TOOLS.has(id) || AGENT_TOOLS.has(id) || ['sendMessage', 'teamTasks', 'messageTeam'].includes(id))
    ? null
    : 'has a limit in parentheses, which only commands, files, agents and WebFetch support'
}

function splitRule(text: string): { toolIds: readonly string[]; argument?: string } {
  const [, name = text.trim(), argument] = /^([^()]+)\((.*)\)$/s.exec(text.trim()) ?? []
  const { toolIds } = parseToolRule(name)
  const limit = argument?.trim()
  return { toolIds: toolIds.flatMap((id) => RULE_GROUPS[id] ?? [id]), argument: limit && limit !== '*' ? limit : undefined }
}

/** The ids a call goes by. The generic MCP caller also counts as the tool it calls. */
export function getCallIds(toolId: string, input: Record<string, unknown>): string[] {
  const id = canonicalToolId(toolId)
  const { serverName, toolName } = input
  return typeof serverName === 'string' && !id.startsWith('mcp__')
    ? [id, `mcp__${toMcpName(serverName)}__${typeof toolName === 'string' ? toMcpName(toolName) : ''}`]
    : [id]
}

function toMcpName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, '_')
}

/** Files a call names, as written. */
function getCallPaths(toolId: string, input: Record<string, unknown>): string[] {
  if (toolId === 'patchFile') {
    return listPatchTargets(typeof input.patch === 'string' ? input.patch : '', typeof input.path === 'string' ? input.path : undefined)
  }
  return typeof input.path === 'string' && input.path.trim() ? [input.path.trim()] : ['.']
}

/** Null when the address is wrong, which keeps the call from loading anything. */
function getCallUrl(input: Record<string, unknown>): URL | null {
  try {
    return parseWebUrl(String(input.url))
  } catch {
    return null
  }
}

/**
 * A pattern without a slash matches the name in any folder, like in a
 * `.gitignore`. Others start at the project, `~/` or the root of the disk.
 */
export function matchesPath(pattern: string, target: string): boolean {
  const root = getActiveWorkspaceRoot()
  const absolute = path.resolve(root, target)
  const candidates = new Set([absolute])
  try {
    // A link to a forbidden file is that file.
    candidates.add(realpathSync(absolute))
  } catch {
    // Does not exist yet.
  }
  const roots = new Set([root])
  try {
    roots.add(realpathSync(root))
  } catch {
    // Keep the root as given.
  }
  const fold = (text: string) => (process.platform === 'linux' ? text : text.toLowerCase())
  const toPosix = (text: string) => fold(text.replaceAll('\\', '/'))
  const expanded = toPosix(pattern.startsWith('~/') ? path.join(homedir(), pattern.slice(2)) : pattern.replace(/^\.\//, ''))
  const isAbsolute = path.isAbsolute(expanded)
  /** A slash other than at the end ties the pattern to the project's top folder. */
  const isAnchored = isAbsolute || pattern.replace(/\/$/, '').includes('/')
  const base = expanded.replace(/\/(?:\*\*)?$/, '')
  const globs = [base, `${base}/**`].map((glob) => new Bun.Glob(isAnchored ? glob : `**/${glob}`))
  return [...candidates].some((candidate) => (isAbsolute ? [toPosix(candidate)] : [...roots].map((from) => toPosix(path.relative(from, candidate))))
    // Outside the project, only names and absolute paths can match.
    .some((name) => (isAbsolute || !isAnchored || !name.startsWith('../')) && globs.some((glob) => glob.match(name))))
}

function matchesRule(text: string, action: RuleAction, toolId: string, input: Record<string, unknown>): boolean {
  const { toolIds, argument } = splitRule(text)
  const ids = getCallIds(toolId, input)
  const id = ids[0]!
  const restricts = action !== 'allow'
  // A command of a slash command is one all the same.
  const commands = id === 'bash'
    ? [input.command]
    : id === 'slashCommand' && restricts && toolIds.includes('bash') ? (Array.isArray(input.shellDirectives) ? input.shellDirectives : []) : null
  if (commands && toolIds.includes('bash')) {
    if (!argument) return commands.length > 0
    return commands.some((command) => typeof command === 'string'
      && (restricts ? mayRunCommand(argument, command) : isCommandCovered(argument, command)))
  }
  if (!ids.some((candidate) => toolRuleMatches({ toolIds }, candidate))) return false
  if (!argument) return true
  if (id === 'webFetch') {
    const url = getCallUrl(input)
    return url !== null && matchesSite(argument, url, restricts)
  }
  if (FILE_TOOLS.has(id)) {
    const paths = getCallPaths(id, input)
    const matches = (target: string) => matchesPath(argument, target)
    return restricts ? paths.some(matches) : paths.length > 0 && paths.every(matches)
  }
  if (AGENT_TOOLS.has(id)) {
    const several = input.agents ?? input.members
    const agents = Array.isArray(several) ? several as Array<{ role?: unknown }> : [input]
    const matches = ({ role }: { role?: unknown }) => String(role ?? 'default') === argument
    return restricts ? agents.some(matches) : agents.length > 0 && agents.every(matches)
  }
  return false
}

/** Whether a rule's text is about a call, when in doubt yes. */
export function mayConcernCall(rule: string, toolId: string, input: unknown): boolean {
  return matchesRule(rule, 'deny', toolId, isRecord(input) ? input : {})
}

/** Questions to the user are for the user to answer. */
export function isUserDecision(toolId: string): boolean {
  return USER_DECISIONS.has(canonicalToolId(toolId))
}

/** What the rules say about a call: deny before ask before allow, or null when none applies. */
export function evaluateRules(rules: readonly PermissionRule[], toolId: string, input: unknown): RuleDecision | null {
  if (isUserDecision(toolId)) return null
  const args = isRecord(input) ? input : {}
  const id = canonicalToolId(toolId)
  const changesRules = RULE_GROUPS.edit!.includes(id) && getCallPaths(id, args).some((target) =>
    [PROJECT_RULES_FILE, PROJECT_HOOKS_FILE].some((file) => matchesPath(file, target)))
  for (const action of RULE_ACTIONS) {
    // The agent must not quietly loosen its own rules.
    if (action === 'ask' && changesRules) return { action, rule: 'changes to permission rules and hooks' }
    const rule = rules.find((candidate) => candidate.action === action && matchesRule(candidate.text, action, toolId, args))
    if (rule) return { action, rule: rule.text }
  }
  return null
}

/** Whether a rule keeps a file from being read, so that searches leave it out as well. */
export function createReadFilter(rules: readonly PermissionRule[]): ((target: string) => boolean) | null {
  const denied = rules.filter(({ action, text }) => {
    const { toolIds, argument } = splitRule(text)
    return action === 'deny' && argument !== undefined && toolIds.includes('read')
  })
  if (denied.length === 0) return null
  const known = new Map<string, boolean>()
  return (target) => {
    const hidden = known.get(target) ?? denied.some(({ text }) => matchesPath(splitRule(text).argument!, target))
    known.set(target, hidden)
    return !hidden
  }
}

/** The rule "always allow" would add for a call, or null when none is safe to offer. */
export function suggestRule(toolId: string, input: unknown): string | null {
  const args = isRecord(input) ? input : {}
  const [id = '', mcpId] = getCallIds(toolId, args)
  if (USER_DECISIONS.has(id) || id === 'slashCommand') return null
  if (id === 'bash') {
    const command = typeof args.command === 'string' ? suggestCommandRule(args.command) : null
    return command && `Bash(${command})`
  }
  if (RULE_GROUPS.edit!.includes(id)) return 'Edit'
  if (AGENT_TOOLS.has(id)) return 'Agent'
  if (id === 'webSearch') return 'WebSearch'
  if (id === 'webFetch') {
    const url = getCallUrl(args)
    const site = url && getSite(url)
    return site && parseSitePattern(site) ? `WebFetch(${site})` : null
  }
  if (id === 'call-mcp-tool' && mcpId) return mcpId
  return id.startsWith('mcp__') || ['workflow', 'sendMessage', 'writeMemory'].includes(id) ? id : null
}

function parseLists(value: unknown): RuleLists {
  if (!isRecord(value)) return {}
  return Object.fromEntries(RULE_ACTIONS.map((action) => {
    const entries = value[action]
    return [action, Array.isArray(entries) ? entries.filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim())) : []]
  }))
}

function toRules(lists: RuleLists, source: RuleSource): PermissionRule[] {
  return RULE_ACTIONS.flatMap((action) => (lists[action] ?? []).map((text) => ({ action, text: text.trim(), source })))
}

/** Null when the file does not exist. Throws when it cannot be understood. */
async function readRulesFile(filePath: string): Promise<Record<string, unknown> | null> {
  const file = Bun.file(filePath)
  if (!(await file.exists())) return null
  const parsed: unknown = await file.json()
  if (!isRecord(parsed)) throw new Error('it is not a JSON object')
  return parsed
}

export class PermissionRuleStore {
  private readonly warned = new Set<string>()

  constructor(
    private readonly root: string,
    /** The project's own allow rules count only when the user trusts it. */
    private readonly trusted: boolean,
  ) {}

  /** Read every time, so that an edit applies to the next call. */
  async load(): Promise<PermissionRule[]> {
    const project = findProjectRoot(this.root)
    const [user, shared] = await Promise.all([this.read(getUserRulesPath()), this.read(getProjectRulesPath(this.root))])
    const projects = isRecord(user?.projects) ? user.projects : {}
    const here = Object.entries(projects).filter(([folder]) => isSameProject(folder, project))
    const rules = [
      ...toRules(parseLists(user?.everywhere), 'everywhere'),
      ...here.flatMap(([, lists]) => toRules(parseLists(lists), 'here')),
      ...toRules(parseLists(shared), 'project').filter(({ action }) => this.trusted || action !== 'allow'),
    ]
    return rules.filter(({ text, action }) => {
      const problem = explainInvalidRule(text)
      if (problem) this.warnOnce(`Permission rule "${text}" (${action}) has no effect: it ${problem}.`)
      return !problem
    })
  }

  private async read(filePath: string): Promise<Record<string, unknown> | null> {
    try {
      return await readRulesFile(filePath)
    } catch (error) {
      // Going on without the rules could allow what they forbid.
      throw new Error(`Could not read the permission rules in ${filePath}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private warnOnce(message: string): void {
    if (this.warned.has(message)) return
    this.warned.add(message)
    reportWarning(message)
  }

  async add(action: RuleAction, text: string, source: Exclude<RuleSource, 'project'> = 'here'): Promise<void> {
    const problem = explainInvalidRule(text)
    if (problem) throw new Error(`"${text}" ${problem}.`)
    await this.update(source, (lists) => {
      const others = Object.fromEntries(RULE_ACTIONS.map((key) => [key, (lists[key] ?? []).filter((entry) => entry !== text)]))
      return { ...others, [action]: [...others[action]!, text] }
    })
  }

  /** Remove a rule of the user's. False when there is none like it. */
  async remove(text: string): Promise<boolean> {
    let found = false
    for (const source of ['here', 'everywhere'] as const) {
      await this.update(source, (lists) => Object.fromEntries(RULE_ACTIONS.map((action) => {
        const kept = (lists[action] ?? []).filter((entry) => entry !== text)
        found ||= kept.length < (lists[action]?.length ?? 0)
        return [action, kept]
      })))
    }
    return found
  }

  private async update(source: Exclude<RuleSource, 'project'>, change: (lists: RuleLists) => RuleLists): Promise<void> {
    const filePath = getUserRulesPath()
    await mkdir(path.dirname(filePath), { recursive: true })
    await withFileLock(filePath, async () => {
      const content = await this.read(filePath) ?? {}
      const projects = isRecord(content.projects) ? { ...content.projects } : {}
      if (source === 'everywhere') {
        content.everywhere = change(parseLists(content.everywhere))
      } else {
        const project = findProjectRoot(this.root)
        const key = Object.keys(projects).find((folder) => isSameProject(folder, project)) ?? project
        projects[key] = change(parseLists(projects[key]))
        content.projects = projects
      }
      await Bun.write(filePath, `${JSON.stringify(content, null, 2)}\n`)
    })
  }
}
