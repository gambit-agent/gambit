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

const TOOL_NAME_ALIASES: Record<string, string> = {
  read: 'read',
  readfile: 'readFile',
  glob: 'glob',
  globfiles: 'globFiles',
  grep: 'grep',
  grepfiles: 'grepFiles',
  search: 'grep',
  searchfiles: 'searchFiles',
  write: 'write',
  writefile: 'writeFile',
  edit: 'edit',
  editfile: 'editFile',
  patch: 'patchFile',
  patchfile: 'patchFile',
  bash: 'bash',
  shell: 'bash',
  exec: 'bash',
  executeshell: 'executeShell',
  multiedit: 'edit',
  task: 'spawnAgent',
  agent: 'spawnAgent',
  skill: 'activateSkill',
  spawnagent: 'spawnAgent',
  runagents: 'runAgents',
  sendmessage: 'sendMessage',
  waitfortasks: 'waitForTasks',
  workflow: 'workflow',
  updatetodos: 'updateTodos',
  todowrite: 'updateTodos',
  webfetch: 'webFetch',
  websearch: 'webSearch',
  slashcommand: 'slashCommand',
  readtaskoutput: 'readTaskOutput',
  listtasks: 'listTasks',
  taskstatus: 'getTaskStatus',
  gettaskstatus: 'getTaskStatus',
  canceltask: 'cancelTask',
  writememory: 'writeMemory',
  deletememory: 'deleteMemory',
}

/** Resolve a tool name written by a person, including Claude Code's names, to a tool id. */
export function resolveToolName(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return trimmed
  if (trimmed.startsWith('mcp__')) return trimmed
  const mapped = TOOL_NAME_ALIASES[trimmed.toLowerCase()]
  return mapped ?? trimmed
}
