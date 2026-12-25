import { isGlobalMemoryType } from '../../memory/memory-types'
import type { AnyToolDefinition, ToolDefinition, ToolExecutionContext } from '../tool-types'
import { deleteMemorySchema, writeMemorySchema } from './schemas'
import { summarizeBuiltInToolCompletion } from './utils'

function requireMemoryStore(context: ToolExecutionContext) {
  if (!context.memoryStore) {
    throw new Error('Memory store is not configured.')
  }
  return context.memoryStore
}

export function createMemoryTools(): AnyToolDefinition[] {
  const writeMemoryTool: ToolDefinition<typeof writeMemorySchema, string> = {
    id: 'writeMemory',
    displayName: 'Write Memory',
    description:
      'Save a memory that is loaded in every later session. Use it whenever the user asks you to remember something, and for non-derivable preferences, corrections and project context that will matter later. Reusing the name of a saved memory replaces it.',
    inputSchema: writeMemorySchema,
    requiredCapabilities: ['memory'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('writeMemory', context.input, result, context.artifactPath),
    execute: async (input, context) => {
      const { record, created } = await requireMemoryStore(context).save(input)
      const scope = isGlobalMemoryType(record.type) ? 'all projects' : 'this project'
      return `${created ? 'Saved' : 'Updated'} ${record.type} memory "${record.name}" (${scope}).`
    },
    getPermissionRequest: ({ name, type, description }) => ({
      subject: `Remember (${type}) ${name}: ${description}`,
      metadata: { name, type },
    }),
  }

  const deleteMemoryTool: ToolDefinition<typeof deleteMemorySchema, string> = {
    id: 'deleteMemory',
    displayName: 'Delete Memory',
    description:
      'Forget a saved memory. Use it when the user asks you to forget something or a memory turns out to be wrong.',
    inputSchema: deleteMemorySchema,
    requiredCapabilities: ['memory'],
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('deleteMemory', context.input, result, context.artifactPath),
    execute: async ({ name }, context) => {
      const record = await requireMemoryStore(context).remove(name)
      if (!record) {
        throw new Error(`No saved memory is named "${name}".`)
      }
      return `Forgot ${record.type} memory "${record.name}".`
    },
    getPermissionRequest: ({ name }) => ({
      subject: `Forget memory: ${name}`,
      metadata: { name },
    }),
  }

  return [writeMemoryTool, deleteMemoryTool]
}
