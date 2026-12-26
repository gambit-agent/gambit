import type { AnyToolDefinition, ToolDefinition, ToolExecutionContext } from '../tool-types'
import { maxDelegationDepth as defaultMaxDelegationDepth } from '../../config'
import { describeCustomAgents } from '../../agents/agent-definitions'
import type { CustomAgentDefinition } from '../../agents/agent-files'
import { createRunAgentsSchema, createSpawnAgentSchema } from './schemas'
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
      withCatalog('Run independent agents concurrently, up to the batch limit. Assign disjoint files to workers. With background:true, collect task IDs using waitForTasks and readTaskOutput.'),
    inputSchema: runAgentsSchema,
    requiredCapabilities: ['agents'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('runAgents', context.input, result, context.artifactPath),
    execute: async ({ agents, background, concurrency }, context) => {
      const { runner, shared } = delegationContext(context)
      const result = await runner.runBatch({
        ...shared, background, concurrency, signal: context.signal,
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
      return formatAgentBatchResult(result)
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
      withCatalog('Spawn one delegated agent task. Use for substantial independent work; background true returns a task_id, otherwise this waits and includes output. Prefer runAgents for several parallel agents and workflow for structured orchestration.'),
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
      })

      if (!result.output) {
        return `Spawned ${role} agent task ${result.task.id}.`
      }

      return `Spawned ${role} agent task ${result.task.id}.\n\n${result.output}`
    },
    getPermissionRequest: ({ role, description }) => ({
      subject: `Spawn ${role} agent${description ? `: ${description}` : ''}`,
      metadata: { role, description },
    }),
  }

  return [runAgentsTool, spawnAgentTool]
}
