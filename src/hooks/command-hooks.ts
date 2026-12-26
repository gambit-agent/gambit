import path from 'node:path'

import { describeError, reportWarning } from '../lib/diagnostics'
import { mayConcernCall } from '../permissions/user-rules'
import { isRecord } from '../session/jsonl'
import { type CommandHook, getHookToolName, type HookEventName, matchesSubject, matchesTool } from './hook-config'
import { type HookProcessResult, runHookProcess } from './run-hook'

const MAX_TEXT_CHARS = 10_000

export interface HookCall {
  /** What a matcher is compared with, for events that are not about a tool. */
  subject?: string
  tool?: { id: string; input: unknown }
  /** What the hooks are told, besides what they are always told. */
  data?: Record<string, unknown>
  /** The agent it happens in; absent for the conversation itself. */
  agent?: { id?: string; type?: string }
  cwd?: string
  signal?: AbortSignal
}

/** What all hooks for something said together. */
export interface HookOutcome {
  /** Why it must not go ahead. For Stop: what is still to be done. */
  blocked?: string
  permission?: 'ask' | 'allow'
  permissionReason?: string
  updatedInput?: Record<string, unknown>
  /** Notes for the model. */
  context: string[]
  /** Finish, whatever other hooks still want done. */
  isFinal?: boolean
}

export interface CommandHooksOptions {
  root: string
  /** Facts about the session that every hook is told. */
  describeSession?: () => Record<string, unknown>
}

function clip(text: string): string {
  return text.length <= MAX_TEXT_CHARS ? text : `${text.slice(0, MAX_TEXT_CHARS)}\n[cut off after ${MAX_TEXT_CHARS} characters]`
}

function readText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? clip(value.trim()) : undefined
}

/** Names of the same arguments in Claude Code. */
const INPUT_ALIASES = [['path', 'file_path'], ['oldString', 'old_string'], ['newString', 'new_string']] as const

/** The arguments of a call, also under the names hooks for Claude Code look for. */
function toHookInput(input: Record<string, unknown>): Record<string, unknown> {
  const aliases = INPUT_ALIASES.filter(([name, alias]) => name in input && !(alias in input))
  return { ...input, ...Object.fromEntries(aliases.map(([name, alias]) => [alias, input[name]])) }
}

/** The reverse, for arguments a hook has changed under either name. */
function fromHookInput(updated: Record<string, unknown>, input: Record<string, unknown>): Record<string, unknown> {
  const result = { ...updated }
  for (const [name, alias] of INPUT_ALIASES) {
    if (!(name in input) || alias in input || !(alias in result)) continue
    if (result[alias] !== input[name]) result[name] = result[alias]
    delete result[alias]
  }
  return result
}

function parseJson(stdout: string): Record<string, unknown> | null {
  if (!stdout.startsWith('{')) return null
  try {
    const value: unknown = JSON.parse(stdout)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

/** Events whose plain output is meant for the model. */
const TEXT_IS_CONTEXT: ReadonlySet<HookEventName> = new Set(['SessionStart', 'UserPromptSubmit'])
/** What already happened cannot be blocked: the reason is a note about it. */
const CANNOT_BLOCK: ReadonlySet<HookEventName> = new Set(['SessionStart', 'PostToolUse', 'PostToolUseFailure', 'Notification', 'SubagentStart'])
const CAN_FINISH: ReadonlySet<HookEventName> = new Set(['Stop', 'SubagentStop'])

/** Interpreters answer 2, a hook's "no", when the script is not there. */
function isMissingScript(event: HookEventName, { exitCode, stdout, stderr }: HookProcessResult): boolean {
  return exitCode === 2 && event !== 'PreToolUse' && !stdout && /No such file|can't open/i.test(stderr)
}

/** What the output of one hook means. */
export function readHookResult(event: HookEventName, { exitCode, stdout, stderr }: Pick<HookProcessResult, 'exitCode' | 'stdout' | 'stderr'>): HookOutcome {
  const json = parseJson(stdout)
  const specific = isRecord(json?.hookSpecificOutput) ? json.hookSpecificOutput : {}
  const outcome: HookOutcome = { context: [] }
  const context = readText(specific.additionalContext) ?? readText(json?.additionalContext)
    ?? (exitCode === 0 && !json && TEXT_IS_CONTEXT.has(event) ? readText(stdout) : undefined)
  if (context) outcome.context.push(context)
  if (isRecord(specific.updatedInput)) outcome.updatedInput = specific.updatedInput

  const permission = event === 'PreToolUse' ? specific.permissionDecision : undefined
  const permissionReason = readText(specific.permissionDecisionReason)
  if (permission === 'ask' || permission === 'allow') Object.assign(outcome, { permission, permissionReason })
  const reason = permissionReason ?? readText(json?.reason)
  if (json?.continue === false && CAN_FINISH.has(event)) outcome.isFinal = true
  const isBlocked = exitCode === 2 || json?.decision === 'block' || permission === 'deny' || (json?.continue === false && event === 'UserPromptSubmit')
  if (isBlocked) {
    const why = reason ?? readText(json?.stopReason) ?? readText(stderr) ?? 'The hook gave no reason.'
    if (CANNOT_BLOCK.has(event)) outcome.context.push(why)
    else outcome.blocked = why
  }
  return outcome
}

function combine(outcomes: readonly HookOutcome[]): HookOutcome {
  const blocked = outcomes.flatMap((outcome) => outcome.blocked ?? [])
  // Asking is stricter than allowing.
  const ruling = outcomes.find(({ permission }) => permission === 'ask') ?? outcomes.find(({ permission }) => permission === 'allow')
  return {
    blocked: blocked.length > 0 ? blocked.join('\n\n') : undefined,
    permission: ruling?.permission,
    permissionReason: ruling?.permissionReason,
    updatedInput: outcomes.findLast(({ updatedInput }) => updatedInput)?.updatedInput,
    context: outcomes.flatMap(({ context }) => context),
    isFinal: outcomes.some(({ isFinal }) => isFinal),
  }
}

export class CommandHooks {
  constructor(private readonly hooks: readonly CommandHook[], private readonly options: CommandHooksOptions) {}

  list(): readonly CommandHook[] {
    return this.hooks
  }

  has(event: HookEventName): boolean {
    return this.hooks.some((hook) => hook.event === event)
  }

  /** Runs every hook for something at once. Only an abort throws. */
  async run(event: HookEventName, call: HookCall = {}): Promise<HookOutcome> {
    const { subject = '', tool, data, agent, signal } = call
    const hooks = this.hooks.filter((hook) => hook.event === event && (tool
      ? matchesTool(hook.matcher, tool.id, tool.input) && (!hook.condition || mayConcernCall(hook.condition, tool.id, tool.input))
      : matchesSubject(hook.matcher, subject)))
    if (hooks.length === 0) return { context: [] }

    const cwd = call.cwd ?? this.options.root
    const toolInput = isRecord(tool?.input) ? tool.input : {}
    const input = {
      ...this.options.describeSession?.(),
      cwd,
      hook_event_name: event,
      ...(agent ? { agent_id: agent.id, agent_type: agent.type } : {}),
      ...(tool ? { tool_name: getHookToolName(tool.id), gambit_tool: tool.id, tool_input: toHookInput(toolInput) } : {}),
      ...data,
    }
    const outcomes = await Promise.all(hooks.map(async (hook): Promise<HookOutcome> => {
      const running = this.runOne(hook, input, { cwd, projectDirectory: this.options.root, signal: hook.isAsync ? undefined : signal })
      if (!hook.isAsync) return running
      void running.catch(() => undefined)
      return { context: [] }
    }))
    const outcome = combine(outcomes)
    return outcome.updatedInput ? { ...outcome, updatedInput: fromHookInput(outcome.updatedInput, toolInput) } : outcome
  }

  private async runOne(hook: CommandHook, input: unknown, options: Parameters<typeof runHookProcess>[2]): Promise<HookOutcome> {
    const name = `The ${hook.event} hook "${hook.command.length > 80 ? `${hook.command.slice(0, 79)}…` : hook.command}" from ${path.basename(path.dirname(hook.source))}/${path.basename(hook.source)}`
    let problem: string
    try {
      const result = await runHookProcess(hook, input, options)
      const json = parseJson(result.stdout)
      const message = readText(json?.systemMessage)
      if (message) reportWarning(message)
      if (!result.timedOut && !isMissingScript(hook.event, result) && (result.exitCode === 0 || result.exitCode === 2 || json)) return readHookResult(hook.event, result)
      problem = result.timedOut
        ? `was stopped after ${hook.timeoutMs / 1_000} seconds`
        : `failed with exit code ${result.exitCode}${result.stderr ? `: ${clip(result.stderr).split('\n')[0]}` : ''}`
    } catch (error) {
      if (options.signal?.aborted) throw error
      problem = `could not be started: ${describeError(error)}`
    }
    if (hook.blocksOnFailure && !CANNOT_BLOCK.has(hook.event)) return { blocked: `${name} ${problem}.`, context: [] }
    reportWarning(`${name} ${problem}. It was passed over.`)
    return { context: [] }
  }
}

/** Notes from hooks, marked so that they are not taken for the user's or a tool's own words. */
export function formatHookContext(context: readonly string[]): string {
  return context.length > 0 ? `<hook_context>\n${context.join('\n\n')}\n</hook_context>` : ''
}

/** Hooks that never have enough must not keep the model working forever. */
const MAX_SENT_BACK = 8

/** What a Stop or SubagentStop hook still wants done, as said to the model, or null to finish. */
export function getUnfinishedWork(outcome: HookOutcome | undefined, sentBack: number): string | null {
  if (!outcome || outcome.isFinal) return null
  const wanted = [outcome.blocked, ...outcome.context].filter(Boolean).join('\n\n')
  if (!wanted) return null
  if (sentBack >= MAX_SENT_BACK) {
    reportWarning(`A hook wanted more work ${MAX_SENT_BACK} times in a row. Stopped anyway.`)
    return null
  }
  return `A hook of the user says that this is not finished:\n\n${wanted}`
}
