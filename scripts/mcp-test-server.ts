/**
 * Dual-era MCP test server used by the MCP client integration tests.
 * Speaks protocol 2026-07-28 to modern clients and 2025-era initialize to legacy clients.
 */
import {
  McpServer,
  ResourceTemplate,
  inputRequired,
} from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { InMemoryTaskStore, TasksExtension } from '@modelcontextprotocol/server/ext/tasks'
import { z } from 'zod'

function createServer(): McpServer {
  const store = new InMemoryTaskStore()
  const tasks = new TasksExtension(store, { defaultPollIntervalMs: 10 })
  const server = new McpServer(
    { name: 'gambit-mcp-test-server', version: '1.0.0' },
    {
      capabilities: {
        tools: { listChanged: true },
        resources: { listChanged: true },
        prompts: { listChanged: true },
      },
      extensions: [tasks],
    },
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

  server.registerTool(
    'structured',
    {
      description: 'Returns structured content.',
      inputSchema: z.object({ question: z.string() }),
      outputSchema: z.object({ answer: z.number(), tags: z.array(z.string()) }),
    },
    async ({ question }) => {
      const output = { answer: question.length, tags: ['structured'] }
      return {
        content: [{ type: 'text', text: JSON.stringify(output) }],
        structuredContent: output,
      }
    },
  )

  server.registerTool(
    'fail',
    {
      description: 'Always reports a tool execution error.',
      inputSchema: z.object({}),
    },
    async () => ({
      content: [{ type: 'text', text: 'boom' }],
      isError: true,
    }),
  )

  server.registerTool(
    'annotated',
    {
      title: 'Annotated Tool',
      description: 'Carries annotations.',
      inputSchema: z.object({}),
      annotations: {
        title: 'Read Things',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => ({
      content: [{ type: 'text', text: 'annotated result' }],
    }),
  )

  server.registerTool(
    'mutate-tools',
    {
      description: 'Registers late-tool and emits a tool list change notification.',
      inputSchema: z.object({}),
    },
    async () => {
      server.registerTool(
        'late-tool',
        {
          description: 'Registered after connect.',
          inputSchema: z.object({}),
        },
        async () => ({
          content: [{ type: 'text', text: 'late result' }],
        }),
      )
      server.sendToolListChanged()
      return {
        content: [{ type: 'text', text: 'tools mutated' }],
      }
    },
  )

  server.registerTool(
    'slow-task',
    {
      description: 'Runs as an MCP task and completes asynchronously.',
      inputSchema: z.object({ label: z.string() }),
    },
    async ({ label }, ctx) => {
      const task = await tasks.create(ctx)
      setTimeout(() => {
        void store.handle(task.taskId).complete({
          content: [{ type: 'text', text: `task done: ${label}` }],
        })
      }, 25)
      return task
    },
  )

  server.registerTool(
    'mrtr-step',
    {
      description: 'Uses requestState to require retried round trips.',
      inputSchema: z.object({ value: z.string() }),
    },
    async ({ value }, ctx) => {
      const state = ctx.mcpReq.requestState<string>()
      if (!state) return inputRequired({ requestState: `pending:${value}` })
      if (state === `pending:${value}`) return inputRequired({ requestState: `confirm:${value}` })
      return {
        content: [{ type: 'text', text: `mrtr complete: ${value}` }],
      }
    },
  )

  server.registerTool(
    'needs-elicitation',
    {
      description: 'Requires form-mode elicitation input from the client.',
      inputSchema: z.object({}),
    },
    async () =>
      inputRequired({
        inputRequests: {
          confirm: inputRequired.elicit({
            message: 'Confirm?',
            requestedSchema: z.object({ confirm: z.boolean() }),
          }),
        },
      }),
  )

  server.registerPrompt(
    'review',
    {
      title: 'Review Code',
      description: 'Asks the model to review a snippet.',
      argsSchema: z.object({ code: z.string() }),
    },
    ({ code }) => ({
      description: 'Code review prompt',
      messages: [
        {
          role: 'user',
          content: { type: 'text', text: `Review this code:\n${code}` },
        },
      ],
    }),
  )

  server.registerResource(
    'config',
    'config://app',
    {
      title: 'App config',
      description: 'Static config resource.',
      mimeType: 'text/plain',
    },
    async (uri) => ({
      contents: [{ uri: uri.href, text: 'mode=test' }],
    }),
  )

  server.registerResource(
    'notes',
    new ResourceTemplate('notes://{name}', { list: undefined }),
    {
      title: 'Notes',
      description: 'Parameterized notes resource.',
      mimeType: 'text/plain',
    },
    async (uri, { name }) => ({
      contents: [{ uri: uri.href, text: `note:${String(name)}` }],
    }),
  )

  return server
}

serveStdio(createServer)
