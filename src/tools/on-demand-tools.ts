import { InvalidToolInputError, NoSuchToolError, tool, type ToolCallRepairFunction, type ToolSet } from 'ai'
import { z, ZodError } from 'zod'

import { maxDirectMcpTokens } from '../config'
import type { AnyToolDefinition } from './tool-types'

/**
 * Tools the model only knows by name until it needs them. Their definitions
 * would otherwise be sent with every request, and servers can have hundreds.
 *
 * The model reads a definition with `findTools` and calls the tool through
 * `useTool`. Adding found tools to the request would read more simply, but
 * tools come first in it, so each one would cost the whole prompt cache.
 */

export const FIND_TOOLS_ID = 'findTools'
export const USE_TOOL_ID = 'useTool'

/** With less than this to save, a detour is not worth it. */
const MIN_SAVED_TOKENS = 500
const MAX_FOUND = 5
const MAX_SUGGESTED = 10
/** For one answer. Some servers describe a single tool in thousands of characters. */
const MAX_FOUND_CHARS = 30_000
/** Beyond this a server's tools are left to the search. */
const MAX_LISTED_PER_SERVER = 80

const definitionTexts = new WeakMap<AnyToolDefinition, string>()

/** A tool the way the model gets to see it. */
function describeDefinition(definition: AnyToolDefinition): string {
  const known = definitionTexts.get(definition)
  if (known) return known
  let parameters: unknown = {}
  try {
    const { $schema: _dialect, ...schema } = z.toJSONSchema(definition.inputSchema, { io: 'input', unrepresentable: 'any' })
    parameters = schema
  } catch {
    // Its arguments are still checked when it is called.
  }
  const text = JSON.stringify({ name: definition.id, description: definition.description, parameters })
  definitionTexts.set(definition, text)
  return text
}

export function countDefinitionTokens(definitions: readonly AnyToolDefinition[]): number {
  return definitions.reduce((sum, definition) => sum + Math.ceil(describeDefinition(definition).length / 4), 0)
}

/** `mcp__github__` of `mcp__github__create_issue`. */
function getServerPrefix(id: string): string | null {
  return /^mcp__.+?__/.exec(id)?.[0] ?? null
}

/** Which tools go into every request, and which are only named there. */
export function splitTools(
  definitions: readonly AnyToolDefinition[],
  maxServerTokens = maxDirectMcpTokens,
): { direct: AnyToolDefinition[]; onDemand: AnyToolDefinition[] } {
  const hasManyServerTools = countDefinitionTokens(definitions.filter(({ id }) => getServerPrefix(id))) > maxServerTokens
  const isOnDemand = (definition: AnyToolDefinition) =>
    Boolean(definition.onDemand || (hasManyServerTools && getServerPrefix(definition.id)))
  const onDemand = definitions.filter(isOnDemand)
  if (countDefinitionTokens(onDemand) < MIN_SAVED_TOKENS) return { direct: [...definitions], onDemand: [] }
  return { direct: definitions.filter((definition) => !isOnDemand(definition)), onDemand }
}

function listNames(definitions: readonly AnyToolDefinition[]): string {
  const servers = new Map<string, string[]>()
  const others: string[] = []
  for (const { id } of definitions) {
    const prefix = getServerPrefix(id)
    if (prefix) servers.set(prefix, [...(servers.get(prefix) ?? []), id.slice(prefix.length)])
    else others.push(id)
  }
  return [
    ...(others.length > 0 ? [`- ${others.join(', ')}`] : []),
    ...[...servers].map(([prefix, names]) => {
      const hidden = names.length - MAX_LISTED_PER_SERVER
      return `- ${prefix}*: ${names.slice(0, MAX_LISTED_PER_SERVER).join(', ')}${hidden > 0 ? `, and ${hidden} more to search for` : ''}`
    }),
  ].join('\n')
}

function splitWords(text: string): string[] {
  return text.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

/** Best matches first. A word in the name counts for more than one in the description. */
export function searchTools(definitions: readonly AnyToolDefinition[], query: string): AnyToolDefinition[] {
  const wanted = [...new Set(splitWords(query))]
  const score = ({ id, description }: AnyToolDefinition): number => {
    const name = splitWords(id)
    const words = new Set(splitWords(description))
    return wanted.reduce((sum, word) =>
      sum + (name.includes(word) ? 3 : name.some((part) => part.startsWith(word)) ? 2 : 0) + (words.has(word) ? 1 : 0), 0)
  }
  return definitions
    .map((definition) => ({ definition, points: score(definition) }))
    .filter(({ points }) => points > 0)
    .sort((left, right) => right.points - left.points)
    .map(({ definition }) => definition)
}

function resolveName(definitions: readonly AnyToolDefinition[], name: string): AnyToolDefinition | undefined {
  const exact = definitions.find(({ id }) => id === name)
  if (exact) return exact
  // The list leaves out the prefix, so the model may as well.
  const short = definitions.filter(({ id }) => id.slice(getServerPrefix(id)?.length ?? 0) === name)
  return short.length === 1 ? short[0] : undefined
}

function describeUnknown(definitions: readonly AnyToolDefinition[], name: string): string {
  const similar = searchTools(definitions, name).slice(0, MAX_FOUND).map(({ id }) => id)
  return `There is no tool "${name}".${similar.length > 0 ? ` Similar: ${similar.join(', ')}` : ` ${FIND_TOOLS_ID} lists what there is.`}`
}

const findToolsSchema = z.object({
  names: z.array(z.string()).optional().describe('Names from the list. Ask for all you expect to need at once.'),
  query: z.string().optional().describe('Words to search names and descriptions for, when no name fits.'),
})

export function findTools(definitions: readonly AnyToolDefinition[], { names = [], query }: z.infer<typeof findToolsSchema>): string {
  const wanted = names.map((name) => ({ name, definition: resolveName(definitions, name) }))
  const matches = query?.trim() ? searchTools(definitions, query) : []
  const found = [...new Set([...wanted.flatMap(({ definition }) => definition ?? []), ...matches.slice(0, MAX_FOUND)])]
  const others = matches.slice(MAX_FOUND, MAX_FOUND + MAX_SUGGESTED).filter((definition) => !found.includes(definition))
  let chars = 0
  const shown = found.filter((definition, index) => (chars += describeDefinition(definition).length) <= MAX_FOUND_CHARS || index === 0)
  const left = found.filter((definition) => !shown.includes(definition))
  return [
    ...shown.map(describeDefinition),
    left.length > 0 && `Too long for one answer, ask again for: ${left.map(({ id }) => id).join(', ')}`,
    ...wanted.filter(({ definition }) => !definition).map(({ name }) => describeUnknown(definitions, name)),
    query?.trim() && matches.length === 0 && `Nothing matches "${query}".`,
    others.length > 0 && `Also matching: ${others.map(({ id }) => id).join(', ')}`,
    found.length > 0 ? `Call them with ${USE_TOOL_ID}.` : names.length === 0 && !query?.trim() && 'Give the names of tools, or a query.',
  ].filter(Boolean).join('\n\n')
}

/** The two tools that stand in for all of `definitions`. */
export function createOnDemandTools(
  definitions: readonly AnyToolDefinition[],
  execute: (toolId: string, input: unknown, toolCallId: string) => Promise<unknown>,
): ToolSet {
  const tools: ToolSet = {
    [FIND_TOOLS_ID]: tool({
      description: `Get the description and parameters of tools that are not in your tool list. Then call them with ${USE_TOOL_ID}. What you got stays valid for the conversation.\n\nAvailable:\n${listNames(definitions)}`,
      inputSchema: findToolsSchema,
      execute: async (input) => findTools(definitions, input),
    }),
    [USE_TOOL_ID]: tool({
      description: `Call a tool that is not in your tool list. Get its parameters from ${FIND_TOOLS_ID} first.`,
      inputSchema: z.object({
        name: z.string().describe(`Full name, as given by ${FIND_TOOLS_ID}.`),
        arguments: z.record(z.string(), z.unknown()).default({}).describe('Arguments that fit its parameters.'),
      }),
      execute: async ({ name, arguments: input }, { toolCallId }) => {
        const definition = definitions.find(({ id }) => id === name)
        if (!definition) throw new Error(describeUnknown(definitions, name))
        try {
          return await execute(name, input, toolCallId)
        } catch (error) {
          if (!(error instanceof ZodError)) throw error
          throw new Error(`These arguments do not fit:\n${z.prettifyError(error)}\n\nThe tool is:\n${describeDefinition(definition)}`)
        }
      },
    }),
  }
  reachableTools.set(tools[USE_TOOL_ID]!, new Set(definitions.map(({ id }) => id)))
  return tools
}

/** What each `useTool` can call. */
const reachableTools = new WeakMap<ToolSet[string], ReadonlySet<string>>()

function parseRecord(text: unknown): Record<string, unknown> | null {
  if (typeof text !== 'string') return null
  try {
    const value: unknown = JSON.parse(text.trim() || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  } catch {
    return null
  }
}

/**
 * Models call a tool they have read about by its own name, or write the
 * arguments as text. Both are clear enough to go through.
 */
export const repairToolCall: ToolCallRepairFunction<ToolSet> = async ({ toolCall, tools, error }) => {
  const useTool = tools[USE_TOOL_ID]
  const input = parseRecord(toolCall.input)
  if (!useTool || !input) return null
  if (NoSuchToolError.isInstance(error) && reachableTools.get(useTool)?.has(toolCall.toolName)) {
    return { ...toolCall, toolName: USE_TOOL_ID, input: JSON.stringify({ name: toolCall.toolName, arguments: input }) }
  }
  if (InvalidToolInputError.isInstance(error) && toolCall.toolName === USE_TOOL_ID) {
    const args = parseRecord(input.arguments)
    return args && { ...toolCall, input: JSON.stringify({ ...input, arguments: args }) }
  }
  return null
}

/** The tool a call is really about, for showing and recording it. */
export function unwrapToolCall<Part extends { toolName?: string; input?: unknown }>(part: Part): Part & { onDemand?: boolean } {
  if (part.toolName !== USE_TOOL_ID) return part
  const { name, arguments: input = {} } = (part.input ?? {}) as { name?: unknown; arguments?: unknown }
  return typeof name === 'string' ? { ...part, toolName: name, input, onDemand: true } : part
}

/** The reverse of `unwrapToolCall`: the call as the model made it. */
export function wrapToolCall(name: string, input: unknown): { toolName: string; input: unknown } {
  return { toolName: USE_TOOL_ID, input: { name, arguments: input } }
}
