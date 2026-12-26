import { tool, type ToolSet } from 'ai'
import { z } from 'zod'

import type { NewTeamTask } from './team'

const taskId = z.string().trim().min(1).optional().describe('Number of the task, for claim, complete and release.')

export const newTeamTaskSchema = z.object({
  title: z.string().trim().min(1).describe('What has to be done, in one line.'),
  description: z.string().optional().describe('Everything someone needs to do it who has not seen the conversation: files, limits, when it is done.'),
  assignee: z.string().optional().describe('Member that has to do it. Leave out for whoever is free.'),
  dependsOn: z.array(z.string()).optional().describe('Numbers of tasks that have to be completed first.'),
})

export const memberTasksSchema = z.object({
  action: z.enum(['list', 'complete', 'release', 'claim', 'add']).describe('complete also gives you your next task. release gives a task back.'),
  id: taskId,
  result: z.string().optional().describe('For complete: what others need to know. For release: why you cannot do it.'),
  tasks: z.array(newTeamTaskSchema).max(20).optional().describe('For add.'),
})

export const messageTeamSchema = z.object({
  to: z.string().trim().min(1).describe('Name of the member.'),
  message: z.string().trim().min(1),
})

/** What a member can do in its team. */
export interface TeamMemberActions {
  list: () => string
  add: (tasks: readonly NewTeamTask[]) => string
  claim: (id: string) => string
  complete: (id: string, result?: string) => Promise<string>
  release: (id: string, reason: string) => string
  message: (to: string, message: string) => string
}

export function requireValue(value: string | undefined, name: string, action: string): string {
  if (!value?.trim()) throw new Error(`"${action}" needs "${name}".`)
  return value
}

/** Only for members, and only about their team, so they need no permission. */
export function createMemberTools(actions: TeamMemberActions): ToolSet {
  return {
    teamTasks: tool({
      description: 'See and change the tasks of your team.',
      inputSchema: memberTasksSchema,
      execute: async ({ action, id, result, tasks = [] }) => {
        switch (action) {
          case 'list': return actions.list()
          case 'add':
            if (tasks.length === 0) throw new Error('"add" needs "tasks".')
            return actions.add(tasks)
          case 'claim': return actions.claim(requireValue(id, 'id', action))
          case 'complete': return actions.complete(requireValue(id, 'id', action), result)
          case 'release': return actions.release(requireValue(id, 'id', action), requireValue(result, 'result', action))
        }
      },
    }),
    messageTeam: tool({
      description: 'Write to a member of your team, or to "lead". They read it between steps.',
      inputSchema: messageTeamSchema,
      execute: async ({ to, message }) => actions.message(to, message),
    }),
  }
}
