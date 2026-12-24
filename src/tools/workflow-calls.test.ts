import { expect, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { withTempWorkspace } from '../lib/test-workspace'
import { PermissionEngine } from '../permissions/permission-engine'
import { createAgentToolMap, createRuntimeToolSuite } from './index'
import { fakeAgentTaskRunner } from './test-fixtures'

const meta =
  "export const meta = { name: 'compose', description: 'tool composition' }\n"
const context = {
  agentTaskRunner: fakeAgentTaskRunner(),
  agentExecutionOptions: { apiKey: '', modelId: 'fake', baseSystemPrompt: '' },
}

test('tool-only workflows pass validated results between calls through the executor', async () => {
  await withTempWorkspace(async (root) => {
    await writeFile(path.join(root, 'source.txt'), 'example')
    const events: string[] = []
    const ids = new Set<string>()
    const { executor } = await createRuntimeToolSuite({
      workspaceRoot: root,
      includeMCPTools: false,
      onEvent: (event) => {
        if (event.status === 'completed') {
          events.push(event.toolId)
          ids.add(event.toolCallId)
        }
      },
    })
    const result = await executor.execute(
      'workflow',
      {
        script:
          meta +
          `
        const content = await callTool('read', { path: 'source.txt' })
        return await callTool('write', { path: 'copy.txt', content })
      `,
      },
      context,
    )
    expect(result.output).toContain('Tool calls: 2')
    expect(await Bun.file(path.join(root, 'copy.txt')).text()).toContain(
      'example',
    )
    expect(events).toEqual(['read', 'write', 'workflow'])
    expect(ids.size).toBe(3)
  })
})

test('workflow approval never grants approval to nested writes', async () => {
  await withTempWorkspace(async (root) => {
    const requests: string[] = []
    const permissionEngine = new PermissionEngine(async (request) => {
      requests.push(request.toolId)
      return request.toolId === 'workflow' ? 'allow' : 'deny'
    })
    await permissionEngine.initialize()
    const tools = await createAgentToolMap({
      ...context,
      permissionEngine,
      includeMCPTools: false,
    })
    await expect(
      tools.workflow.execute({
        script:
          meta +
          "return await callTool('write', { path: 'denied.txt', content: 'private' })",
      }),
    ).rejects.toThrow('Permission denied for write')
    expect(requests).toEqual(['workflow', 'write'])
    expect(await Bun.file(path.join(root, 'denied.txt')).exists()).toBe(false)
  })
})

test('workflows cannot recurse, use hidden aliases, or restore disabled tools', async () => {
  const tools = await createAgentToolMap({
    ...context,
    disabledToolIds: ['bash'],
    includeMCPTools: false,
  })
  for (const id of ['workflow', 'spawnAgent', 'executeShell', 'bash']) {
    await expect(
      tools.workflow.execute({
        script: meta + 'return await callTool(args, {})',
        args: id,
      }),
    ).rejects.toThrow(/unavailable/i)
  }
  await expect(
    tools.workflow.execute({
      script: meta + "return await callTool('read', {})",
    }),
  ).rejects.toThrow('path')
})
