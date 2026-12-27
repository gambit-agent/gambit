import type { ToolSet } from 'ai'

import { reportWarning } from '../lib/diagnostics'
import { createEnvironmentDescriber } from '../lib/environment-context'
import { generateId } from '../lib/id'
import { TurnContext } from '../lib/turn-context'
import { ConversationRunner } from '../conversation/conversation-runner'
import { createConversationStore, type ConversationStore } from '../conversation/conversation-store'
import type { ConversationMessage } from '../conversation/conversation-types'
import { AgentReports, formatJobReport, getJobTitle } from '../conversation/agent-reports'
import { FileHistory } from '../session/file-history'
import { UsageTracker } from '../session/usage-tracker'
import { Rewinder } from './rewind'
import { SteeringBridge } from '../conversation/steering'
import { appendRuntimeNotice } from '../conversation/turn-finalization'
import { resolveMaxDelegationDepth, setWorkspaceRoot, workspaceRoot } from '../config'
import { AgentRunner } from '../agents/agent-runner'
import type { AgentToolAccess } from '../agents/agent-access'
import { loadSessionAgent, type SessionAgent } from '../agents/session-agent'
import { MemoryStore } from '../memory/memory-store'
import { PermissionEngine, type PermissionRequestHandler } from '../permissions/permission-engine'
import type { PermissionMode } from '../permissions/permission-rules'
import { PermissionRuleStore } from '../permissions/user-rules'
import { isWorkspaceTrusted, listProjectPlugins } from '../permissions/workspace-trust'
import { QuestionEngine } from '../questions/question-engine'
import { HookManager } from '../hooks/plugin-hooks'
import { formatRuntimeNotice } from '../lib/messages'
import { formatTodos, getTodos } from '../lib/todos'
import { loadSystemPrompt } from '../lib/prompt'
import { AgentTaskRunner } from '../tasks/agent-task-runner'
import { ShellTaskRunner } from '../tasks/shell-task-runner'
import { describeRunningTask, getRunningTasks } from '../tasks/running-tasks'
import { TaskRuntime } from '../tasks/task-runtime'
import type { TaskRecord } from '../tasks/task-types'
import { describeTeam } from '../teams/team'
import { LoopRunner } from '../loops/loop-runner'
import { TeamRunner } from '../teams/team-runner'
import { getPlanFilePath, readPlan } from '../plans/plan-store'
import { MOVED_TO_BACKGROUND } from '../tools/builtins/command-tools'
import { createAiToolMap, createRuntimeToolSuite } from '../tools/index'
import { ToolRestriction } from '../tools/tool-restriction'
import type { ToolExecutionContext } from '../tools/tool-types'
import {
  getConversationSessionSummary,
  getLatestConversationSession,
  listProjectSessions,
  type ConversationSessionSummary,
} from '../session/conversation-sessions'
import { forkConversation as forkConversationImpl, buildConversationTree, type ForkResult } from '../session/conversation-fork'
import { prepareSteeringInput } from './turn-input'
import { migrateProjectGambitData } from '../session/migrate-project-data'
import { readUserConfig } from '../session/user-config'
import { applyTheme } from '../ui/theme'
import { primeProviderCredentials } from '../lib/provider-credentials'

export interface ConversationRuntimeServices {
  baseSystemPrompt: string
  systemMessage: ConversationMessage
  conversationStore: ConversationStore
  conversationRunner: ConversationRunner
  /**
   * Carries composer input into a turn that is already running. The REPL
   * registers its follow-up queue as the source; other front ends leave it
   * unconnected, which falls back to queueing until the turn ends.
   */
  steering: SteeringBridge
  /** Results of background agents the model has not seen yet. */
  agentReports: AgentReports
  teamRunner: TeamRunner
  /** Wakes the conversation at certain times. */
  loopRunner: LoopRunner
  /** What the model is told with each message; see `turn-context.ts`. */
  turnContext: TurnContext
  /** What conversations cost. */
  usage: UsageTracker
  /** What Gambit's own tools changed in this session. */
  fileHistory: FileHistory
  /** Takes the conversation and the files Gambit changed back to an earlier message. */
  rewinder: Rewinder
  memoryStore: MemoryStore
  resetConversation: () => Promise<string>
  resumeConversation: (conversationId: string) => Promise<ConversationSessionSummary>
  resumeLatestConversation: () => Promise<ConversationSessionSummary | null>
  listConversationSessions: () => Promise<ConversationSessionSummary[]>
  forkConversation: (atMessageId?: string) => Promise<ForkResult>
  getConversationTree: () => Promise<string>
  saveMemoryEntry: (content: string) => Promise<string>
}

export interface ToolRuntimeServices {
  permissionEngine: PermissionEngine
  questionEngine: QuestionEngine
  hookManager: HookManager
}

export interface BackgroundTaskRuntimeServices {
  taskRuntime: TaskRuntime
  shellTaskRunner: ShellTaskRunner
  agentTaskRunner: AgentTaskRunner
  runShellCommand: (command: string, options: { background: boolean }) => Promise<{
    taskId: string
    output: string
  }>
}

/**
 * Aggregated runtime context created once at startup and shared across the
 * React tree via `AppRuntimeProvider`. It remains flat for compatibility, but
 * its type is composed from focused runtime service groups.
 */
export interface AppRuntime
  extends ConversationRuntimeServices,
    ToolRuntimeServices,
    BackgroundTaskRuntimeServices {
  showThinking: boolean
  /** Whether the start screen moves. Over SSH every frame would have to be sent. */
  showAnimations: boolean
  /** Whether the user wants the sidebar. */
  showSidebar: boolean
  /** Whether the user trusted this folder; see `workspace-trust.ts`. */
  workspaceTrusted: boolean
  /** The agent the conversation runs as, from `--agent`. */
  sessionAgent: SessionAgent | null
}

export interface BootstrapAppRuntimeOptions {
  deferConversationInitialization?: boolean
  rootPath?: string
  permissionRequestHandler?: PermissionRequestHandler
  disabledToolIds?: readonly string[]
  /** Trust the workspace for this run only, without remembering it. */
  trustWorkspace?: boolean
  /** The process ends with the turn, so nothing can be reported after it. */
  endsWithTurn?: boolean
  /** Run the conversation as this agent. Bootstrapping fails when it does not exist. */
  agent?: string
}

function buildSystemMessage(content: string): ConversationMessage {
  return {
    id: generateId(),
    role: 'system',
    content,
    timestamp: new Date().toISOString(),
    hidden: true,
  }
}

function extractShellTaskId(output: string): string | null {
  const match = output.match(/(?:^|\n)task_id:\s*(\S+)/)
  return match?.[1] ?? null
}

/** What compaction must restate because the messages that said it are gone. */
async function describeSessionState(taskRuntime: TaskRuntime, teams: TeamRunner, store: ConversationStore): Promise<string> {
  const { conversationId, messages } = store.getSnapshot()
  const todos = getTodos(messages)
  const plan = await readPlan(conversationId)
  const running = getRunningTasks(taskRuntime.getSnapshot().tasks, conversationId)
  const team = teams.getTeam(conversationId)
  return [
    running.length > 0 && [
      'Background tasks still running (do not start them again; agents report to you when they finish):',
      ...running.map((task) => describeRunningTask(task)),
    ].join('\n'),
    team && describeTeam(team.getSnapshot()),
    todos.length > 0 && `Todo list, as last set with updateTodos:\n${formatTodos(todos)}`,
    plan?.trim() && `Plan for this conversation (${getPlanFilePath(conversationId)}):\n${plan.trim()}`,
  ].filter(Boolean).join('\n\n')
}

/** Permission modes by their names in Claude Code, which hooks look for. */
const HOOK_PERMISSION_MODES: Record<PermissionMode, string> = {
  Normal: 'default', Plan: 'plan', 'Accept-edits': 'acceptEdits', 'Auto-accept': 'bypassPermissions',
}

/** Runs Notification hooks when Gambit starts waiting for the user. */
function announcePrompts(hooks: HookManager, permissions: PermissionEngine, questions: QuestionEngine): void {
  const follow = (kind: string, getActive: () => { id: string; message: string } | null) => {
    let last: string | null = null
    return () => {
      const active = getActive()
      if (!active || active.id === last) return
      last = active.id
      void hooks.announce('Notification', {
        subject: kind, data: { notification_type: kind, title: 'Gambit', message: active.message },
      }).catch(() => undefined)
    }
  }
  permissions.subscribe(follow('permission_prompt', () => {
    const { activeRequest } = permissions.getSnapshot()
    return activeRequest && { id: activeRequest.id, message: `Gambit needs your permission: ${activeRequest.subject}` }
  }))
  questions.subscribe(follow('question', () => {
    const { activeRequest } = questions.getSnapshot()
    return activeRequest && { id: activeRequest.id, message: activeRequest.questions[0]?.question ?? 'Gambit has a question.' }
  }))
}

/**
 * Wire together all subsystems (store, runner, tasks, permissions, hooks)
 * and return an `AppRuntime` ready for the TUI to consume.
 */
export async function bootstrapAppRuntime(options: BootstrapAppRuntimeOptions = {}): Promise<AppRuntime> {
  // `config.workspaceRoot` is the single source of truth for the workspace;
  // path helpers and tools read it directly. Bind it here so an explicit root
  // cannot leave the runtime and its tools looking at different directories.
  if (options.rootPath) {
    setWorkspaceRoot(options.rootPath)
  }
  const runtimeRoot = workspaceRoot
  const sessionAgent = options.agent === undefined ? null : await loadSessionAgent(options.agent)
  const workspaceTrusted = options.trustWorkspace === true || await isWorkspaceTrusted(runtimeRoot)
  if (workspaceTrusted) {
    // Migration moves project files (memories, plans) into the user directory,
    // where they would apply to every project.
    try {
      await migrateProjectGambitData(runtimeRoot)
    } catch {
      // Migration is best-effort; never block startup.
    }
  }
  const baseSystemPrompt = await loadSystemPrompt()
  const systemMessage = buildSystemMessage(baseSystemPrompt)
  const userConfig = await readUserConfig().catch(() => null)
  if (userConfig?.theme) {
    try { applyTheme(userConfig.theme) } catch { /* non-fatal */ }
  }
  primeProviderCredentials(userConfig?.providers ?? {})
  const runtimeMaxDelegationDepth = resolveMaxDelegationDepth(userConfig?.maxDepth)

  const memoryStore = new MemoryStore(runtimeRoot)
  const permissionEngine = new PermissionEngine(
    options.permissionRequestHandler,
    new PermissionRuleStore(runtimeRoot, workspaceTrusted),
  )
  const questionEngine = new QuestionEngine()
  const taskRuntime = new TaskRuntime()
  const hookManager = await HookManager.load({
    root: runtimeRoot,
    includeProjectPlugins: workspaceTrusted,
    // A plugin may be the user's guard rail (e.g. blocking reads of .env), so
    // running without it must never be silent.
    onPluginError: ({ filePath, error }) =>
      reportWarning(filePath.endsWith('.json')
        ? `Not every hook in ${filePath} is active: ${error}.`
        : `Plugin ${filePath} failed to load and its hooks are NOT active: ${error}`),
    // The conversation does not exist yet, but no hook runs before it does.
    describeSession: () => ({
      session_id: conversationStore.conversationId,
      transcript_path: conversationStore.transcriptPath,
      permission_mode: HOOK_PERMISSION_MODES[permissionEngine.getSnapshot().mode],
    }),
  })
  if (!workspaceTrusted) {
    const skipped = await listProjectPlugins(runtimeRoot)
    if (skipped.length > 0) {
      reportWarning(
        `${skipped.length} project plugin or hook file(s) are NOT active because ${runtimeRoot} is not trusted. Open it in the interactive Gambit to trust it, or pass --trust with -p.`,
      )
    }
  }
  const shellTaskRunner = new ShellTaskRunner(taskRuntime)
  const usage = new UsageTracker(runtimeRoot, userConfig?.spendingLimit ?? null)
  const agentRunner = new AgentRunner(usage, hookManager)

  await permissionEngine.initialize()
  await taskRuntime.initialize()

  const { endsWithTurn } = options
  const fileHistory = new FileHistory()
  const createToolContext = (
    options: {
      allowedToolIds?: readonly string[]
      signal?: AbortSignal
      agentExecutionOptions?: ToolExecutionContext['agentExecutionOptions']
    } = {},
  ): Partial<ToolExecutionContext> => ({
    workspaceRoot: runtimeRoot,
    taskRuntime,
    permissionEngine,
    questionEngine,
    shellTaskRunner,
    memoryStore,
    hookManager,
    fileHistory,
    usage,
    signal: options.signal,
    endsWithTurn,
    agentExecutionOptions: options.agentExecutionOptions,
  })

  const createToolSuite = async (
    options: {
      includeSpawnAgent?: boolean
      discoverMCPServerTools?: boolean
    } = {},
  ) => {
    return createRuntimeToolSuite({
      includeSpawnAgent: options.includeSpawnAgent,
      discoverMCPServerTools: options.discoverMCPServerTools,
      workspaceRoot: runtimeRoot,
    })
  }

  const createChildTools = async (
    access: AgentToolAccess,
    agentExecutionOptions?: ToolExecutionContext['agentExecutionOptions'],
    sessionId?: string,
    signal?: AbortSignal,
    onInterrupt?: ToolExecutionContext['onInterrupt'],
  ): Promise<ToolSet> => {
    const { registry, executor } = await createToolSuite({ includeSpawnAgent: true, discoverMCPServerTools: access.usesMcp })
    return createAiToolMap(registry, executor, {
      ...createToolContext({ agentExecutionOptions, signal }),
      onInterrupt,
      workspaceRoot: agentExecutionOptions?.workspaceRoot ?? runtimeRoot,
      toolRestriction: new ToolRestriction({ parent: agentExecutionOptions?.toolRestriction }),
      sessionId,
      agentTaskRunner,
      isToolAllowed: access.isToolAllowed,
      disabledToolIds: options.disabledToolIds,
      loadOnDemand: true,
    })
  }

  const conversationStore = createConversationStore({ rootPath: runtimeRoot })
  const agentReports = new AgentReports()
  const reportJob = (task: TaskRecord, output: string): void => {
    // Work an agent started is reported to it while it is still there.
    const { startedBy } = task.metadata ?? {}
    const others = getRunningTasks(taskRuntime.getSnapshot().tasks, conversationStore.conversationId)
      .filter(({ id, kind }) => id !== task.id && kind !== 'loop')
    if (
      typeof startedBy === 'string'
      && agentTaskRunner.deliver(startedBy, formatRuntimeNotice(formatJobReport(task, output)))
    ) return
    if (task.sessionId !== conversationStore.conversationId) return
    const report = formatJobReport(task, output, others)
    void appendRuntimeNotice(conversationStore, report, {
      agentReport: task.error ? 'failed' : 'completed',
      reportTitle: getJobTitle(task),
    })
    agentReports.add(report)
  }
  taskRuntime.onJobEnd = reportJob
  announcePrompts(hookManager, permissionEngine, questionEngine)
  const agentTaskRunner = new AgentTaskRunner(taskRuntime, agentRunner, createChildTools, reportJob)
  const teamRunner = new TeamRunner({
    agents: agentTaskRunner,
    tasks: taskRuntime,
    hooks: hookManager,
    tellLead: (sessionId, kind, text, title) => {
      if (sessionId !== conversationStore.conversationId) return
      void appendRuntimeNotice(conversationStore, text, { agentReport: kind, reportTitle: title })
      agentReports.add(text)
    },
  })
  const loopRunner = new LoopRunner({
    tasks: taskRuntime,
    permissions: permissionEngine,
    hooks: hookManager,
    workspaceRoot: runtimeRoot,
    tell: (sessionId, title, text) => {
      if (sessionId !== conversationStore.conversationId) return
      void appendRuntimeNotice(conversationStore, `${title}\n\n${text}`, { agentReport: 'message', reportTitle: title })
    },
  })
  if (!options.deferConversationInitialization) {
    await conversationStore.initialize()
  }

  const steering = new SteeringBridge()
  const turnContext = new TurnContext(runtimeRoot)
  const conversationRunner = new ConversationRunner({
    store: conversationStore,
    baseSystemPrompt,
    steering,
    prepareSteering: (text) => prepareSteeringInput({ conversationStore, taskRuntime, hookManager }, text),
    agentReports,
    usage,
    sessionAgent,
    onTurnEnd: () => turnContext.remember(conversationStore.conversationId),
    maxDelegationDepth: runtimeMaxDelegationDepth,
    memoryStore,
    offersNextSteps: !endsWithTurn && (userConfig?.nextSteps ?? true),
    describeSessionState: () => describeSessionState(taskRuntime, teamRunner, conversationStore),
    describeEnvironment: createEnvironmentDescriber(runtimeRoot),
    createToolContext: (options) => ({
      ...createToolContext(options),
      agentTaskRunner,
      teamRunner,
      loopRunner,
      onInterrupt: steering.onInterrupt,
      sessionId: conversationStore.getSnapshot().conversationId,
    }),
    createToolSuite,
  })

  return {
    showThinking: userConfig?.showThinking ?? false,
    showAnimations: (userConfig?.animations ?? true) && !Bun.env.SSH_CONNECTION,
    showSidebar: userConfig?.sidebar ?? true,
    workspaceTrusted,
    sessionAgent,
    baseSystemPrompt,
    systemMessage,
    conversationStore,
    conversationRunner,
    steering,
    agentReports,
    turnContext,
    fileHistory,
    usage,
    rewinder: new Rewinder({
      store: conversationStore,
      runner: conversationRunner,
      tasks: taskRuntime,
      files: fileHistory,
      reports: agentReports,
      turnContext,
    }),
    memoryStore,
    permissionEngine,
    questionEngine,
    taskRuntime,
    hookManager,
    shellTaskRunner,
    agentTaskRunner,
    teamRunner,
    loopRunner,
    resetConversation: async () => {
      agentReports.startTurn()
      return conversationStore.startNewConversation()
    },
    resumeConversation: async (conversationId: string) => {
      const summary = await getConversationSessionSummary(conversationId, runtimeRoot)
      if (!summary) {
        throw new Error(`Saved conversation not found: ${conversationId}`)
      }
      agentReports.startTurn()
      await conversationStore.openConversation(summary.conversationId)
      return summary
    },
    resumeLatestConversation: async () => {
      const summary = await getLatestConversationSession(runtimeRoot)
      if (!summary) {
        return null
      }
      agentReports.startTurn()
      await conversationStore.openConversation(summary.conversationId)
      return summary
    },
    listConversationSessions: async () => {
      return listProjectSessions(runtimeRoot, { includeUnassigned: true })
    },
    forkConversation: async (atMessageId?: string) => {
      const sourceId = conversationStore.getSnapshot().conversationId
      const result = await forkConversationImpl(sourceId, { atMessageId, root: runtimeRoot })
      agentReports.startTurn()
      await conversationStore.openConversation(result.conversationId)
      return result
    },
    getConversationTree: async () => {
      return buildConversationTree(runtimeRoot)
    },
    runShellCommand: async (command: string, options: { background: boolean }) => {
      const { executor } = await createToolSuite({ includeSpawnAgent: false })
      const result = await executor.execute(
        'bash',
        { command, background: options.background },
        {
          ...createToolContext(),
          agentTaskRunner,
          onInterrupt: steering.onInterrupt,
          sessionId: conversationStore.getSnapshot().conversationId,
        },
      )
      const output = typeof result.output === 'string' ? result.output : JSON.stringify(result.output, null, 2)
      const moved = output.includes(`\nstatus: ${MOVED_TO_BACKGROUND}\n`)
      return {
        taskId: extractShellTaskId(output) ?? result.toolCallId,
        // The tool's own wording is addressed to the model.
        output: moved ? 'Still running in the background. You will see the result when it finishes.' : output,
      }
    },
    saveMemoryEntry: async (content: string) => {
      const record = await memoryStore.addNote(content)
      return `Saved memory: ${record.name} (applies in every project; /memory lists what is saved)`
    },
  }
}
