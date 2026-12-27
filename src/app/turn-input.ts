import { formatAgentList } from '../agents/agent-definitions'
import { loadCustomAgents } from '../agents/agent-files'
import { prepareSwarmInput } from '../agents/swarm'
import type { RunConversationTurnOptions } from '../conversation/conversation-runner'
import type { ConversationMessage, ConversationTurnRecord, SessionRunTag } from '../conversation/conversation-types'
import {
  buildGoalRunPrompt,
  clearConversationGoal,
  getConversationGoal,
  parseGoalCommand,
  setConversationGoal,
} from '../conversation/goal'
import { appendRuntimeNotice } from '../conversation/turn-finalization'
import { formatHookContext, getUnfinishedWork } from '../hooks/command-hooks'
import { formatHookList } from '../hooks/hook-list'
import { describeError, reportWarning } from '../lib/diagnostics'
import { generateId } from '../lib/id'
import type { ImageAttachment } from '../lib/image-attachments'
import { executePromptTemplate } from '../lib/promptTemplates'
import { formatSlashCommandMessage } from '../lib/slash-command-format'
import {
  executeSlashCommand,
  loadSlashCommands,
  SlashCommandNotFoundError,
  type SlashCommandExecution,
} from '../lib/slashCommands'
import { activateSkill } from '../lib/skills'
import { getMemoryDirectory } from '../memory/memory-paths'
import { formatMemoryLine } from '../memory/memory-prompt'
import { describeAgentMentions } from '../repl/agent-mentions'
import { PROJECT_RULES_FILE, RULE_ACTIONS, type RuleAction, type RuleSource } from '../permissions/user-rules'
import { expandFileMentions } from '../repl/file-mentions'
import { formatUnknownSlashCommandMessage } from '../repl/help'
import { routeInput } from '../repl/input-router'
import { describeRunningTask, getRunningTasks } from '../tasks/running-tasks'
import { describeTeam } from '../teams/team'
import { explainForbiddenCommand, prepareLoopInput } from '../loops/loop-command'
import type { LoopRun } from '../loops/loop-runner'
import { prepareTeamInput } from '../teams/team-command'
import { prepareReviewInput } from '../review/review-command'
import type { ReviewPlan } from '../review/review-types'
import { buildVerificationHiddenContext } from '../review/review-report'
import { verifyFixedReviewIfNeeded } from '../review/review-verification-flow'
import {
  clearWorkflowMessages,
  findLatestWorkflowScript,
  formatWorkflowCommandHelp,
  parseWorkflowCommand,
} from '../workflows/workflow-command'
import { buildWorkflowEditPrompt, buildWorkflowRunPrompt } from '../workflows/workflow-prompt'
import type { AppRuntime } from './bootstrap'
import { describeContext } from './context-report'
import { runCostCommand } from './cost-report'
import type { ContextBreakdown } from '../conversation/context-breakdown'

/** Tools that need what only the interactive TUI has: a user to ask, and a process that stays. */
export const INTERACTIVE_ONLY_TOOL_IDS = ['askUserQuestion', 'schedule'] as const

export interface PreparedRunInput {
  kind: 'run'
  prompt: string
  hiddenContext?: string
  swarm?: boolean
  review?: ReviewPlan
  sessionRun?: SessionRunTag
  /** Set when the prompt came from a custom slash command. */
  command?: { command: string; arguments: string }
  toolLimit?: RunConversationTurnOptions['toolLimit']
  /** Continue from what the conversation already holds; there is no new user message. */
  continuation?: boolean
  /** Who sent the prompt, when the user did not. */
  sentBy?: string
}

/** Runs a turn because background agents reported back. */
export const AGENT_REPORT_TURN: PreparedRunInput = { kind: 'run', prompt: '', continuation: true }

export interface PreparedLocalInput {
  kind: 'local'
  output: string
  isError?: boolean
  /**
   * How an interactive front end should show `output`. By default errors are a
   * dismissible notice and everything else joins the transcript.
   * - `recorded`: already in the transcript, show nothing more.
   * - `transcript`: belongs in the transcript even though it is an error.
   */
  delivery?: 'recorded' | 'transcript'
  /** For front ends that can draw more than text. */
  contextBreakdown?: ContextBreakdown
}

export type PreparedTurnInput = PreparedRunInput | PreparedLocalInput

/**
 * Turn submitted text into either a finished local result or a turn to run.
 * Shared by the TUI, headless mode and ACP so a command behaves identically in
 * all of them; each front end only handles commands it owns (pickers, panels).
 */
export async function prepareTurnInput(
  runtime: AppRuntime,
  input: string,
  model: { modelId?: string; apiKey?: string; providerSlug?: string | null; signal?: AbortSignal; isFromAgent?: boolean } = {},
): Promise<PreparedTurnInput> {
  const routed = routeInput(input)

  let agentContext: string | undefined
  if (routed.kind === 'prompt' || ('channel' in routed && routed.channel === 'template')) {
    const [expansion, mentions] = await Promise.all([
      expandFileMentions(input),
      describeAgentMentions(runtime, input),
    ])
    agentContext = mentions
    if (expansion.files.length > 0) {
      return { kind: 'run', prompt: expansion.content, hiddenContext: agentContext }
    }
  }

  if (routed.kind === 'prompt') {
    return routed.value
      ? { kind: 'run', prompt: routed.value, hiddenContext: agentContext }
      : { kind: 'local', output: '' }
  }

  if (routed.channel === 'shell') {
    if (!routed.argument) {
      return { kind: 'local', output: 'Usage: !<command>', isError: true }
    }
    await pushConversationMessage(runtime, 'user', routed.raw)
    const result = await runtime.runShellCommand(routed.argument, { background: false })
    await pushConversationMessage(runtime, 'assistant', result.output)
    return { kind: 'local', output: result.output, delivery: 'recorded' }
  }

  if (routed.channel === 'memory') {
    if (!routed.argument) {
      return { kind: 'local', output: 'Usage: # <memory entry>', isError: true }
    }
    await pushConversationMessage(runtime, 'user', routed.raw)
    const confirmation = await runtime.saveMemoryEntry(routed.argument)
    await pushConversationMessage(runtime, 'system', confirmation)
    return { kind: 'local', output: confirmation, delivery: 'recorded' }
  }

  if (routed.kind === 'local-ui') {
    return {
      kind: 'local',
      output: `/${routed.name} is only available in the interactive TUI.`,
      isError: true,
    }
  }

  if (routed.channel === 'template') {
    const execution = await executePromptTemplate(routed.name, routed.argument)
    if (execution) {
      // Here `@name` was the template; only its arguments can mention agents.
      return {
        kind: 'run',
        prompt: execution.content,
        hiddenContext: agentContext && await describeAgentMentions(runtime, routed.argument),
      }
    }
    if (agentContext) return { kind: 'run', prompt: input.trim(), hiddenContext: agentContext }
    return {
      kind: 'local',
      output: `No prompt template or agent is named @${routed.name}. /agents lists the agents.`,
      isError: true,
    }
  }

  if (routed.channel !== 'slash') {
    return { kind: 'run', prompt: input.trim() }
  }

  if (routed.name === 'clear' || routed.name === 'reset') {
    await runtime.resetConversation()
    return { kind: 'local', output: 'Started a new conversation.' }
  }

  if (routed.name === 'compact') {
    const result = await runtime.conversationRunner.compact({
      ...model,
      focus: routed.argument || undefined,
      force: true,
    })
    return {
      kind: 'local',
      output: result.compacted
        ? `Compacted conversation: ${result.summarizedCount} older messages summarized (about ${result.originalTokens} -> ${result.compactedTokens} tokens).`
        : 'Nothing to compact: the conversation is still short.',
    }
  }

  if (routed.name === 'redo') {
    return { kind: 'local', output: await runtime.rewinder.redo() }
  }

  if (routed.name === 'fork') {
    const result = await runtime.forkConversation(routed.argument || undefined)
    return {
      kind: 'local',
      output: `Forked conversation -> ${result.conversationId.slice(0, 8)} (${result.messageCount} messages copied).`,
    }
  }

  if (routed.name === 'tree') {
    const tree = await runtime.getConversationTree()
    return { kind: 'local', output: `Conversation tree:\n\n${tree}` }
  }

  if (routed.name === 'goal') {
    return prepareGoalInput(runtime, routed.argument)
  }

  if (routed.name === 'swarm') return prepareSwarmInput(routed.argument)
  if (routed.name === 'team') return prepareTeamInput(routed.argument, routed.raw)
  if (routed.name === 'review') {
    // A user or project command called review keeps working and wins.
    const customCommands = await loadSlashCommands({ fresh: true }).catch(() => [])
    if (!customCommands.some((command) => command.id === routed.name)) {
      return prepareReviewInput(runtime, routed.argument, routed.raw)
    }
  }

  if (routed.name === 'loop') return prepareLoopInput(runtime, routed.argument, routed.raw)

  if (routed.name === 'workflow') {
    return prepareWorkflowInput(runtime, routed.argument)
  }

  if (routed.name === 'memory') {
    return prepareMemoryInput(runtime, routed.argument)
  }

  if (routed.name === 'agents') {
    return { kind: 'local', output: formatAgentList(await loadCustomAgents({ fresh: true })) }
  }

  if (routed.name === 'context') {
    const { output, breakdown } = await describeContext(runtime, model)
    return { kind: 'local', output, contextBreakdown: breakdown }
  }

  if (routed.name === 'cost') return { kind: 'local', ...await runCostCommand(runtime, routed.argument) }

  if (routed.name === 'hooks') return { kind: 'local', output: formatHookList(runtime.hookManager) }

  if (routed.name === 'permissions') {
    return preparePermissionsInput(runtime, routed.argument)
  }

  if (routed.name === 'skill') {
    const [skillName = '', ...taskParts] = routed.argument.split(/\s+/)
    const task = taskParts.join(' ').trim()
    if (!skillName) {
      return { kind: 'local', output: 'Usage: /skill <name> [prompt]', isError: true }
    }
    const activation = await activateSkill(skillName)
    const prompt = [
      `Use the installed skill "${activation.name}" for this task.`,
      '',
      task ? `User task: ${task}` : 'Acknowledge that the skill is ready to use.',
    ].join('\n')
    return {
      kind: 'run',
      prompt,
      hiddenContext: activation.content,
      toolLimit: buildToolLimit(`skill "${activation.name}"`, activation.allowedTools),
    }
  }

  let execution: SlashCommandExecution
  try {
    execution = await executeSlashCommand(routed.name, routed.argument, {
      // Checked on the text that runs: the file can change at any time.
      allowDisabledModelInvocation: !model.isFromAgent,
      allowShellDirectives: !model.isFromAgent,
    })
  } catch (error) {
    return {
      kind: 'local',
      output: error instanceof SlashCommandNotFoundError
        ? formatUnknownSlashCommandMessage(routed.name, await loadSlashCommands())
        : `Could not run /${routed.name}: ${describeError(error)}`,
      isError: true,
      delivery: 'transcript',
    }
  }

  const sessionID = runtime.conversationStore.getSnapshot().conversationId
  const command = { command: execution.command, arguments: execution.arguments }
  const prompt = await runtime.hookManager.runCommandBefore({
    ...command,
    sessionID,
    content: formatSlashCommandMessage(execution),
  })
  await runtime.hookManager.emit({ type: 'command.executed', sessionID, data: command })
  return { kind: 'run', prompt, command, toolLimit: buildToolLimit(execution.command, execution.allowedTools) }
}

/** Prepare a run of a loop. The user's prompt works as if typed; what the model wrote does not get to mention files. */
export async function prepareLoopRun(
  runtime: AppRuntime,
  run: LoopRun,
  model: Parameters<typeof prepareTurnInput>[2],
): Promise<PreparedTurnInput> {
  const isTyped = run.author === 'user' || run.prompt.startsWith('/')
  // The command can have changed since the model scheduled it.
  const forbidden = run.author === 'agent' && isTyped ? await explainForbiddenCommand(run.prompt) : null
  if (forbidden) return { kind: 'local', output: forbidden, isError: true, delivery: 'transcript' }
  const prepared: PreparedTurnInput = isTyped
    ? await prepareTurnInput(runtime, run.prompt, { ...model, isFromAgent: run.author === 'agent' })
    : { kind: 'run', prompt: run.prompt }
  if (prepared.kind === 'local') return prepared
  return { ...prepared, sentBy: run.label, hiddenContext: [run.context, prepared.hiddenContext].filter(Boolean).join('\n\n') }
}

/** Prepare a message for a turn that is already running. */
export async function prepareSteeringInput(
  runtime: Pick<AppRuntime, 'conversationStore' | 'taskRuntime' | 'hookManager'>,
  input: string,
): Promise<{ text: string; context?: string }> {
  const prepared = await expandSteeringInput(runtime, input)
  const { blocked, context: notes } = await runtime.hookManager.announce('UserPromptSubmit', {
    sessionID: runtime.conversationStore.conversationId,
    data: promptHookData(prepared.text, prepared.context),
  })
  // The model hears that there was something, or it would wonder why it was interrupted.
  if (blocked) return { text: `[A message of the user was held back by a hook: ${blocked}]` }
  return { ...prepared, context: [prepared.context, formatHookContext(notes)].filter(Boolean).join('\n\n') || undefined }
}

async function expandSteeringInput(
  runtime: Pick<AppRuntime, 'conversationStore' | 'taskRuntime'>,
  input: string,
): Promise<{ text: string; context?: string }> {
  const routed = routeInput(input)
  if (routed.kind === 'local' && routed.channel === 'template') {
    const template = await executePromptTemplate(routed.name, routed.argument)
    // Here `@name` was the template; only its arguments can mention agents.
    if (template) return { text: template.content, context: await describeAgentMentions(runtime, routed.argument) }
  }
  const [{ content }, context] = await Promise.all([expandFileMentions(input.trim()), describeAgentMentions(runtime, input)])
  return { text: content, context }
}

function buildToolLimit(source: string, allowedTools: readonly string[] | undefined): PreparedRunInput['toolLimit'] {
  return allowedTools?.length ? { source, allowedTools } : undefined
}

const PERMISSIONS_USAGE = 'Usage: /permissions, /permissions allow|ask|deny <rule> [everywhere], or /permissions remove <rule>. Examples: deny Bash(git push:*), allow Edit(docs/**), deny Read(.env*).'

async function preparePermissionsInput(runtime: AppRuntime, argument: string): Promise<PreparedTurnInput> {
  const { rules } = runtime.permissionEngine
  const [, action = '', rest = ''] = argument.trim().match(/^(\S+)\s*([\s\S]*)$/) ?? []
  if (!rules) return { kind: 'local', output: 'Permission rules are not available here.', isError: true }

  if (!action || action === 'list') {
    const all = await rules.load()
    const describe = (source: RuleSource, title: string): string[] => {
      const lines = all.filter((rule) => rule.source === source).map(({ action: does, text }) => `- ${does}: ${text}`)
      return lines.length > 0 ? ['', title, ...lines] : []
    }
    return {
      kind: 'local',
      output: [
        'Rules decide before the permission mode does: deny first, then ask, then allow.',
        ...describe('everywhere', 'Yours, in every project:'),
        ...describe('here', 'Yours, in this project:'),
        ...describe('project', `From this repository (${PROJECT_RULES_FILE}):`),
        ...(all.length === 0 ? ['', 'No rules yet.'] : []),
        ...(runtime.workspaceTrusted ? [] : ['', 'This folder is not trusted, so allow rules from the repository do not count.']),
        '',
        PERMISSIONS_USAGE,
      ].join('\n'),
    }
  }

  const everywhere = /\s+everywhere$/.test(rest)
  const rule = rest.replace(/\s+everywhere$/, '').trim()
  if (!rule) return { kind: 'local', output: PERMISSIONS_USAGE, isError: true }
  if (action === 'remove') {
    return await rules.remove(rule)
      ? { kind: 'local', output: `Removed the rule ${rule}.` }
      : { kind: 'local', output: `None of your rules is "${rule}". /permissions lists them; rules from the repository are in ${PROJECT_RULES_FILE}.`, isError: true }
  }
  if (!(RULE_ACTIONS as readonly string[]).includes(action)) return { kind: 'local', output: PERMISSIONS_USAGE, isError: true }
  try {
    await rules.add(action as RuleAction, rule, everywhere ? 'everywhere' : 'here')
  } catch (error) {
    return { kind: 'local', output: describeError(error), isError: true }
  }
  return { kind: 'local', output: `Added: ${action} ${rule} ${everywhere ? 'in every project' : 'in this project'}.` }
}

async function prepareMemoryInput(runtime: AppRuntime, argument: string): Promise<PreparedTurnInput> {
  const usage = 'Usage: /memory, or /memory forget <name>. Start a message with # to save one.'
  const [, action, name] = argument.match(/^(\S+)\s*([\s\S]*)$/) ?? []

  if (!action || action === 'list') {
    const records = await runtime.memoryStore.list()
    return {
      kind: 'local',
      output: records.length === 0
        ? `No memories saved yet. ${usage}`
        : [`Saved memories (${getMemoryDirectory()}):`, '', ...records.map(formatMemoryLine), '', usage].join('\n'),
    }
  }

  if (action !== 'forget' || !name) {
    return { kind: 'local', output: usage, isError: true }
  }

  const removed = await runtime.memoryStore.remove(name)
  return removed
    ? { kind: 'local', output: `Forgot memory: ${removed.name}` }
    : { kind: 'local', output: `No saved memory is named "${name}". Use /memory to list them.`, isError: true }
}

async function prepareGoalInput(
  runtime: AppRuntime,
  argument: string,
): Promise<PreparedTurnInput> {
  const command = parseGoalCommand(argument)
  const currentMessages = runtime.conversationStore.getSnapshot().messages

  if (command.action === 'show') {
    const goal = getConversationGoal(currentMessages)
    return { kind: 'local', output: goal ? `Current goal: ${goal}` : 'No goal is set. Use /goal <goal> to set one.' }
  }

  if (command.action === 'clear') {
    await runtime.conversationStore.replaceMessages(clearConversationGoal(currentMessages))
    return { kind: 'local', output: 'Cleared the conversation goal.' }
  }

  if (command.action === 'set') {
    if (!command.goal) {
      return { kind: 'local', output: 'Usage: /goal set <goal>', isError: true }
    }
    await runtime.conversationStore.replaceMessages(setConversationGoal(currentMessages, command.goal))
    const goal = getConversationGoal(runtime.conversationStore.getSnapshot().messages) ?? command.goal
    return { kind: 'local', output: `Goal saved: ${goal}` }
  }

  const goal = command.goal ?? getConversationGoal(currentMessages)
  if (!goal) {
    return { kind: 'local', output: 'No goal is set. Use /goal run <goal> or /goal <goal> first.', isError: true }
  }

  await runtime.conversationStore.replaceMessages(setConversationGoal(currentMessages, goal))
  return { kind: 'run', prompt: buildGoalRunPrompt(goal), sessionRun: { kind: 'goal', title: goal } }
}

async function prepareWorkflowInput(
  runtime: AppRuntime,
  argument: string,
): Promise<PreparedTurnInput> {
  const command = parseWorkflowCommand(argument)

  if (command.action === 'help') {
    return { kind: 'local', output: formatWorkflowCommandHelp() }
  }

  if (command.action === 'clear') {
    const result = clearWorkflowMessages(runtime.conversationStore.getSnapshot().messages)
    if (result.removedCount === 0) {
      return { kind: 'local', output: 'No workflow result messages found in this conversation.' }
    }
    await runtime.conversationStore.replaceMessages(result.messages)
    return {
      kind: 'local',
      output: `Cleared ${result.removedCount} workflow result message${result.removedCount === 1 ? '' : 's'}.`,
    }
  }

  if (command.action === 'stop') {
    return { kind: 'local', output: 'Active workflows run inside the current generation. Press Ctrl+C to abort the active workflow or model run.' }
  }

  if (command.action === 'edit') {
    if (!command.change) {
      return { kind: 'local', output: 'Usage: /workflow edit <change>', isError: true }
    }
    const previousScript = findLatestWorkflowScript(runtime.conversationStore.getSnapshot().messages)
    if (!previousScript) {
      return { kind: 'local', output: 'No previous workflow script found to edit.', isError: true }
    }
    return { kind: 'run', prompt: buildWorkflowEditPrompt(previousScript, command.change) }
  }

  if (!command.task) {
    return { kind: 'local', output: 'Usage: /workflow <task>', isError: true }
  }
  return { kind: 'run', prompt: buildWorkflowRunPrompt(command.task) }
}

async function pushConversationMessage(
  runtime: AppRuntime,
  role: 'assistant' | 'system' | 'user',
  content: string,
  extra: Pick<ConversationMessage, 'hidden' | 'metadata'> = {},
): Promise<void> {
  await runtime.conversationStore.pushMessage({
    id: generateId(),
    role,
    content,
    ...extra,
    timestamp: new Date().toISOString(),
  })
}

/** Conversations whose SessionStart hooks have run, by runtime. */
const startedSessions = new WeakMap<AppRuntime, string>()

/** What a UserPromptSubmit hook is told: the message and any hidden text sent with it. */
function promptHookData(prompt: string, hiddenContext?: string): Record<string, unknown> {
  return hiddenContext?.trim() ? { prompt, hidden_context: hiddenContext } : { prompt }
}

/** Runs the hooks for a new message. Returns what they add to it, and throws when one holds it back. */
async function runPromptHooks(runtime: AppRuntime, prompt: string, hiddenContext: string | undefined, signal?: AbortSignal): Promise<string> {
  const { hookManager, conversationStore } = runtime
  const { conversationId, messages } = conversationStore.getSnapshot()
  const context: string[] = []
  const lastSession = startedSessions.get(runtime)
  if (lastSession !== conversationId) {
    startedSessions.set(runtime, conversationId)
    const source = messages.some(({ role }) => role !== 'system') ? 'resume' : lastSession ? 'clear' : 'startup'
    context.push(...(await hookManager.announce('SessionStart', { subject: source, sessionID: conversationId, data: { source }, signal })).context)
  }
  const outcome = await hookManager.announce('UserPromptSubmit', { sessionID: conversationId, data: promptHookData(prompt, hiddenContext), signal })
  if (outcome.blocked) {
    const message = `A hook held this message back: ${outcome.blocked}`
    conversationStore.setError(message)
    throw new Error(message)
  }
  return formatHookContext([...context, ...outcome.context])
}

/** Runs the hooks for a finished turn. Returns what they still want done. */
async function runStopHooks(runtime: AppRuntime, turn: ConversationTurnRecord, sentBack: number, signal?: AbortSignal): Promise<string | null> {
  const { hookManager, conversationStore, taskRuntime } = runtime
  const { conversationId } = conversationStore
  // Checks such as test suites take a while; show that it is not over.
  const isChecking = hookManager.commands.has('Stop')
  if (isChecking) conversationStore.setStatus('running')
  try {
    const outcome = await hookManager.announce('Stop', {
      sessionID: conversationId,
      signal,
      data: {
        stop_hook_active: sentBack > 0,
        last_assistant_message: turn.assistantOutput ?? '',
        background_tasks: getRunningTasks(taskRuntime.getSnapshot().tasks, conversationId).map(({ id, kind, title }) => ({ id, type: kind, description: title })),
      },
    })
    return getUnfinishedWork(outcome, sentBack)
  } catch (error) {
    // Interrupted: the reply is there, only the checks were cut short.
    if (signal?.aborted) return null
    throw error
  } finally {
    if (isChecking) conversationStore.setStatus('idle')
  }
}

/** Record a prepared input in the conversation and run the model turn for it. */
export async function runPreparedTurn(
  runtime: AppRuntime,
  input: PreparedRunInput,
  options: Omit<RunConversationTurnOptions, 'userInput' | 'swarm' | 'review' | 'toolLimit'> & { attachments?: ImageAttachment[] },
): Promise<ConversationTurnRecord> {
  const { attachments, ...turnOptions } = options

  let turn: ConversationTurnRecord | undefined
  try {
    const hookContext = input.continuation ? '' : await runPromptHooks(runtime, input.prompt, input.hiddenContext, options.signal)

    if (input.hiddenContext?.trim()) {
      // Hidden user-role message (not system): system messages are hoisted into
      // the instructions, which busts the provider prompt cache.
      await pushConversationMessage(runtime, 'user', input.hiddenContext, { hidden: true })
    }

    if (!input.continuation) {
      const team = runtime.teamRunner.getTeam(runtime.conversationStore.getSnapshot().conversationId)
      await pushConversationMessage(runtime, 'user', input.prompt, {
        metadata: {
          attachments: attachments?.length ? attachments : undefined,
          sessionRun: input.sessionRun,
          sentBy: input.sentBy,
          turnContext: [team && describeTeam(team.getSnapshot()), await runtime.turnContext.describe(
            runtime.conversationStore.getSnapshot().conversationId,
            runtime.permissionEngine.getSnapshot().mode,
            getRunningTasks(
              runtime.taskRuntime.getSnapshot().tasks,
              runtime.conversationStore.getSnapshot().conversationId,
            ).map((task) => describeRunningTask(task)),
          ), hookContext].filter(Boolean).join('\n\n'),
        },
      })
    }

    turn = await runtime.conversationRunner.runTurn({
      ...turnOptions,
      userInput: input.prompt,
      swarm: input.swarm,
      review: input.review,
      toolLimit: input.toolLimit,
    })
    for (let sentBack = 0; !turn.interrupted; sentBack += 1) {
      const unfinished = await runStopHooks(runtime, turn, sentBack, options.signal)
      if (!unfinished) break
      await appendRuntimeNotice(runtime.conversationStore, unfinished, { agentReport: 'message', reportTitle: 'Stop hook' })
      turn = await runtime.conversationRunner.runTurn({ ...turnOptions, userInput: unfinished, toolLimit: input.toolLimit })
    }
    if (!turn.interrupted && !options.signal?.aborted) {
      // After `/review fix`, a fresh agent checks each fixed finding once.
      const verification = await verifyFixedReviewIfNeeded(runtime, turnOptions)
      if (verification) {
        await pushConversationMessage(runtime, 'user', buildVerificationHiddenContext(verification), { hidden: true })
        const reportTurn = await runtime.conversationRunner.runTurn({
          ...turnOptions,
          userInput: '',
          toolLimit: input.toolLimit,
        })
        if (!reportTurn.interrupted) turn = reportTurn
      }
    }
    return turn
  } finally {
    if (input.command) {
      // Fires however the turn ended so plugins can release what
      // `command.execute.before` set up. Observation only: the turn is over.
      try {
        await runtime.hookManager.runCommandAfter({
          ...input.command,
          sessionID: runtime.conversationStore.getSnapshot().conversationId,
          content: turn?.assistantOutput,
        })
      } catch (error) {
        reportWarning('A command.execute.after hook failed:', error)
      }
    }
  }
}
