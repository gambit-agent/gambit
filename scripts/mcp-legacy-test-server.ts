/**
 * Legacy-only (2025-era) MCP test server: answers `initialize` and tools/*,
 * rejects `server/discover`, so a modern client must fall back to the
 * initialize handshake.
 */
import { createInterface } from 'node:readline'

interface JsonRpcRequest {
  jsonrpc: '2.0'
  id?: string | number
  method?: string
  params?: Record<string, unknown>
}

const tools = [
  {
    name: 'legacy-echo',
    description: 'Echoes text from a legacy server.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
  },
]

function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function handle(message: JsonRpcRequest): void {
  if (message.id === undefined) return
  const id = message.id

  switch (message.method) {
    case 'initialize': {
      const requested = typeof message.params?.protocolVersion === 'string' ? message.params.protocolVersion : '2025-11-25'
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requested,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'gambit-legacy-test-server', version: '1.0.0' },
        },
      })
      return
    }
    case 'tools/list':
      send({ jsonrpc: '2.0', id, result: { tools } })
      return
    case 'tools/call': {
      const args = (message.params?.arguments ?? {}) as Record<string, unknown>
      const name = message.params?.name
      if (name !== 'legacy-echo') {
        send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${String(name)}` } })
        return
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: `legacy:${String(args.text ?? '')}` }],
        },
      })
      return
    }
    default:
      send({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${String(message.method)}` },
      })
  }
}

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  try {
    handle(JSON.parse(trimmed) as JsonRpcRequest)
  } catch {
    // Ignore malformed input in the fixture.
  }
})
