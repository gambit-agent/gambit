import { loadSlashCommands } from '../../lib/slashCommands'
import { loadCustomAgents } from '../../agents/agent-files'
import { loadSkills } from '../../lib/skills'
import { reportWarning } from '../../lib/diagnostics'
import type { AnyToolDefinition } from '../tool-types'
import { discoverMCPTools, mcpManagementTools } from '../mcp'
import { enterPlanModeTool, exitPlanModeTool } from '../plan-mode'
import { askUserQuestionTool } from '../ask-user-question'
import { createAgentTools } from './agent-tools'
import { createCommandTools } from './command-tools'
import { createFileTools } from './file-tools'
import { createMemoryTools } from './memory-tool'
import { createActivateSkillTool } from './skill-tool'
import { createTaskTools } from './task-tools'
import { createLoopTool } from './loop-tool'
import { createTeamTools } from './team-tools'
import { createTodoTool } from './todo-tool'
import { createWebTools } from './web-tools'
import { createWorkflowTool } from './workflow-tool'
import { createReviewTools } from '../../review/review-tool'

export interface CreateBuiltInToolDefinitionOptions {
  includeSpawnAgent?: boolean
  includeMCPTools?: boolean
  discoverMCPServerTools?: boolean
}

export async function createBuiltInToolDefinitions(
  options: CreateBuiltInToolDefinitionOptions = {},
): Promise<AnyToolDefinition[]> {
  const [cachedSlashCommands, cachedSkills, customAgents] = await Promise.all([
    loadSlashCommands(),
    loadSkills(),
    loadCustomAgents(),
  ])

  const tools: AnyToolDefinition[] = [
    ...createFileTools(),
    ...createCommandTools(cachedSlashCommands),
    ...createTaskTools(),
    createTodoTool(),
    ...createWebTools(),
    ...createWorkflowTool(customAgents),
    ...createReviewTools(),
    createLoopTool(),
    ...createMemoryTools(),
    enterPlanModeTool,
    exitPlanModeTool,
    askUserQuestionTool,
  ]

  const activateSkillTool = createActivateSkillTool(cachedSkills)
  if (activateSkillTool) {
    tools.push(activateSkillTool)
  }

  if (options.includeMCPTools !== false) {
    tools.push(...mcpManagementTools)

    if (options.discoverMCPServerTools) {
      try {
        const discovered = await discoverMCPTools()
        tools.push(...discovered)
      } catch (error) {
        reportWarning('Failed to discover MCP tools:', error)
      }
    }
  }

  if (options.includeSpawnAgent !== false) {
    tools.push(...createAgentTools(customAgents), ...createTeamTools(customAgents))
  }

  return tools
}
