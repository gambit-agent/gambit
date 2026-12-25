/**
 * End-to-end coverage for the Streamable HTTP MCP transport against a real
 * 2026-07-28 server (`createMcpHandler` from `@modelcontextprotocol/server`),
 * served in-process by `Bun.serve` on an ephemeral port.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { McpServer, createMcpHandler, type McpRequestContext } from '@modelcontextprotocol/server'
import { z } from 'zod'

import { addMCPServer, setMCPConfigPathOverride } from '../lib/mcp-config'
import { cleanupAllMCPClients, discoverMCPTools, invalidateMCPDiscoveryCache } from './mcp'
import type { AnyToolDefinition, ToolExecutionContext } from './tool-types'

const TEST_HEADER_VALUE = 'expected'
const TEST_SERVER_NAME = 'http'
const NEGOTIATED_PROTOCOL_VERSION = '2026-07-28'

/** One HTTP request as observed by the `Bun.serve` fetch wrapper. */
interface RecordedRequest {
  httpMethod: string
  jsonRpcMethods: string[]
  /** Raw POST body, kept so assertions can inspect request params. */
  rpcBody: string
  customHeader: string | null
  protocolVersionHeader: string | null
}

interface TestHTTPServer {
  url: string
  requests: RecordedRequest[]
  /** Protocol eras the `createMcpHandler` factory was asked to serve. */
  eras: Array<McpRequestContext['era']>
  stop: () => Promise<void>
}

function createTestMCPServer(): McpServer {
  const server = new McpServer(
    { name: 'gambit-mcp-http-test-server', version: '1.0.0' },
    { capabilities: { tools: { listChanged: true } } },
  )

  server.registerTool(
    'echo',
    {
      title: 'Echo',
      description: 'Echoes the provided text.',
      inputSchema: z.object({ text: z.string() }),
    },
    async ({ text }) => ({
      content: [{ type: 'text', text }],
    }),
  )

  return server
}

/** Start an in-process 2026-07-28 MCP server behind a real Bun HTTP listener. */
function startTestServer(): TestHTTPServer {
  const requests: RecordedRequest[] = []
  const eras: Array<McpRequestContext['era']> = []

  const handler = createMcpHandler((ctx) => {
    eras.push(ctx.era)
    return createTestMCPServer()
  })

  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      // Bodies are read from a clone so `handler.fetch` still sees the original.
      const rpcBody = request.method === 'POST' ? await request.clone().text() : ''
      requests.push({
        httpMethod: request.method,
        jsonRpcMethods: readJsonRpcMethods(rpcBody, request.method),
        rpcBody,
        customHeader: request.headers.get('x-test-header'),
        protocolVersionHeader: request.headers.get('mcp-protocol-version'),
      })
      return handler.fetch(request)
    },
  })

  return {
    url: `http://localhost:${server.port}/mcp`,
    requests,
    eras,
    stop: async () => {
      await handler.close()
      server.stop(true)
    },
  }
}

/** Extract the JSON-RPC methods a recorded POST body carries (single message or batch). */
function readJsonRpcMethods(body: string, httpMethod: string): string[] {
  if (httpMethod !== 'POST') return []
  try {
    const parsed = JSON.parse(body) as unknown
    const messages = Array.isArray(parsed) ? parsed : [parsed]
    return messages.map((message) => {
      const method = (message as { method?: unknown } | null)?.method
      return typeof method === 'string' ? method : '(jsonrpc-response)'
    })
  } catch {
    return ['(unparseable-body)']
  }
}

/** Recorded requests that carried a given JSON-RPC method. */
function requestsCarrying(requests: RecordedRequest[], method: string): RecordedRequest[] {
  return requests.filter((request) => request.jsonRpcMethods.includes(method))
}

let tempDir: string
let httpServer: TestHTTPServer

function context(): ToolExecutionContext {
  return { workspaceRoot: tempDir, toolCallId: 'test-call' }
}

async function executeText(tool: AnyToolDefinition, input: unknown): Promise<string> {
  const parsed = tool.inputSchema.parse(input)
  return (await tool.execute(parsed, context())) as string
}

function discoveredTool(tools: AnyToolDefinition[], id: string): AnyToolDefinition {
  const tool = tools.find((entry) => entry.id === id)
  if (!tool) throw new Error(`Missing discovered MCP tool: ${id}`)
  return tool
}

beforeEach(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), 'gambit-mcp-http-test-'))
  setMCPConfigPathOverride(path.join(tempDir, 'mcp-servers.json'))
  invalidateMCPDiscoveryCache()
  httpServer = startTestServer()
})

afterEach(async () => {
  await cleanupAllMCPClients()
  invalidateMCPDiscoveryCache()
  await httpServer.stop()
  setMCPConfigPathOverride(undefined)
  rmSync(tempDir, { recursive: true, force: true })
})

describe('MCP streamable-http transport', () => {
  test('discovers and calls a tool over HTTP with custom auth headers', async () => {
    addMCPServer({
      name: TEST_SERVER_NAME,
      type: 'streamable-http',
      url: httpServer.url,
      enabled: true,
      auth: { customHeaders: { 'X-Test-Header': TEST_HEADER_VALUE } },
    })

    const tools = await discoverMCPTools()
    const echo = discoveredTool(tools, `mcp__${TEST_SERVER_NAME}__echo`)
    expect(echo.displayName).toBe(`${TEST_SERVER_NAME}: Echo`)

    expect(await executeText(echo, { text: 'hello over http' })).toBe('hello over http')

    // The round trip really listed and called the tool, with the argument intact.
    const toolCalls = requestsCarrying(httpServer.requests, 'tools/call')
    expect(toolCalls.length).toBe(1)
    expect(toolCalls[0]!.rpcBody).toContain('hello over http')
    expect(requestsCarrying(httpServer.requests, 'tools/list').length).toBe(1)

    // The transport must attach the configured header to every request it makes.
    expect(httpServer.requests.length).toBeGreaterThan(0)
    for (const request of httpServer.requests) {
      expect(request.customHeader).toBe(TEST_HEADER_VALUE)
    }
  })

  test('negotiates the 2026-07-28 era over HTTP via server/discover', async () => {
    addMCPServer({
      name: TEST_SERVER_NAME,
      type: 'streamable-http',
      url: httpServer.url,
      enabled: true,
    })

    const tools = await discoverMCPTools()
    const echo = discoveredTool(tools, `mcp__${TEST_SERVER_NAME}__echo`)
    expect(await executeText(echo, { text: 'modern era' })).toBe('modern era')

    // The client probes `server/discover` and the handler builds its instance for
    // the modern (per-request envelope) era instead of the legacy handshake.
    const rpcMethods = httpServer.requests.flatMap((request) => request.jsonRpcMethods)
    expect(rpcMethods).toContain('server/discover')
    expect(rpcMethods).not.toContain('initialize')
    expect(new Set(httpServer.eras)).toEqual(new Set(['modern']))

    // Every request in the exchange advertises the negotiated revision.
    expect(httpServer.requests.length).toBeGreaterThan(0)
    for (const request of httpServer.requests) {
      expect(request.protocolVersionHeader).toBe(NEGOTIATED_PROTOCOL_VERSION)
    }
  })
})
