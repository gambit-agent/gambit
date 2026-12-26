import { expect, test } from 'bun:test'
import { InvalidToolInputError, NoSuchToolError, type ToolSet } from 'ai'
import { z } from 'zod'

import { PermissionEngine } from '../permissions/permission-engine'
import { createAiToolMap, listOnDemandTools } from './index'
import {
  countDefinitionTokens, createOnDemandTools, findTools, repairToolCall, searchTools, splitTools, unwrapToolCall, wrapToolCall,
} from './on-demand-tools'
import { mcpManagementTools } from './mcp'
import { createToolExecutor } from './tool-executor'
import { createToolRegistry } from './tool-registry'
import type { AnyToolDefinition } from './tool-types'

const define = (id: string, description = 'Does something.', extra: Partial<AnyToolDefinition> = {}): AnyToolDefinition => ({
  id, displayName: id, description, readOnly: true,
  inputSchema: z.object({ title: z.string().describe('What it is about.'), labels: z.array(z.string()).optional() }),
  execute: async (input: unknown) => `${id} ${JSON.stringify(input)}`,
  ...extra,
})

const github = [
  define('mcp__github__create_issue', 'Open a new issue in a repository.'),
  define('mcp__github__list_issues', 'List the issues of a repository.'),
  define('mcp__github__merge_pull_request', 'Merge a pull request.'),
]
const read = define('read', 'Read a file.')

const call = (tools: ToolSet, name: string, input: unknown): Promise<unknown> =>
  (tools[name] as unknown as { execute: (input: unknown, options: object) => Promise<unknown> }).execute(input, { toolCallId: 'c1' })

test('few server tools are sent directly, many only by name', () => {
  const size = countDefinitionTokens(github)
  expect(splitTools([read, ...github], size).onDemand).toEqual([])
  // Too little to gain: the two tools for loading would take as much.
  expect(splitTools([read, ...github], size - 1).onDemand).toEqual([])
  const many = Array.from({ length: 60 }, (_, index) => define(`mcp__big__tool_${index}`))
  const { direct, onDemand } = splitTools([read, ...many])
  expect(direct).toEqual([read])
  expect(onDemand).toHaveLength(60)
})

test('managing servers is always on demand and does not take small servers along', () => {
  const { direct, onDemand } = splitTools([read, ...github, ...mcpManagementTools])
  expect(direct).toEqual([read, ...github])
  expect(onDemand).toHaveLength(mcpManagementTools.length)
})

test('the list names every tool once per server, up to a limit', () => {
  const many = Array.from({ length: 200 }, (_, index) => define(`mcp__big__tool_${index}`))
  const { findTools: find } = createOnDemandTools([...github, ...many, define('add-mcp-server')], async () => '')
  const description = String(find?.description)
  expect(description).toContain('- add-mcp-server\n')
  expect(description).toContain('- mcp__github__*: create_issue, list_issues, merge_pull_request')
  expect(description).toContain('tool_79, and 120 more to search for')
  expect(description).not.toContain('tool_80,')
})

test('finds tools by name, short name or words', () => {
  const byName = findTools(github, { names: ['mcp__github__create_issue', 'list_issues'] })
  expect(byName).toContain('"name":"mcp__github__create_issue"')
  expect(byName).toContain('"required":["title"]')
  expect(byName).toContain('What it is about.')
  expect(byName).toContain('"name":"mcp__github__list_issues"')
  expect(byName).not.toContain('merge_pull_request')

  expect(searchTools(github, 'merge a PR pull request')[0]?.id).toBe('mcp__github__merge_pull_request')
  expect(findTools(github, { query: 'issue' })).toContain('create_issue')
  expect(findTools(github, { query: 'weather' })).toBe('Nothing matches "weather".')
  expect(findTools(github, { names: ['create_issues'] })).toContain('There is no tool "create_issues". Similar: ')
  expect(findTools(github, {})).toBe('Give the names of tools, or a query.')
})

test('one answer stays readable however long the descriptions are', () => {
  const long = Array.from({ length: 5 }, (_, index) => define(`mcp__wordy__tool_${index}`, 'x'.repeat(12_000)))
  const answer = findTools(long, { names: long.map(({ id }) => id) })
  expect(answer.length).toBeLessThan(31_000)
  expect(answer).toContain('ask again for: mcp__wordy__tool_2, mcp__wordy__tool_3, mcp__wordy__tool_4')
})

test('a call goes through the executor under the real name, with its permission', async () => {
  const asked: string[] = []
  const events: string[] = []
  const guarded = mcpManagementTools.map((definition) => definition.id === 'remove-mcp-server'
    ? { ...definition, execute: async () => 'removed' } : definition)
  const registry = createToolRegistry([read, ...guarded])
  const executor = createToolExecutor(registry, { onEvent: ({ toolId, status }) => events.push(`${toolId} ${status}`) })
  const permissionEngine = new PermissionEngine(async ({ toolId, subject }) => {
    asked.push(`${toolId}: ${subject}`)
    return asked.length === 1 ? 'allow' : 'deny'
  })
  const tools = createAiToolMap(registry, executor, { loadOnDemand: true, permissionEngine })
  expect(Object.keys(tools)).toEqual(['read', 'findTools', 'useTool'])
  expect(await call(tools, 'useTool', { name: 'remove-mcp-server', arguments: { name: 'github' } })).toBe('removed')
  expect(asked).toEqual(['remove-mcp-server: Remove MCP server: github'])
  expect(events).toEqual(['remove-mcp-server started', 'remove-mcp-server completed'])
  await expect(call(tools, 'useTool', { name: 'remove-mcp-server', arguments: { name: 'github' } })).rejects.toThrow('Permission denied')
})

test('a wrong call says what would be right', async () => {
  const definitions = mcpManagementTools
  const registry = createToolRegistry(definitions)
  const tools = createAiToolMap(registry, createToolExecutor(registry), { loadOnDemand: true })
  const wrong = call(tools, 'useTool', { name: 'list-mcp-tools', arguments: { server: 'x' } })
  await expect(wrong).rejects.toThrow('These arguments do not fit')
  await expect(wrong).rejects.toThrow('"serverName"')
  await expect(call(tools, 'useTool', { name: 'list-mcp-tool', arguments: {} })).rejects.toThrow('Similar: list-mcp-tools')
})

test('tools that are not allowed cannot be found or called', async () => {
  const registry = createToolRegistry([read, ...mcpManagementTools])
  const options = { loadOnDemand: true, isToolAllowed: (id: string) => id !== 'add-mcp-server', disabledToolIds: ['remove-mcp-server'] }
  const tools = createAiToolMap(registry, createToolExecutor(registry), options)
  expect(listOnDemandTools(registry, options).map(({ id }) => id)).not.toContain('add-mcp-server')
  expect(tools.findTools?.description).not.toMatch(/add-mcp-server|remove-mcp-server/)
  await expect(call(tools, 'useTool', { name: 'add-mcp-server', arguments: {} })).rejects.toThrow('There is no tool')
  await expect(call(tools, 'useTool', { name: 'remove-mcp-server', arguments: {} })).rejects.toThrow('There is no tool')
  // Agents get their tools as before.
  expect(Object.keys(createAiToolMap(registry, createToolExecutor(registry)))).toContain('list-mcp-tools')
})

test('calls that are clear enough are put right', async () => {
  const tools = createOnDemandTools(github, async () => '')
  const fix = (toolName: string, input: string, error: Error) =>
    repairToolCall({ toolCall: { type: 'tool-call', toolCallId: 'c', toolName, input }, tools, error } as unknown as Parameters<typeof repairToolCall>[0])
  const unknown = (toolName: string) => new NoSuchToolError({ toolName })
  const invalid = new InvalidToolInputError({ toolName: 'useTool', toolInput: '', cause: null })

  expect(await fix('mcp__github__create_issue', '{"title":"x"}', unknown('mcp__github__create_issue')))
    .toMatchObject({ toolName: 'useTool', input: '{"name":"mcp__github__create_issue","arguments":{"title":"x"}}' })
  expect(await fix('useTool', '{"name":"a","arguments":"{\\"title\\":\\"x\\"}"}', invalid)).toMatchObject({ input: '{"name":"a","arguments":{"title":"x"}}' })
  expect(await fix('makeCoffee', '{}', unknown('makeCoffee'))).toBeNull()
  expect(await fix('useTool', 'not json', invalid)).toBeNull()
  expect(await fix('useTool', '{"arguments":3}', invalid)).toBeNull()
})

test('a call is shown as the tool it is about and sent back as it was made', () => {
  const part = wrapToolCall('mcp__github__create_issue', { title: 'x' })
  expect(unwrapToolCall(part)).toEqual({ toolName: 'mcp__github__create_issue', input: { title: 'x' }, onDemand: true })
  expect(unwrapToolCall({ toolName: 'read', input: { path: 'a' } })).toEqual({ toolName: 'read', input: { path: 'a' } })
  expect(unwrapToolCall({ toolName: 'useTool', input: 'garbage' })).toEqual({ toolName: 'useTool', input: 'garbage' })
})
