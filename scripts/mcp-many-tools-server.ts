/** MCP test server with as many tools as larger real ones have. */
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { z } from 'zod'

const NOUNS = ['issue', 'comment', 'label', 'branch', 'release', 'milestone', 'review', 'workflow', 'secret', 'webhook']
const VERBS = ['create', 'update', 'list', 'get']

function createServer(): McpServer {
  const server = new McpServer({ name: 'gambit-mcp-many-tools', version: '1.0.0' }, { capabilities: { tools: {} } })
  for (const noun of NOUNS) {
    for (const verb of VERBS) {
      server.registerTool(
        `${verb}_${noun}`,
        {
          description: `Use this to ${verb} a ${noun} in a repository. The repository is given by its owner and name.`,
          inputSchema: z.object({
            owner: z.string().describe('Account that owns the repository.'),
            repo: z.string().describe('Name of the repository, without the owner.'),
            title: z.string().optional().describe(`Title of the ${noun}.`),
            page: z.number().int().optional().describe('Page of the results, starting at 1.'),
          }),
        },
        async (input) => ({ content: [{ type: 'text', text: `${verb}_${noun} done: ${JSON.stringify(input)}` }] }),
      )
    }
  }
  return server
}

serveStdio(createServer)
