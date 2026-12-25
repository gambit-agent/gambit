/**
 * Legacy tool ids kept executable for old transcripts, prompts and plugins.
 * Anything that branches on a tool id should do so on `canonicalToolId(id)`
 * instead of listing the aliases again.
 */
const LEGACY_TOOL_ALIASES: Readonly<Record<string, string>> = {
  readFile: 'read',
  globFiles: 'glob',
  grepFiles: 'grep',
  searchFiles: 'grep',
  writeFile: 'write',
  editFile: 'edit',
  executeShell: 'bash',
}

export function canonicalToolId(toolId: string): string {
  return Object.hasOwn(LEGACY_TOOL_ALIASES, toolId) ? LEGACY_TOOL_ALIASES[toolId]! : toolId
}

const FILE_MUTATION_TOOLS = new Set(['write', 'edit', 'patchFile'])

/** Tools that write or edit workspace files. */
export function isFileMutationTool(toolId: string): boolean {
  return FILE_MUTATION_TOOLS.has(canonicalToolId(toolId))
}
