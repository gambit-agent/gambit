import { expect, test } from 'bun:test'

import { runWorkflow } from './workflow-runtime'
import type { WorkflowAgentRunOptions } from './workflow-types'

const toolMeta = "export const meta = {name:'bounded', description:'bounded workflow'}\n"

test('agents and tools share concurrency and recheck the output budget at admission', async () => {
  let invoked = false
  await expect(runWorkflow(toolMeta + `
    return await Promise.all([agent('start'), callTool('read', {path: 'note'})])
  `, {
    concurrency: 1, tokenBudget: 1,
    agent: { run: async () => 'budget spent' },
    callTool: async () => { invoked = true },
  })).rejects.toThrow('budget exhausted')
  expect(invoked).toBe(false)
})

test('failed workflows abort active tool calls and discard queued work', async () => {
  const events: string[] = []
  await expect(runWorkflow(toolMeta + `
    callTool('read', { path: 'first' })
    callTool('read', { path: 'queued' })
    throw new Error('stop workflow')
  `, {
    concurrency: 1,
    agent: { run: async () => 'unused' },
    callTool: async (_name, input, signal) => {
      events.push(JSON.stringify(input))
      await new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true }))
      events.push('cancelled')
    },
  })).rejects.toThrow('stop workflow')
  expect(events).toEqual(['{"path":"first"}', 'cancelled'])
})

test('a workflow enforces the direct call limit before dispatch', async () => {
  let calls = 0
  await expect(runWorkflow(toolMeta + "for (let n = 0; n < 65; n++) await callTool('listTasks', {})", {
    agent: { run: async () => 'unused' },
    callTool: async () => ++calls,
  })).rejects.toThrow('limit reached')
  expect(calls).toBe(64)
})

test('runWorkflow records runtime phases and delegates to injected agents', async () => {
  const calls: Array<{ prompt: string; options: WorkflowAgentRunOptions }> = []
  const phases: string[] = []
  const result = await runWorkflow(
    `
export const meta = { name: 'fanout', description: 'fan out' }
phase('Inspect')
const outputs = await parallel(['a', 'b'].map(item => () => agent('check ' + item, {
  label: 'check ' + item,
  role: 'explorer',
  model: 'fast-model',
})))
return { outputs, remaining: budget.remaining() }
`,
    {
      tokenBudget: 1000,
      onPhase: (phase) => phases.push(phase),
      agent: {
        run: async (prompt, options) => {
          calls.push({ prompt, options })
          return `${options.role}:${options.modelId}:${prompt}`
        },
      },
    },
  )

  expect(result.meta.name).toBe('fanout')
  expect(result.phases).toEqual(['Inspect'])
  expect(phases).toEqual(['Inspect'])
  expect(result.agentCount).toBe(2)
  expect(calls.map((call) => call.options.role)).toEqual(['explorer', 'explorer'])
  expect(calls.map((call) => call.options.modelId)).toEqual(['fast-model', 'fast-model'])
  expect(result.result).toMatchObject({
    outputs: ['explorer:fast-model:check a', 'explorer:fast-model:check b'],
  })
  expect((result.result as { remaining: number }).remaining).toBeLessThan(1000)
})

test('runWorkflow supports pipelines with sequential stages per item', async () => {
  const result = await runWorkflow(
    `
export const meta = { name: 'pipeline_demo', description: 'pipeline' }
phase('Pipe')
return await pipeline(
  ['one', 'two'],
  item => agent('first ' + item, { label: 'first ' + item }),
  value => agent('second ' + value, { label: 'second ' + value })
)
`,
    {
      agent: {
        run: async (prompt) => prompt.toUpperCase(),
      },
    },
  )

  expect(result.result).toEqual(['SECOND FIRST ONE', 'SECOND FIRST TWO'])
  expect(result.agentCount).toBe(4)
})

test('runWorkflow rejects unawaited agent promises before returning details', async () => {
  await expect(
    runWorkflow(
      `
export const meta = { name: 'forgot_await', description: 'missing await' }
return { value: agent('do work') }
`,
      {
        agent: {
          run: async () => 'done',
        },
      },
    ),
  ).rejects.toThrow('did you forget to await agent(), parallel(), or pipeline()?')
})

test('runWorkflow returns null and logs failed non-aborted agent branches', async () => {
  const logs: string[] = []
  const result = await runWorkflow(
    `
export const meta = { name: 'failed_branch', description: 'failure' }
phase('Try')
const value = await agent('will fail', { label: 'bad branch' })
return { value }
`,
    {
      onLog: (message) => logs.push(message),
      agent: {
        run: async () => {
          throw new Error('branch failed')
        },
      },
    },
  )

  expect(result.result).toEqual({ value: null })
  expect(logs[0]).toContain('bad branch failed: branch failed')
})

test('runWorkflow rejects parallel promises instead of thunks', async () => {
  await expect(
    runWorkflow(
      `
export const meta = { name: 'bad_parallel', description: 'bad parallel' }
return await parallel([agent('already started')])
`,
      {
        agent: {
          run: async () => 'done',
        },
      },
    ),
  ).rejects.toThrow('parallel() expects an array of functions')
})

test('runWorkflow shadows nondeterministic and host globals in the VM', async () => {
  const result = await runWorkflow(
    `
export const meta = { name: 'sandboxed_globals', description: 'sandboxed globals' }
const values = [
  typeof Date,
  typeof globalThis.Date,
  typeof Function,
  typeof eval,
  typeof Math.random,
  typeof agent.constructor,
  Object.getPrototypeOf(agent),
]
return { values, argValue: args.value }
`,
    {
      args: { value: 'from json' },
      agent: {
        run: async () => 'unused',
      },
    },
  )

  expect(result.result).toEqual({
    values: ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined', null],
    argValue: 'from json',
  })
})

test('runWorkflow does not leak host process through callback constructors', async () => {
  await expect(
    runWorkflow(
      `
export const meta = { name: 'constructor_escape', description: 'constructor escape' }
const processValue = agent.constructor('return process')()
return { processValue }
`,
      {
        agent: {
          run: async () => 'unused',
        },
      },
    ),
  ).rejects.toThrow('agent.constructor is not a function')
})

test('runWorkflow times out synchronous workflow loops', async () => {
  await expect(
    runWorkflow(
      `
export const meta = { name: 'sync_loop', description: 'sync loop' }
while (true) {}
`,
      {
        executionTimeoutMs: 50,
        agent: {
          run: async () => 'unused',
        },
      },
    ),
  ).rejects.toThrow('Script execution timed out')
})

test('custom agents are roles, and a role that does not exist is an error', async () => {
  const calls: WorkflowAgentRunOptions[] = []
  const run = (options: string) => runWorkflow(
    `export const meta = { name: 'roles', description: 'roles' }\nreturn await agent('x', ${options})`,
    {
      customAgents: ['reviewer'],
      agent: {
        run: async (_prompt, agentOptions) => {
          calls.push(agentOptions)
          return 'ok'
        },
      },
    },
  )
  await run("{ role: 'reviewer' }")
  await run("{ agentType: 'reviewer' }")
  await run("{ agentType: 'a careful historian' }")
  expect(calls.map(({ role }) => role)).toEqual(['reviewer', 'reviewer', 'default'])
  expect(calls[1]?.instructions).not.toContain('persona')
  expect(calls[2]?.instructions).toContain('persona: a careful historian')
  // Falling back to the default role would give it every tool.
  await expect(run("{ role: 'reviewr' }")).rejects.toThrow('unknown agent role "reviewr"')
})
