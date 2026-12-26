import type { AnyToolDefinition, ToolDefinition, ToolExecutionContext } from '../tool-types'
import { maxDelegationDepth as defaultMaxDelegationDepth } from '../../config'
import { describeCustomAgents } from '../../agents/agent-definitions'
import type { CustomAgentDefinition } from '../../agents/agent-files'
import { createRunAgentsSchema, createSpawnAgentSchema, sendMessageSchema } from './schemas'
import {
  formatAgentBatchResult,
  summarizeBuiltInToolCompletion,
} from './utils'

export function delegationContext(context: ToolExecutionContext) {
  const options = context.agentExecutionOptions
  if (!context.agentTaskRunner || !options) throw new Error('Agent task runner is not configured.')
  const depth = options.delegationDepth ?? 0
  const maxDepth = options.maxDelegationDepth ?? defaultMaxDelegationDepth
  if (depth >= maxDepth) throw new Error(`Maximum delegation depth reached (${maxDepth}).`)
  return {
    runner: context.agentTaskRunner,
    shared: {
      apiKey: options.apiKey,
      modelId: options.modelId,
      reasoningEffort: options.reasoningEffort,
      providerSlug: options.providerSlug,
      baseSystemPrompt: options.baseSystemPrompt,
      agentExecutionOptions: {
        ...options,
        delegationDepth: depth + 1,
        maxDelegationDepth: maxDepth,
        toolRestriction: context.toolRestriction,
      },
      sessionId: context.sessionId,
    },
  }
}

/** Ends a result that is incomplete because the user interrupted the wait. */
export const USER_MESSAGE_NOTE =
  'The user sent a message, so you are not waiting any longer. Act on their message now. If you do not see one, finish your turn and it will reach you.'

export function createAgentTools(customAgents: readonly CustomAgentDefinition[] = []): AnyToolDefinition[] {
  const names = customAgents.map((agent) => agent.id)
  const runAgentsSchema = createRunAgentsSchema(names)
  const spawnAgentSchema = createSpawnAgentSchema(names)
  const catalog = describeCustomAgents(customAgents)
  const withCatalog = (description: string) => (catalog ? `${description}\n${catalog}` : description)

  const runAgentsTool: ToolDefinition<typeof runAgentsSchema, string> = {
    id: 'runAgents',
    displayName: 'Run Agents',
    description:
      withCatalog('Run independent agents concurrently, up to the batch limit. Assign disjoint files to workers. With background:true, their results are reported to you when they finish; use waitForTasks only when you cannot continue without them.'),
    inputSchema: runAgentsSchema,
    requiredCapabilities: ['agents'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('runAgents', context.input, result, context.artifactPath),
    execute: async ({ agents, background, concurrency }, context) => {
      const { runner, shared } = delegationContext(context)
      const result = await runner.runBatch({
        ...shared, background, concurrency, signal: context.signal, onUserInput: context.onUserInput,
        agents: agents.map((agent) => ({
          role: agent.role,
          prompt: agent.prompt,
          title: agent.description ?? `Delegated ${agent.role} agent`,
          isolation: agent.isolation,
        })),
      })
      if (background) {
        return JSON.stringify({ taskIds: result.tasks.map(({ task }) => task.id) })
      }
      if (!result.movedToBackground) return formatAgentBatchResult(result)
      return [
        result.tasks.length > 0 && `${formatAgentBatchResult(result)}\n`,
        'Still working in the background; each result will be reported to you:',
        ...result.movedToBackground.map((task) => `- "${task.title}" (task ${task.id})`),
        '',
        USER_MESSAGE_NOTE,
      ].filter((line) => line !== false).join('\n')
    },
    getPermissionRequest: ({ agents, background, concurrency }) => ({
      subject: `Run ${agents.length} delegated agent${agents.length === 1 ? '' : 's'} concurrently`,
      metadata: { background, concurrency, agents: agents.map(({ role, description }) => ({ role, description })) },
    }),
  }

  const spawnAgentTool: ToolDefinition<typeof spawnAgentSchema, string> = {
    id: 'spawnAgent',
    displayName: 'Spawn Agent',
    description:
      withCatalog('Spawn one delegated agent task. Use for substantial independent work; background true returns a task_id and reports the result to you when the agent finishes, otherwise this waits and includes output. Continue an agent later with sendMessage. Prefer runAgents for several parallel agents and workflow for structured orchestration.'),
    inputSchema: spawnAgentSchema,
    requiredCapabilities: ['agents'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('spawnAgent', context.input, result, context.artifactPath),
    execute: async ({ role, prompt, description, background, isolation }, context) => {
      const { runner, shared } = delegationContext(context)
      const result = await runner.run({
        ...shared,
        role,
        prompt,
        title: description ?? `Delegated ${role} agent`,
        background: background ?? false,
        isolation,
        signal: context.signal,
        onUserInput: context.onUserInput,
      })

      if (result.movedToBackground) {
        return `"${result.task.title}" (${role} agent task ${result.task.id}) keeps working in the background. Its result will be reported to you when it finishes.\n\n${USER_MESSAGE_NOTE}`
      }

      if (!result.output) {
        return `Spawned ${role} agent task ${result.task.id}.${background ? ' Its result will be reported to you when it finishes.' : ''}`
      }

      return `Spawned ${role} agent task ${result.task.id}.\n\n${result.output}`
    },
    getPermissionRequest: ({ role, description }) => ({
      subject: `Spawn ${role} agent${description ? `: ${description}` : ''}`,
      metadata: { role, description },
    }),
  }

  const sendMessageTool: ToolDefinition<typeof sendMessageSchema, string> = {
    id: 'sendMessage',
    displayName: 'Send Message',
    description:
      'Send a message to an agent you started. A working agent reads it before its next step, so use this to correct or add to its task. A finished, failed or cancelled agent continues with everything it already knows, which is cheaper than explaining the task to a new one.',
    inputSchema: sendMessageSchema,
    requiredCapabilities: ['agents'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('sendMessage', context.input, result, context.artifactPath),
    execute: async ({ taskId, message, background }, context) => {
      const { runner, shared } = delegationContext(context)
      const result = await runner.message({
        ...shared,
        taskId,
        message,
        background: background ?? false,
        signal: context.signal,
        onUserInput: context.onUserInput,
      })
      if (result.delivered) {
        return `Message delivered to agent task ${taskId}, which is still working. Its result will take the message into account.`
      }
      if (result.movedToBackground) {
        return `Agent task ${taskId} is working on it in the background. Its reply will be reported to you.\n\n${USER_MESSAGE_NOTE}`
      }
      return result.output
        ? `Agent task ${taskId} replied:\n\n${result.output}`
        : `Agent task ${taskId} is ${background ? 'working on it. Its result will be reported to you' : 'done, without a reply'}.`
    },
    getPermissionRequest: ({ taskId, message }) => ({
      subject: `Message agent ${taskId.slice(0, 8)}: ${message.slice(0, 200)}`,
      metadata: { taskId, message },
    }),
  }

  return [runAgentsTool, spawnAgentTool, sendMessageTool]
}
