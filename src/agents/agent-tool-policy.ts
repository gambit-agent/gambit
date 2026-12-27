/** Tool IDs available to child agents when an agent definition does not narrow access further. */
export const agentToolIds = [
  'read',
  'glob',
  'grep',
  'edit',
  'write',
  'patchFile',
  'webFetch',
  'webSearch',
  'bash',
  'slashCommand',
  'readTaskOutput',
  'listTasks',
  'getTaskStatus',
  'waitForTasks',
  'cancelTask',
  'spawnAgent',
  'runAgents',
  'sendMessage',
  'workflow',
  'writeMemory',
  'activateSkill',
  'askUserQuestion',
] as const

export type AgentToolId = (typeof agentToolIds)[number]

/** Follow up on background work. */
export const taskToolIds: readonly AgentToolId[] = [
  'readTaskOutput',
  'listTasks',
  'getTaskStatus',
  'waitForTasks',
  'cancelTask',
]

/** Cannot change anything. */
export const readOnlyAgentToolIds: readonly AgentToolId[] = [
  'read',
  'glob',
  'grep',
  'webFetch',
  'webSearch',
  'readTaskOutput',
  'listTasks',
  'getTaskStatus',
  'waitForTasks',
]

/**
 * Reads the code and runs commands to prove a finding, but has no file
 * mutation tools. Temporary files belong outside the repository.
 */
export const reviewerToolIds: readonly AgentToolId[] = [
  'read',
  'glob',
  'grep',
  'bash',
  'webFetch',
  'webSearch',
  'readTaskOutput',
  'listTasks',
  'getTaskStatus',
  'waitForTasks',
  'cancelTask',
]
