import { z } from 'zod'

import { explainForbiddenCommand } from '../../loops/loop-command'
import { MAX_LOOP_AGE_MS } from '../../loops/loop-runner'
import { MIN_INTERVAL_MS, parseDuration, parseTime } from '../../loops/loop-schedule'
import type { AnyToolDefinition, ToolDefinition } from '../tool-types'

const scheduleSchema = z.object({
  prompt: z.string().trim().min(1).max(4_000).describe('What to do then. You get it as a message in this conversation. Say what to look at, what to do about it and when it is finished.'),
  title: z.string().trim().min(1).max(80).optional().describe('Short name for the user.'),
  in: z.string().optional().describe('Once, after this time: "20m", "2h".'),
  at: z.string().optional().describe('Once at this local time: "18:30", or "2027-01-05 09:00".'),
  every: z.string().optional().describe('Again and again: "10m", "1h", "1d". With "at" or "in" for the first time, otherwise after one interval.'),
  check: z.string().trim().min(1).optional().describe('Only with "every": a quick shell command that changes nothing. You are only woken when its output changed, for example `gh pr list --json number,headRefOid`. Leave out of its output what always changes, such as times.'),
})

function getSpan(name: string, text: string): number {
  const span = parseDuration(text)
  if (span === null) throw new Error(`"${name}" is not a time span: ${text}. Write it like 20m, 2h or 1d.`)
  if (span < MIN_INTERVAL_MS || span > MAX_LOOP_AGE_MS) throw new Error(`"${name}" has to be between 1 minute and 7 days.`)
  return span
}

export function createLoopTool(): AnyToolDefinition {
  const schedule: ToolDefinition<typeof scheduleSchema, string> = {
    id: 'schedule',
    displayName: 'Schedule',
    onDemand: true,
    description: [
      'Get a prompt later, once or repeatedly: to remind the user, look at something every few minutes, or go on with something when it is ready.',
      'It returns at once. Each run starts when the conversation is idle, and works only while Gambit is open.',
      'To wait for something that ends by itself, such as a build or `gh run watch`, start it with bash in the background instead: you are told when it ends.',
      'listTasks shows what is scheduled, cancelTask ends it.',
    ].join(' '),
    inputSchema: scheduleSchema,
    requiredCapabilities: ['taskRuntime'],
    execute: async ({ prompt, title, in: after, at, every, check }, context) => {
      const { loopRunner } = context
      if (!loopRunner) throw new Error('Nothing can be scheduled here.')
      if (after && at) throw new Error('Use either "in" or "at".')
      if (!after && !at && !every) throw new Error('Say when: "in", "at" or "every".')
      if (check && !every) throw new Error('"check" needs "every".')
      const forbidden = await explainForbiddenCommand(prompt)
      if (forbidden) throw new Error(forbidden)

      const now = new Date()
      const everyMs = every ? getSpan('every', every) : undefined
      const firstRunAt = at ? parseTime(at, now) : new Date(now.getTime() + (after ? getSpan('in', after) : everyMs!))
      if (!firstRunAt) throw new Error(`"at" is not a time: ${at}. Write it like 18:30 or 2027-01-05 09:00.`)
      if (firstRunAt <= now) throw new Error(`${at} is in the past.`)
      if (firstRunAt.getTime() - now.getTime() > MAX_LOOP_AGE_MS) throw new Error('At most 7 days ahead.')

      if (check) {
        // The runner asks for the permission of a command; whether this conversation may run any is known here.
        const toolIds = context.agentExecutionOptions?.toolIds
        const restricted = toolIds && !toolIds.includes('bash')
          ? 'A check needs the bash tool, which is not available here.'
          : context.toolRestriction?.explainDenial('bash', { command: check })
        if (restricted) throw new Error(restricted)
      }
      const loop = await loopRunner.create({ prompt, title, author: 'agent', everyMs, firstRunAt, check })
      return [
        `Scheduled as task ${loop.id}: ${loopRunner.describe(loop.state)}. It is now ${now.toTimeString().slice(0, 5)}.`,
        loop.state.lastOutput !== undefined && `The check prints now, and you are woken when that changes:\n${loop.state.lastOutput}`,
        everyMs && 'It ends after 7 days at the latest.',
      ].filter(Boolean).join('\n')
    },
    // Later runs cost money without anyone asking for them again.
    getPermissionRequest: ({ prompt, title, in: after, at, every, check }) => ({
      subject: `Schedule "${title ?? prompt.slice(0, 80)}" ${[every && `every ${every}`, after && `in ${after}`, at && `at ${at}`].filter(Boolean).join(', ')}`,
      metadata: { prompt, ...(check ? { check } : {}) },
    }),
  }
  return schedule
}
