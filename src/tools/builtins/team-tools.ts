import { z } from 'zod'

import { describeCustomAgents } from '../../agents/agent-definitions'
import type { CustomAgentDefinition } from '../../agents/agent-files'
import { describeTeam } from '../../teams/team'
import type { TeamRunner } from '../../teams/team-runner'
import { messageTeamSchema, newTeamTaskSchema, requireValue } from '../../teams/team-member-tools'
import type { AnyToolDefinition, ToolDefinition, ToolExecutionContext } from '../tool-types'
import { delegationContext } from './agent-tools'
import { createTeamMemberSchema } from './schemas'

const teamTasksSchema = z.object({
  action: z.enum(['list', 'add', 'complete', 'release', 'stop']).describe('release takes a task back from its member. stop ends the team.'),
  id: z.string().optional().describe('Number of the task, for complete and release.'),
  result: z.string().optional().describe('For complete: what others need to know. For release: why.'),
  tasks: z.array(newTeamTaskSchema).max(20).optional().describe('For add.'),
})

function getTeams(context: ToolExecutionContext): TeamRunner {
  if (!context.teamRunner) throw new Error('Teams are not available here.')
  return context.teamRunner
}

/** For the conversation. Members have their own, see `createMemberTools`. */
export function createTeamTools(customAgents: readonly CustomAgentDefinition[] = []): AnyToolDefinition[] {
  const startTeamSchema = z.object({
    name: z.string().trim().min(1).max(40).describe('Short name for the team.'),
    goal: z.string().trim().min(1).describe('What the team is to achieve together, with the facts and decisions everyone needs. Put in it what you have already found out, so members do not look for it again: they do not see the conversation and start cold.'),
    members: z.array(createTeamMemberSchema(customAgents.map(({ id }) => id))).min(2).max(8).describe('Three to five are usually best. Each costs as much as an agent of its own.'),
    tasks: z.array(newTeamTaskSchema.extend({
      dependsOn: z.array(z.number().int().min(1)).optional().describe('Tasks that have to be completed first, by their place in this list, starting at 1. Only earlier ones.'),
    })).max(40).optional().describe('Pieces of work with a clear end. Whoever is free gets the next one. Leave out when the members are to discuss something.'),
  })

  const startTeam: ToolDefinition<typeof startTeamSchema, string> = {
    id: 'startTeam',
    displayName: 'Start Team',
    onDemand: true,
    description: [
      'Start several agents that work on one goal at the same time, share a list of tasks and write to each other.',
      'Use it when the parts depend on each other or profit from discussion: a feature across layers with an interface to agree on, competing explanations of a bug, a review from several sides.',
      'For independent work runAgents is cheaper, and for work that has to happen in order do it yourself.',
      'Give each member its own files. It returns at once: go on with something else or end your turn. Members can write to you, and you get one report with all results when they are done.',
      'Members start cold and do not see the conversation: put what you have already found out into the goal, so they do not look for it again.',
      'Use teamTasks and messageTeam meanwhile.',
      describeCustomAgents(customAgents),
    ].filter(Boolean).join(' '),
    inputSchema: startTeamSchema,
    requiredCapabilities: ['agents'],
    execute: async (input, context) => {
      const teams = getTeams(context)
      const { shared } = delegationContext(context)
      const team = await teams.start(input, shared)
      return `Started. You get one report when they are done, and messages of the members in between.\n\n${describeTeam(team.getSnapshot())}`
    },
    getPermissionRequest: ({ name, members }) => ({
      subject: `Start the team "${name}" with ${members.map((member) => `${member.name} (${member.role})`).join(', ')}`,
      metadata: { members: members.map(({ name: member, role }) => ({ name: member, role })) },
    }),
  }

  const teamTasks: ToolDefinition<typeof teamTasksSchema, string> = {
    id: 'teamTasks',
    displayName: 'Team Tasks',
    onDemand: true,
    readOnly: true,
    description: 'See and change the tasks of the team you started, or stop it. Completing is up to the members; do it yourself only for one that got stuck.',
    inputSchema: teamTasksSchema,
    requiredCapabilities: ['agents'],
    execute: async ({ action, id, result, tasks = [] }, context) => {
      const teams = getTeams(context)
      const { sessionId } = context
      switch (action) {
        case 'list': {
          const team = teams.getTeam(sessionId)
          return team ? describeTeam(team.getSnapshot()) : 'There is no team at work.'
        }
        case 'add':
          if (tasks.length === 0) throw new Error('"add" needs "tasks".')
          return teams.addTasks(sessionId, tasks)
        case 'complete': return teams.completeAsLead(sessionId, requireValue(id, 'id', action), result)
        case 'release': return teams.releaseAsLead(sessionId, requireValue(id, 'id', action), requireValue(result, 'result', action))
        case 'stop': return teams.stop(sessionId)
      }
    },
  }

  const messageTeam: ToolDefinition<typeof messageTeamSchema, string> = {
    id: 'messageTeam',
    displayName: 'Message Team',
    onDemand: true,
    readOnly: true,
    description: 'Write to a member of the team you started, by name. It reads the message right away.',
    inputSchema: messageTeamSchema,
    requiredCapabilities: ['agents'],
    execute: async ({ to, message }, context) => getTeams(context).sendFromLead(context.sessionId, to, message),
  }

  return [startTeam, teamTasks, messageTeam]
}
