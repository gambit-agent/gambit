import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { addMCPServer, setMCPConfigPathOverride } from '../lib/mcp-config'
import {
  cleanupAllMCPClients,
  discoverMCPTools,
  flattenCallToolResult,
  invalidateMCPDiscoveryCache,
  mcpManagementTools,
} from './mcp'
import type { AnyToolDefinition, ToolExecutionContext } from './tool-types'

const MODERN_FIXTURE = path.resolve(import.meta.dir, '../../scripts/mcp-test-server.ts')
const LEGACY_FIXTURE = path.resolve(import.meta.dir, '../../scripts/mcp-legacy-test-server.ts')

let tempDir: string

function context(signal?: AbortSignal): ToolExecutionContext {
  return {
    workspaceRoot: tempDir,
    toolCallId: 'test-call',
    signal,
  }
}

function addStdioServer(name: string, fixture: string): void {
  addMCPServer({
    name,
    type: 'stdio',
    command: process.execPath,
    args: [fixture],
    enabled: true,
  })
}

function managementTool(id: string): AnyToolDefinition {
  const tool = mcpManagementTools.find((entry) => entry.id === id)
  if (!tool) throw new Error(`Missing management tool: ${id}`)
  return tool
}

async function executeText(tool: AnyToolDefinition, input: unknown, signal?: AbortSignal): Promise<string> {
  const parsed = tool.inputSchema.parse(input)
  return (await tool.execute(parsed, context(signal))) as string
}

async function waitForTool(serverName: string, toolName: string, timeoutMs = 3000): Promise<AnyToolDefinition> {
  const deadline = Date.now() + timeoutMs
  const id = `mcp__${serverName}__${toolName}`
  while (Date.now() < deadline) {
    const tools = await discoverMCPTools()
    const found = tools.find((tool) => tool.id === id)
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`Timed out waiting for MCP tool ${id}`)
}

beforeEach(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), 'gambit-mcp-test-'))
  setMCPConfigPathOverride(path.join(tempDir, 'mcp-servers.json'))
  invalidateMCPDiscoveryCache()
})

afterEach(async () => {
  await cleanupAllMCPClients()
  invalidateMCPDiscoveryCache()
  setMCPConfigPathOverride(undefined)
  rmSync(tempDir, { recursive: true, force: true })
})

describe('MCP 2026-07-28 client', () => {
  test('discovers tools, calls them, and preserves structured content and annotations', async () => {
    addStdioServer('modern', MODERN_FIXTURE)

    const discovered = await discoverMCPTools()
    const ids = discovered.map((tool) => tool.id)
    expect(ids).toContain('mcp__modern__echo')
    expect(ids).toContain('mcp__modern__structured')
    expect(ids).toContain('mcp__modern__annotated')

    const echo = discovered.find((tool) => tool.id === 'mcp__modern__echo')!
    expect(await executeText(echo, { text: 'hello' })).toBe('hello')

    const structured = discovered.find((tool) => tool.id === 'mcp__modern__structured')!
    const structuredOutput = await executeText(structured, { question: 'abcd' })
    expect(JSON.parse(structuredOutput)).toEqual({ answer: 4, tags: ['structured'] })

    const fail = discovered.find((tool) => tool.id === 'mcp__modern__fail')!
    expect(await executeText(fail, {})).toBe('MCP tool reported an error:\nboom')

    const listed = JSON.parse(await executeText(managementTool('list-mcp-tools'), { serverName: 'modern' })) as Array<
      Record<string, unknown>
    >
    const annotated = listed.find((tool) => tool.name === 'annotated')
    expect(annotated?.title).toBe('Annotated Tool')
    expect(annotated?.annotations).toMatchObject({ title: 'Read Things', readOnlyHint: true })

    const structuredEntry = listed.find((tool) => tool.name === 'structured')
    expect(structuredEntry?.outputSchema).toMatchObject({ type: 'object' })

    const annotatedTool = discovered.find((tool) => tool.id === 'mcp__modern__annotated')!
    expect(annotatedTool.displayName).toBe('modern: Read Things')
  })

  test('serves prompts, resources, and resource templates', async () => {
    addStdioServer('modern', MODERN_FIXTURE)
    await discoverMCPTools()

    const prompts = JSON.parse(await executeText(managementTool('list-mcp-prompts'), { serverName: 'modern' })) as Array<
      Record<string, unknown>
    >
    expect(prompts.map((prompt) => prompt.name)).toContain('review')

    const prompt = await executeText(managementTool('get-mcp-prompt'), {
      serverName: 'modern',
      name: 'review',
      arguments: { code: 'const x = 1' },
    })
    expect(prompt).toBe('Code review prompt\nuser: Review this code:\nconst x = 1')

    const resources = JSON.parse(
      await executeText(managementTool('list-mcp-resources'), { serverName: 'modern' }),
    ) as Array<Record<string, unknown>>
    expect(resources.map((resource) => resource.uri)).toContain('mcp://modern/config://app')

    const resource = await executeText(managementTool('read-mcp-resource'), { uri: 'mcp://modern/config://app' })
    expect(resource).toBe('mode=test')

    const templates = JSON.parse(
      await executeText(managementTool('list-mcp-resource-templates'), { serverName: 'modern' }),
    ) as Array<Record<string, unknown>>
    expect(templates.map((template) => template.uriTemplate)).toContain('notes://{name}')

    const templated = await executeText(managementTool('read-mcp-resource'), { uri: 'mcp://modern/notes://hello' })
    expect(templated).toBe('note:hello')
  })

  test('polls the Tasks extension until the task completes', async () => {
    addStdioServer('modern', MODERN_FIXTURE)
    const tools = await discoverMCPTools()
    const slowTask = tools.find((tool) => tool.id === 'mcp__modern__slow-task')!
    expect(await executeText(slowTask, { label: 'demo' })).toBe('task done: demo')
  })

  test('auto-retries multi-round-trip requestState responses', async () => {
    addStdioServer('modern', MODERN_FIXTURE)
    const tools = await discoverMCPTools()
    const mrtr = tools.find((tool) => tool.id === 'mcp__modern__mrtr-step')!
    expect(await executeText(mrtr, { value: 'abc' })).toBe('mrtr complete: abc')
  })

  test('surfaces a clear error when a server requires unsupported elicitation', async () => {
    addStdioServer('modern', MODERN_FIXTURE)
    const tools = await discoverMCPTools()
    const needsElicitation = tools.find((tool) => tool.id === 'mcp__modern__needs-elicitation')!
    // Settle the call before asserting: `expect(promise).rejects` waits for the
    // promise without draining the child's stdout, so the server's reply would
    // only be read once the 60s request timeout had already fired.
    const error = await executeText(needsElicitation, {}).then(() => null, (reason: unknown) => reason)
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/elicitation|capabilit/i)
  })

  test('refreshes discovered tools after a list_changed notification', async () => {
    addStdioServer('modern', MODERN_FIXTURE)
    const initial = await discoverMCPTools()
    expect(initial.map((tool) => tool.id)).not.toContain('mcp__modern__late-tool')

    const mutate = initial.find((tool) => tool.id === 'mcp__modern__mutate-tools')!
    expect(await executeText(mutate, {})).toBe('tools mutated')

    const late = await waitForTool('modern', 'late-tool')
    expect(await executeText(late, {})).toBe('late result')
  })

  test('aborts an in-flight task call', async () => {
    addStdioServer('modern', MODERN_FIXTURE)
    const tools = await discoverMCPTools()
    const slowTask = tools.find((tool) => tool.id === 'mcp__modern__slow-task')!

    const controller = new AbortController()
    controller.abort()
    await expect(executeText(slowTask, { label: 'aborted' }, controller.signal)).rejects.toThrow()
  })

  test('falls back to the legacy initialize handshake for 2025-era servers', async () => {
    addStdioServer('legacy', LEGACY_FIXTURE)
    const tools = await discoverMCPTools()
    const legacyEcho = tools.find((tool) => tool.id === 'mcp__legacy__legacy-echo')
    expect(legacyEcho).toBeDefined()
    expect(await executeText(legacyEcho!, { text: 'hi' })).toBe('legacy:hi')
  })
})

describe('flattenCallToolResult', () => {
  test('prefers structured content and otherwise flattens content blocks', () => {
    const result = {
      content: [{ type: 'text' as const, text: '{"answer":42}' }],
      structuredContent: { answer: 42 },
    }
    expect(flattenCallToolResult(result)).toBe('{\n  "answer": 42\n}')

    expect(
      flattenCallToolResult({
        content: [
          { type: 'text', text: 'line' },
          { type: 'image', data: 'abcd', mimeType: 'image/png' },
          { type: 'resource_link', uri: 'file:///a.ts', name: 'a.ts', description: 'src' },
        ],
      }),
    ).toBe('line\n[image image/png] (4 bytes base64)\n[resource file:///a.ts] a.ts (src)')
  })
})
