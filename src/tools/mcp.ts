import {
  Client,
  StreamableHTTPClientTransport,
  type CallToolRequestParams,
  type CallToolResult,
  type ListChangedHandlers,
  type PromptMessage,
  type RequestOptions,
  type Tool,
} from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { type DetailedTask, TasksClientExtension } from '@modelcontextprotocol/client/ext/tasks'
import { z, type ZodTypeAny } from 'zod'

import { appVersion } from '../app/version'
import { reportWarning } from '../lib/diagnostics'
import { getChildEnvObject } from '../lib/env'
import {
  addMCPServer,
  getMCPServer,
  listEnabledMCPServers,
  listMCPServerConfigs,
  removeMCPServer,
  updateMCPServer,
  type MCPServerConfig,
} from '../lib/mcp-config'
import type { AnyToolDefinition, ToolDefinition, ToolExecutionContext } from './tool-types'

type AnyTransport = StdioClientTransport | StreamableHTTPClientTransport

interface CachedClient {
  client: Client
  transport: AnyTransport
  tasks: TasksClientExtension
}

const clientCache = new Map<string, CachedClient>()
const clientPromises = new Map<string, Promise<CachedClient>>()
/** Bumped whenever a cached/pending connection is torn down, to discard stale connects. */
const connectionGenerations = new Map<string, number>()

interface DiscoveryCacheEntry {
  tools?: AnyToolDefinition[]
  failureExpiresAt?: number
}
const discoveryCache = new Map<string, DiscoveryCacheEntry>()
const DISCOVERY_FAILURE_TTL_MS = 60_000

/** Client identity reported in `server/discover` probes and per-request `_meta`. */
const MCP_CLIENT_INFO = { name: 'gambit-agent', version: appVersion }

const MCP_TOOL_ID_SEPARATOR = '__'
const MCP_TOOL_ID_PREFIX = `mcp${MCP_TOOL_ID_SEPARATOR}`

function formatMCPToolId(serverName: string, toolName: string): string {
  return `${MCP_TOOL_ID_PREFIX}${sanitizeIdentifier(serverName)}${MCP_TOOL_ID_SEPARATOR}${sanitizeIdentifier(toolName)}`
}

function sanitizeIdentifier(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '_')
}

function formatResourceUri(serverName: string, uri: string): string {
  return `mcp://${serverName}/${uri}`
}

function parseResourceUri(formattedUri: string): { serverName: string; uri: string } | null {
  if (!formattedUri.startsWith('mcp://')) return null
  const remainder = formattedUri.slice('mcp://'.length)
  const firstSlash = remainder.indexOf('/')
  if (firstSlash < 1) return null
  return {
    serverName: remainder.slice(0, firstSlash),
    uri: remainder.slice(firstSlash + 1),
  }
}

function buildTransport(config: MCPServerConfig): AnyTransport {
  switch (config.type) {
    case 'stdio': {
      if (!config.command) {
        throw new Error(`MCP server '${config.name}': stdio transport requires 'command'.`)
      }
      return new StdioClientTransport({
        command: config.command,
        args: config.args ?? [],
        cwd: config.cwd,
        // Intentional passthrough: children inherit the live process env plus
        // config overrides, minus the variables we synthesized for ourselves.
        env: { ...getChildEnvObject(), ...(config.env ?? {}) } as Record<string, string>,
      })
    }
    case 'streamable-http': {
      if (!config.url) {
        throw new Error(`MCP server '${config.name}': streamable-http transport requires 'url'.`)
      }
      const headers: Record<string, string> = {}
      if (config.auth?.bearerToken) {
        headers['Authorization'] = `Bearer ${config.auth.bearerToken}`
      }
      if (config.auth?.apiKey) {
        headers[config.auth.headerName ?? 'X-API-Key'] = config.auth.apiKey
      }
      if (config.auth?.customHeaders) {
        Object.assign(headers, config.auth.customHeaders)
      }
      const init: ConstructorParameters<typeof StreamableHTTPClientTransport>[1] =
        Object.keys(headers).length > 0 ? { requestInit: { headers } } : undefined
      return new StreamableHTTPClientTransport(new URL(config.url), init)
    }
    default: {
      // Config is a discriminated union on `type`; an unknown transport can
      // only arrive via unchecked config data, so narrow defensively through
      // unknown (never token material, just the type label for the error).
      const rawType = (config as unknown as { name: string; type?: unknown }).type
      throw new Error(`MCP server '${config.name}': unsupported transport type '${typeof rawType === 'string' ? rawType : String(rawType)}'.`)
    }
  }
}

/** Clear cached tool discovery so the next turn re-lists tools from the server. */
export function invalidateMCPDiscoveryCache(serverName?: string): void {
  if (serverName) {
    discoveryCache.delete(serverName)
  } else {
    discoveryCache.clear()
  }
}

function buildListChangedHandlers(serverName: string): ListChangedHandlers {
  return {
    tools: {
      onChanged: (error, tools) => {
        if (error || !tools) {
          invalidateMCPDiscoveryCache(serverName)
          if (error) {
            reportWarning(`Failed to refresh MCP tools for '${serverName}':`, error)
          }
          return
        }
        // The SDK already re-fetched the list, so publish the fresh tools
        // straight into the discovery cache for the next turn to pick up.
        discoveryCache.set(serverName, {
          tools: tools.map((tool) => buildDiscoveredToolDefinition({ serverName, tool })),
        })
      },
    },
    prompts: {
      onChanged: (error) => {
        if (error) reportWarning(`Failed to refresh MCP prompts for '${serverName}':`, error)
      },
    },
    resources: {
      onChanged: (error) => {
        if (error) reportWarning(`Failed to refresh MCP resources for '${serverName}':`, error)
      },
    },
  }
}

async function getOrCreateMCPClient(serverName: string): Promise<CachedClient> {
  const cached = clientCache.get(serverName)
  if (cached) return cached

  const existingPromise = clientPromises.get(serverName)
  if (existingPromise) return existingPromise

  const config = getMCPServer(serverName)
  if (!config) throw new Error(`MCP server '${serverName}' not found.`)
  if (!config.enabled) throw new Error(`MCP server '${serverName}' is disabled.`)

  const generation = connectionGenerations.get(serverName) ?? 0
  const connectState: { promise?: Promise<CachedClient> } = {}
  const connectPromise = (async () => {
    const transport = buildTransport(config)
    const tasks = new TasksClientExtension()
    const client = new Client(MCP_CLIENT_INFO, {
      // Negotiate protocol 2026-07-28 (stateless, per-request _meta) via
      // `server/discover`, falling back to the legacy initialize handshake for
      // servers that never answer the probe.
      versionNegotiation: { mode: 'auto' },
      // Tasks extension (io.modelcontextprotocol/tasks): lets servers answer
      // long-running tools/call requests with a task handle we poll.
      extensions: [tasks],
      // Auto-open a subscriptions/listen stream on modern servers (or handle
      // legacy list_changed notifications) and keep the discovery cache fresh.
      listChanged: buildListChangedHandlers(serverName),
      // Multi round-trip requests: fulfil embedded input requests when a
      // handler exists and retry the original call with inputResponses.
      inputRequired: { autoFulfill: true },
    })
    client.onerror = (error) => {
      reportWarning(`MCP server '${serverName}' reported an error:`, error)
    }
    try {
      await client.connect(transport)
    } catch (error) {
      clientPromises.delete(serverName)
      await client.close().catch(() => undefined)
      throw error
    }
    // A remove/toggle happened while we were connecting: drop this connection.
    if ((connectionGenerations.get(serverName) ?? 0) !== generation) {
      if (clientPromises.get(serverName) === connectState.promise) clientPromises.delete(serverName)
      await client.close().catch(() => undefined)
      throw new Error(`Connection to MCP server '${serverName}' was cancelled.`)
    }
    const connected: CachedClient = { client, transport, tasks }
    clientPromises.delete(serverName)
    clientCache.set(serverName, connected)
    return connected
  })()

  connectState.promise = connectPromise
  clientPromises.set(serverName, connectPromise)
  return connectPromise
}

async function cleanupMCPClient(serverName: string): Promise<void> {
  discoveryCache.delete(serverName)
  connectionGenerations.set(serverName, (connectionGenerations.get(serverName) ?? 0) + 1)
  clientPromises.delete(serverName)
  const cached = clientCache.get(serverName)
  if (!cached) return
  clientCache.delete(serverName)
  try {
    await cached.client.close()
  } catch (error) {
    reportWarning(`Error closing MCP client for ${serverName}:`, error)
  }
}

export async function cleanupAllMCPClients(): Promise<void> {
  const names = new Set([...clientCache.keys(), ...clientPromises.keys()])
  await Promise.allSettled(Array.from(names).map((name) => cleanupMCPClient(name)))
}

class MCPTaskInputRequiredError extends Error {}

/**
 * Call a tool through the Tasks extension so a server may answer either with
 * the ordinary result or with a task handle (protocol 2026-07-28). Task
 * handles are polled until terminal; aborting cancels the task cooperatively.
 */
async function callMCPTool(
  connection: CachedClient,
  serverName: string,
  params: CallToolRequestParams,
  options?: RequestOptions,
): Promise<CallToolResult> {
  const outcome = await connection.tasks.callTool(params, options)
  if (outcome.kind === 'result') {
    return outcome.result
  }

  const taskId = outcome.task.taskId
  try {
    const terminal = await connection.tasks.waitFor(taskId, {
      signal: options?.signal,
      onUpdate: (snapshot: DetailedTask) => {
        if (snapshot.status === 'input_required') {
          const methods = Object.values(snapshot.inputRequests).map((request) => request.method)
          throw new MCPTaskInputRequiredError(
            `MCP task '${taskId}' on server '${serverName}' requires client input (${methods.join(', ') || 'unknown'}), which Gambit does not support. The task was cancelled.`,
          )
        }
      },
    })
    switch (terminal.status) {
      case 'completed':
        return terminal.result as unknown as CallToolResult
      case 'failed':
        throw new Error(
          `MCP task '${taskId}' on server '${serverName}' failed (code ${terminal.error.code}): ${terminal.error.message}`,
        )
      case 'cancelled':
        throw new Error(
          `MCP task '${taskId}' on server '${serverName}' was cancelled${terminal.statusMessage ? `: ${terminal.statusMessage}` : '.'}`,
        )
    }
  } catch (error) {
    if (error instanceof MCPTaskInputRequiredError || options?.signal?.aborted) {
      await connection.tasks.cancel(taskId).catch(() => undefined)
    }
    throw error
  }
}

type MCPContentBlock = CallToolResult['content'][number] | PromptMessage['content']

function formatContentBlock(item: MCPContentBlock): string {
  switch (item.type) {
    case 'text':
      return item.text
    case 'image':
      return `[image ${item.mimeType}] (${item.data.length} bytes base64)`
    case 'audio':
      return `[audio ${item.mimeType}] (${item.data.length} bytes base64)`
    case 'resource_link': {
      const details = [item.description, item.mimeType].filter(Boolean).join(', ')
      return `[resource ${item.uri}] ${item.name}${details ? ` (${details})` : ''}`
    }
    case 'resource': {
      const resource = item.resource
      const mime = resource.mimeType ? ` ${resource.mimeType}` : ''
      if ('text' in resource && typeof resource.text === 'string') {
        return resource.text
      }
      const blob = 'blob' in resource && typeof resource.blob === 'string' ? resource.blob : ''
      return `[binary resource${mime} ${resource.uri}] (${blob.length} bytes base64)`
    }
    default:
      return JSON.stringify(item)
  }
}

export function flattenCallToolResult(result: CallToolResult): string {
  const isStructured = result.structuredContent !== undefined
  const content = Array.isArray(result.content) ? result.content : []

  let body: string
  if (isStructured) {
    // Servers should also mirror structured results into a text block for
    // backwards compatibility; prefer the structured value to avoid repeating it.
    body = JSON.stringify(result.structuredContent, null, 2)
  } else {
    body = content.map((item) => formatContentBlock(item)).join('\n')
  }

  if (result.isError) {
    return body ? `MCP tool reported an error:\n${body}` : 'MCP tool reported an error.'
  }
  return body
}

function formatPromptMessages(messages: PromptMessage[]): string {
  return messages.map((message) => `${message.role}: ${formatContentBlock(message.content)}`).join('\n')
}

// --- Built-in meta tools for managing MCP servers ---

const listMCPResourcesSchema = z.object({
  serverName: z.string().describe('Configured enabled MCP server name from list-mcp-servers.'),
})

const listMCPResourcesTool: ToolDefinition<typeof listMCPResourcesSchema, string> = {
  id: 'list-mcp-resources',
  readOnly: true,
  displayName: 'List MCP Resources',
  description:
    'List resource handles exposed by a configured MCP server. Returns mcp:// URIs to pass to read-mcp-resource. For parameterized resources, use list-mcp-resource-templates.',
  inputSchema: listMCPResourcesSchema,
  execute: async ({ serverName }, context) => {
    const { client } = await getOrCreateMCPClient(serverName)
    const result = await client.listResources(undefined, { signal: context.signal })
    const formatted = result.resources.map((resource) => ({
      uri: formatResourceUri(serverName, resource.uri),
      name: resource.name ?? resource.uri,
      ...(resource.title !== undefined ? { title: resource.title } : {}),
      description: resource.description ?? undefined,
      mimeType: resource.mimeType ?? undefined,
      ...(resource.annotations !== undefined ? { annotations: resource.annotations } : {}),
    }))
    return JSON.stringify(formatted, null, 2)
  },
}

const listMCPResourceTemplatesSchema = z.object({
  serverName: z.string().describe('Configured enabled MCP server name from list-mcp-servers.'),
})

const listMCPResourceTemplatesTool: ToolDefinition<typeof listMCPResourceTemplatesSchema, string> = {
  id: 'list-mcp-resource-templates',
  readOnly: true,
  displayName: 'List MCP Resource Templates',
  description:
    'List URI templates for parameterized resources exposed by a configured MCP server. Fill in the template and read the concrete URI with read-mcp-resource.',
  inputSchema: listMCPResourceTemplatesSchema,
  execute: async ({ serverName }, context) => {
    const { client } = await getOrCreateMCPClient(serverName)
    const result = await client.listResourceTemplates(undefined, { signal: context.signal })
    const formatted = result.resourceTemplates.map((template) => ({
      uriTemplate: template.uriTemplate,
      name: template.name,
      ...(template.title !== undefined ? { title: template.title } : {}),
      ...(template.description !== undefined ? { description: template.description } : {}),
      ...(template.mimeType !== undefined ? { mimeType: template.mimeType } : {}),
      ...(template.annotations !== undefined ? { annotations: template.annotations } : {}),
    }))
    return JSON.stringify(formatted, null, 2)
  },
}

const readMCPResourceSchema = z.object({
  uri: z.string().describe('MCP resource URI returned by list-mcp-resources (format: mcp://server-name/resource-path).'),
})

const readMCPResourceTool: ToolDefinition<typeof readMCPResourceSchema, string> = {
  id: 'read-mcp-resource',
  displayName: 'Read MCP Resource',
  description: 'Read the contents of a specific MCP resource URI returned by list-mcp-resources.',
  inputSchema: readMCPResourceSchema,
  execute: async ({ uri }, context) => {
    const parsed = parseResourceUri(uri)
    if (!parsed) {
      throw new Error('Invalid MCP resource URI. Expected format: mcp://server-name/resource-path')
    }
    const { client } = await getOrCreateMCPClient(parsed.serverName)
    const result = await client.readResource({ uri: parsed.uri }, { signal: context.signal })
    const parts = result.contents.map((content) => {
      if ('text' in content) return content.text
      const mime = content.mimeType ? `${content.mimeType}, ` : ''
      return `Binary resource (${mime}base64): ${content.blob}`
    })
    return parts.join('\n')
  },
  getPermissionRequest: ({ uri }) => ({
    subject: `Read MCP resource ${uri}`,
    metadata: { uri, resourceUri: uri },
  }),
}

const listMCPToolsSchema = z.object({
  serverName: z.string().describe('Configured enabled MCP server name from list-mcp-servers.'),
})

const listMCPToolsTool: ToolDefinition<typeof listMCPToolsSchema, string> = {
  id: 'list-mcp-tools',
  readOnly: true,
  displayName: 'List MCP Tools',
  description:
    'List raw tool names, namespaced IDs, descriptions, input schemas, output schemas, and annotations exposed by a configured MCP server.',
  inputSchema: listMCPToolsSchema,
  execute: async ({ serverName }, context) => {
    const { client } = await getOrCreateMCPClient(serverName)
    const result = await client.listTools(undefined, { signal: context.signal })
    const formatted = result.tools.map((tool) => ({
      name: tool.name,
      namespacedId: formatMCPToolId(serverName, tool.name),
      ...(tool.title !== undefined ? { title: tool.title } : {}),
      description: tool.description ?? undefined,
      inputSchema: tool.inputSchema,
      ...(tool.outputSchema !== undefined ? { outputSchema: tool.outputSchema } : {}),
      ...(tool.annotations !== undefined ? { annotations: tool.annotations } : {}),
    }))
    return JSON.stringify(formatted, null, 2)
  },
}

const callMCPToolSchema = z.object({
  serverName: z.string().describe('Configured enabled MCP server name from list-mcp-servers.'),
  toolName: z.string().describe('Raw MCP tool name from list-mcp-tools, not the namespaced ID.'),
  arguments: z.record(z.string(), z.unknown()).default({}).describe('Arguments matching the MCP tool input schema.'),
})

const callMCPToolTool: ToolDefinition<typeof callMCPToolSchema, string> = {
  id: 'call-mcp-tool',
  displayName: 'Call MCP Tool',
  description:
    'Fallback generic caller for a tool on a configured MCP server. Use after list-mcp-tools; when an auto-discovered mcp__server__tool is available, call that direct tool instead for better schema guidance.',
  inputSchema: callMCPToolSchema,
  execute: async ({ serverName, toolName, arguments: args }, context) => {
    const connection = await getOrCreateMCPClient(serverName)
    const result = await callMCPTool(connection, serverName, { name: toolName, arguments: args }, { signal: context.signal })
    return flattenCallToolResult(result)
  },
  getPermissionRequest: ({ serverName, toolName }) => ({
    subject: `Call MCP tool ${serverName}:${toolName}`,
    metadata: { serverName, toolName },
  }),
}

const listMCPPromptsSchema = z.object({
  serverName: z.string().describe('Configured enabled MCP server name from list-mcp-servers.'),
})

const listMCPPromptsTool: ToolDefinition<typeof listMCPPromptsSchema, string> = {
  id: 'list-mcp-prompts',
  readOnly: true,
  displayName: 'List MCP Prompts',
  description:
    'List prompts exposed by a configured MCP server. Returns prompt names, titles, descriptions, and argument definitions to pass to get-mcp-prompt.',
  inputSchema: listMCPPromptsSchema,
  execute: async ({ serverName }, context) => {
    const { client } = await getOrCreateMCPClient(serverName)
    const result = await client.listPrompts(undefined, { signal: context.signal })
    const formatted = result.prompts.map((prompt) => ({
      name: prompt.name,
      ...(prompt.title !== undefined ? { title: prompt.title } : {}),
      ...(prompt.description !== undefined ? { description: prompt.description } : {}),
      ...(prompt.arguments !== undefined ? { arguments: prompt.arguments } : {}),
    }))
    return JSON.stringify(formatted, null, 2)
  },
}

const getMCPPromptSchema = z.object({
  serverName: z.string().describe('Configured enabled MCP server name from list-mcp-servers.'),
  name: z.string().describe('Prompt name from list-mcp-prompts.'),
  arguments: z.record(z.string(), z.string()).optional().describe('String arguments for the prompt placeholders.'),
})

const getMCPPromptTool: ToolDefinition<typeof getMCPPromptSchema, string> = {
  id: 'get-mcp-prompt',
  displayName: 'Get MCP Prompt',
  description: 'Fetch a prompt from a configured MCP server using a name from list-mcp-prompts and optional string arguments.',
  inputSchema: getMCPPromptSchema,
  execute: async ({ serverName, name, arguments: args }, context) => {
    const { client } = await getOrCreateMCPClient(serverName)
    const result = await client.getPrompt({ name, arguments: args }, { signal: context.signal })
    const header = result.description ? `${result.description}\n` : ''
    return `${header}${formatPromptMessages(result.messages)}`
  },
  getPermissionRequest: ({ serverName, name }) => ({
    subject: `Get MCP prompt ${serverName}:${name}`,
    metadata: { serverName, promptName: name },
  }),
}

const listMCPServersSchema = z.object({
  includeDisabled: z.boolean().optional().default(false).describe('Include disabled servers in the returned configuration list.'),
})

const listMCPServersTool: ToolDefinition<typeof listMCPServersSchema, string> = {
  id: 'list-mcp-servers',
  readOnly: true,
  displayName: 'List MCP Servers',
  description: 'List configured MCP servers, optionally including disabled entries. Use when the server name is unknown.',
  inputSchema: listMCPServersSchema,
  execute: async ({ includeDisabled }) => {
    const servers = listMCPServerConfigs({ enabledOnly: !includeDisabled })
    const formatted = servers.map((config) => ({
      name: config.name,
      type: config.type,
      enabled: config.enabled,
      ...(config.type === 'stdio' ? { command: config.command, args: config.args ?? [], ...(config.cwd ? { cwd: config.cwd } : {}) } : {}),
      ...(config.type === 'streamable-http' ? { url: config.url } : {}),
      hasAuth: Boolean(config.auth && Object.keys(config.auth).length > 0),
    }))
    return JSON.stringify(formatted, null, 2)
  },
}

const addMCPServerSchema = z.object({
  name: z.string().describe('Unique config name used by MCP resource and tool calls.'),
  type: z.enum(['stdio', 'streamable-http']).describe('Transport type.'),
  command: z.string().optional().describe('Executable command for stdio transport; required when type is stdio.'),
  args: z.array(z.string()).optional().describe('Command arguments for stdio transport.'),
  cwd: z.string().optional().describe('Working directory for stdio transport.'),
  url: z.string().optional().describe('Server URL for streamable-http transport; required when type is streamable-http.'),
  env: z.record(z.string(), z.string()).optional().describe('Additional environment variables for stdio transport.'),
  headers: z.record(z.string(), z.string()).optional().describe('Additional HTTP headers for streamable-http requests.'),
  bearerToken: z.string().optional().describe('Bearer token for streamable-http Authorization header.'),
  apiKey: z.string().optional().describe('API key value for streamable-http requests.'),
  apiKeyHeader: z.string().optional().describe('Header name for the API key. Defaults to X-API-Key.'),
  enabled: z.boolean().optional().default(true).describe('Whether the server is enabled after saving.'),
})

const addMCPServerTool: ToolDefinition<typeof addMCPServerSchema, string> = {
  id: 'add-mcp-server',
  displayName: 'Add MCP Server',
  description:
    'Add or replace an MCP server configuration. stdio requires command; streamable-http requires url. Use list-mcp-tools or list-mcp-resources after saving to verify.',
  inputSchema: addMCPServerSchema,
  execute: async (input) => {
    if (input.type === 'stdio' && !input.command) {
      throw new Error("stdio transport requires 'command'.")
    }
    if (input.type === 'streamable-http' && !input.url) {
      throw new Error("streamable-http transport requires 'url'.")
    }

    const auth: MCPServerConfig['auth'] = {}
    if (input.bearerToken) auth.bearerToken = input.bearerToken
    if (input.apiKey) {
      auth.apiKey = input.apiKey
      if (input.apiKeyHeader) auth.headerName = input.apiKeyHeader
    }
    if (input.headers && Object.keys(input.headers).length > 0) {
      auth.customHeaders = input.headers
    }

    const config: MCPServerConfig = {
      name: input.name,
      type: input.type,
      command: input.command,
      args: input.args,
      cwd: input.cwd,
      url: input.url,
      env: input.env,
      enabled: input.enabled ?? true,
    }
    if (Object.keys(auth).length > 0) config.auth = auth

    await cleanupMCPClient(input.name)
    addMCPServer(config)
    return `MCP server '${input.name}' saved.`
  },
  getPermissionRequest: ({ name, type, command, url }) => ({
    subject: `Add MCP server: ${name} (${type})`,
    metadata: { name, type, command, url },
  }),
}

const removeMCPServerSchema = z.object({
  name: z.string().describe('Configured MCP server name to remove.'),
})

const removeMCPServerTool: ToolDefinition<typeof removeMCPServerSchema, string> = {
  id: 'remove-mcp-server',
  displayName: 'Remove MCP Server',
  description: 'Remove an MCP server configuration and close any cached client connection.',
  inputSchema: removeMCPServerSchema,
  execute: async ({ name }) => {
    const server = getMCPServer(name)
    if (!server) throw new Error(`MCP server '${name}' not found.`)
    await cleanupMCPClient(name)
    removeMCPServer(name)
    return `MCP server '${name}' removed.`
  },
  getPermissionRequest: ({ name }) => ({
    subject: `Remove MCP server: ${name}`,
    metadata: { name },
  }),
}

const toggleMCPServerSchema = z.object({
  name: z.string().describe('Configured MCP server name to enable or disable.'),
  enabled: z.boolean().describe('true to enable the server, false to disable it.'),
})

const toggleMCPServerTool: ToolDefinition<typeof toggleMCPServerSchema, string> = {
  id: 'toggle-mcp-server',
  displayName: 'Toggle MCP Server',
  description: 'Enable or disable a configured MCP server and refresh its cached client connection.',
  inputSchema: toggleMCPServerSchema,
  execute: async ({ name, enabled }) => {
    const server = getMCPServer(name)
    if (!server) throw new Error(`MCP server '${name}' not found.`)
    await cleanupMCPClient(name)
    updateMCPServer(name, { enabled })
    return `MCP server '${name}' ${enabled ? 'enabled' : 'disabled'}.`
  },
  getPermissionRequest: ({ name, enabled }) => ({
    subject: `${enabled ? 'Enable' : 'Disable'} MCP server: ${name}`,
    metadata: { name, enabled },
  }),
}

export const mcpManagementTools: AnyToolDefinition[] = [
  listMCPResourcesTool,
  listMCPResourceTemplatesTool,
  readMCPResourceTool,
  listMCPToolsTool,
  callMCPToolTool,
  listMCPPromptsTool,
  getMCPPromptTool,
  listMCPServersTool,
  addMCPServerTool,
  removeMCPServerTool,
  toggleMCPServerTool,
].map((definition: AnyToolDefinition) => ({ ...definition, onDemand: true }))

// --- Auto-discovered MCP tools ---

type MCPListToolsEntry = Awaited<ReturnType<Client['listTools']>>['tools'][number]

interface DiscoveredTool {
  serverName: string
  tool: MCPListToolsEntry
}

const MAX_JSON_SCHEMA_TRANSLATION_DEPTH = 8

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Translate an MCP JSON Schema fragment to a zod validator. Maps the common
 * cases (primitive types, enums, arrays, objects with required fields) to real
 * validators so tool inputs are actually validated, and falls back to
 * z.unknown() for anything exotic (e.g. anyOf/oneOf compositions).
 */
export function jsonSchemaToZod(schema: unknown, depth = 0): ZodTypeAny {
  if (!isPlainObject(schema) || depth > MAX_JSON_SCHEMA_TRANSLATION_DEPTH) {
    return z.unknown()
  }

  let result = translateJsonSchemaValue(schema, depth)
  if (typeof schema.description === 'string' && schema.description) {
    result = result.describe(schema.description)
  }
  return result
}

function translateJsonSchemaValue(schema: Record<string, unknown>, depth: number): ZodTypeAny {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return translateEnum(schema.enum)
  }

  if (typeof schema.const === 'string' || typeof schema.const === 'number' || typeof schema.const === 'boolean') {
    return z.literal(schema.const)
  }

  const type = schema.type
  if (Array.isArray(type)) {
    const members = type
      .filter((entry): entry is string => typeof entry === 'string')
      .map((entry) => translateJsonSchemaValue({ ...schema, type: entry }, depth))
    if (members.length === 0) return z.unknown()
    if (members.length === 1) return members[0]!
    return z.union([members[0]!, members[1]!, ...members.slice(2)])
  }

  switch (type) {
    case 'string':
      return z.string()
    // Models commonly emit stringified numbers ("5"); coercing avoids a retry
    // round-trip while still rejecting non-numeric strings (NaN fails).
    // Booleans stay strict: z.coerce.boolean() treats any non-empty string
    // (including "false") as true, which is unsafe.
    case 'number':
      return z.coerce.number()
    case 'integer':
      return z.coerce.number().int()
    case 'boolean':
      return z.boolean()
    case 'null':
      return z.null()
    case 'array':
      return z.array(jsonSchemaToZod(schema.items, depth + 1))
    case 'object':
      return translateObjectSchema(schema, depth)
    default:
      return z.unknown()
  }
}

function translateEnum(values: unknown[]): ZodTypeAny {
  const stringValues = values.filter((value): value is string => typeof value === 'string')
  if (stringValues.length === values.length && stringValues.length > 0) {
    return z.enum(stringValues as [string, ...string[]])
  }

  const literalValues = values.filter(
    (value): value is string | number | boolean => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean',
  )
  if (literalValues.length !== values.length || literalValues.length === 0) {
    return z.unknown()
  }
  const literals = literalValues.map((value) => z.literal(value))
  if (literals.length === 1) return literals[0]!
  return z.union([literals[0]!, literals[1]!, ...literals.slice(2)])
}

function translateObjectSchema(schema: Record<string, unknown>, depth: number): ZodTypeAny {
  const properties = isPlainObject(schema.properties) ? schema.properties : null
  if (!properties || Object.keys(properties).length === 0) {
    return schema.additionalProperties === false
      ? z.object({})
      : z.record(z.string(), z.unknown())
  }

  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((key) => typeof key === 'string') : [])
  const shape: Record<string, ZodTypeAny> = {}
  for (const [key, raw] of Object.entries(properties)) {
    let fieldSchema = jsonSchemaToZod(raw, depth + 1)
    if (!required.has(key)) fieldSchema = fieldSchema.optional()
    shape[key] = fieldSchema
  }

  const objectSchema = z.object(shape)
  // Keep passthrough only when additionalProperties isn't explicitly false.
  return schema.additionalProperties === false ? objectSchema : objectSchema.passthrough()
}

export function buildZodSchemaForTool(tool: MCPListToolsEntry): ZodTypeAny {
  const jsonSchema = tool.inputSchema as Record<string, unknown> | undefined
  const properties = isPlainObject(jsonSchema?.properties) ? jsonSchema?.properties : undefined
  if (!jsonSchema || !properties || Object.keys(properties).length === 0) {
    return z.record(z.string(), z.unknown()).describe('Arguments for this MCP tool.').default({})
  }

  return jsonSchemaToZod({ ...jsonSchema, type: 'object' })
}

/** Tool annotations are untrusted server hints (spec security note); display only. */
function pickAnnotationHints(tool: Tool): Record<string, unknown> {
  const annotations = tool.annotations
  if (!annotations) return {}
  const hints: Record<string, unknown> = {}
  if (annotations.readOnlyHint !== undefined) hints.readOnlyHint = annotations.readOnlyHint
  if (annotations.destructiveHint !== undefined) hints.destructiveHint = annotations.destructiveHint
  if (annotations.idempotentHint !== undefined) hints.idempotentHint = annotations.idempotentHint
  if (annotations.openWorldHint !== undefined) hints.openWorldHint = annotations.openWorldHint
  return hints
}

function buildDiscoveredToolDefinition({ serverName, tool }: DiscoveredTool): AnyToolDefinition {
  const id = formatMCPToolId(serverName, tool.name)
  const inputSchema = buildZodSchemaForTool(tool)
  const displayName = tool.annotations?.title ?? tool.title ?? tool.name
  const baseDescription = tool.description
    ? `[MCP ${serverName}] ${tool.description}`
    : `Call the '${tool.name}' tool on MCP server '${serverName}'.`
  const description = `${baseDescription} Auto-discovered MCP tool; pass only arguments defined by its input schema.`

  return {
    id,
    displayName: `${serverName}: ${displayName}`,
    description,
    inputSchema,
    execute: async (parsed: unknown, context: ToolExecutionContext) => {
      const connection = await getOrCreateMCPClient(serverName)
      // Discovered schemas are runtime-dynamic by nature (MCP servers supply
      // arbitrary JSON Schema); narrow the validated input to a record here.
      const args: Record<string, unknown> = isPlainObject(parsed) ? parsed : {}
      const result = await callMCPTool(connection, serverName, { name: tool.name, arguments: args }, { signal: context.signal })
      return flattenCallToolResult(result)
    },
    getPermissionRequest: (input) => ({
      subject: `Call MCP tool ${serverName}:${tool.name}`,
      // Annotation hints are passed through for display/audit only; they never
      // bypass the permission gate because server-supplied annotations are untrusted.
      metadata: { serverName, toolName: tool.name, arguments: input, ...pickAnnotationHints(tool) },
    }),
  }
}

export async function discoverMCPTools(options: { timeoutMs?: number } = {}): Promise<AnyToolDefinition[]> {
  const timeoutMs = options.timeoutMs ?? 5000
  const servers = Object.values(listEnabledMCPServers())
  if (servers.length === 0) return []

  const now = Date.now()
  const results = await Promise.allSettled(
    servers.map(async (server): Promise<AnyToolDefinition[]> => {
      const cached = discoveryCache.get(server.name)
      if (cached?.tools) return cached.tools
      if (cached?.failureExpiresAt && cached.failureExpiresAt > now) {
        throw new Error(`MCP server '${server.name}' is in failure cooldown.`)
      }

      try {
        const { client } = await withTimeout(getOrCreateMCPClient(server.name), timeoutMs, `connect to MCP server '${server.name}'`)
        const listing = await withTimeout(client.listTools(undefined), timeoutMs, `list tools for MCP server '${server.name}'`)
        const tools = listing.tools.map((tool) => buildDiscoveredToolDefinition({ serverName: server.name, tool }))
        discoveryCache.set(server.name, { tools })
        return tools
      } catch (error) {
        discoveryCache.set(server.name, { failureExpiresAt: now + DISCOVERY_FAILURE_TTL_MS })
        throw error
      }
    }),
  )

  const discovered: AnyToolDefinition[] = []
  for (const [index, result] of results.entries()) {
    if (result.status === 'fulfilled') {
      discovered.push(...result.value)
    } else {
      reportWarning(`Failed to discover MCP tools for '${servers[index]?.name}':`, result.reason)
    }
  }
  return discovered
}

async function withTimeout<T>(promise: Promise<T>, ms: number, description: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms while trying to ${description}.`)), ms)
  })
  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
