import { z } from 'zod'

import { BUILT_IN_AGENT_NAMES } from '../../agents/agent-types'

export const readFileSchema = z.object({
  path: z
    .string()
    .describe('Workspace-relative file or directory path, or an absolute path inside an installed skill directory.'),
  offset: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Optional 1-indexed line or directory-entry offset. Defaults to 1.'),
  limit: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Optional maximum number of lines or directory entries to return. Defaults to 2000.'),
})

export const writeFileSchema = z.object({
  path: z.string().describe('Workspace-relative file path to create or overwrite.'),
  content: z.string().describe('Complete file contents. This overwrites the target file.'),
})

export const patchFileSchema = z.object({
  path: z
    .string()
    .describe('Optional single workspace-relative target path. Omit when the patch modifies multiple files.')
    .optional(),
  patch: z
    .string()
    .describe('Git-style unified diff. Supports update/create/delete/rename and multiple files; apply_patch format is rejected.'),
})

export const editFileSchema = z.object({
  path: z.string().describe('Workspace-relative file path to modify.'),
  oldString: z.string().describe('Exact text to replace. Must uniquely identify the intended edit unless replaceAll is true.'),
  newString: z.string().describe('Replacement text. Must be different from oldString.'),
  replaceAll: z.boolean().optional().describe('Replace all occurrences of oldString. Defaults to false.'),
})

export const executeShellSchema = z.object({
  command: z.string().describe('Command to execute using bash -lc from the workspace root.'),
  background: z.boolean().optional().describe('Return a task_id at once and let the command run on. Defaults to false.'),
  timeoutMs: z.number().int().positive().optional().describe('Optional timeout in milliseconds for foreground waits.'),
  workdir: z.string().optional().describe('Optional workspace-relative working directory. Defaults to the workspace root.'),
  cwd: z.string().optional().describe('Alias for workdir. Optional workspace-relative working directory.'),
})

export const searchFilesSchema = z.object({
  pattern: z.string().describe('Text or ripgrep-compatible regex pattern to search for.'),
  path: z.string().optional().describe('Optional workspace-relative directory or file to limit the search.'),
  glob: z.string().optional().describe('Optional ripgrep glob, for example "*.ts" or "src/**/*.tsx".'),
})

export const globFilesSchema = z.object({
  pattern: z.string().describe('Glob pattern to match file paths, for example "**/*.ts" or "src/**/*.tsx".'),
  path: z.string().optional().describe('Optional workspace-relative directory to search. Defaults to the workspace root.'),
})

export const slashCommandSchema = z.object({
  name: z
    .string()
    .describe("Slash command to execute, with or without leading slash. Example: 'context' or 'frontend/context'."),
  arguments: z
    .string()
    .describe('Arguments forwarded to the command; they populate $ARGUMENTS and positional placeholders like $1.')
    .optional(),
})

const createDelegationSchema = (customAgents: readonly string[]) => z.object({
  role: z
    .enum([...BUILT_IN_AGENT_NAMES, ...customAgents])
    .default('default')
    .describe('Delegated agent role: explorer is read-only, reviewer can read and run commands but not change files, worker can edit/run shell, default has the broad default tool set. Custom agents are listed in the tool description.'),
  prompt: z.string().trim().min(1).describe('Clear prompt for the delegated agent, including objective, relevant files, and constraints.'),
  description: z.string().trim().min(1).max(160).optional().describe('Task title shown in the drawer.'),
  isolation: z
    .enum(['worktree'])
    .optional()
    .describe('Give the agent its own git worktree, created from the last commit, so parallel edits cannot collide. Its result says how to bring the changes over.'),
})

const background = z.boolean().optional().describe('Return task IDs immediately. Defaults to waiting for results.')
export const createSpawnAgentSchema = (customAgents: readonly string[]) =>
  createDelegationSchema(customAgents).extend({ background })

export const createTeamMemberSchema = (customAgents: readonly string[]) =>
  createDelegationSchema(customAgents).omit({ description: true }).extend({
    name: z.string().trim().regex(/^[\w-]{1,24}$/, 'Use letters, digits, "-" and "_", 24 at most.').describe('Short name the others use to write to it, such as api or tests.'),
    prompt: z.string().trim().min(1).describe('What this member is responsible for, its files and its limits. Start with one line that tells the others.'),
  })

export const createRunAgentsSchema = (customAgents: readonly string[]) => z.object({
  agents: z.array(createDelegationSchema(customAgents)).min(1).max(20),
  background,
  concurrency: z.number().int().min(1).max(16).optional().describe('Concurrent agents in this batch. Defaults to 4.'),
})

export const sendMessageSchema = z.object({
  taskId: z.string().trim().min(1).describe('Task id of the agent, as returned when it was started.'),
  message: z.string().trim().min(1).describe('What the agent should know or do next.'),
  background: z
    .boolean()
    .optional()
    .describe('For a finished agent: return at once instead of waiting for its reply. Defaults to waiting.'),
})

export const workflowSchema = z.object({
  script: z
    .string()
    .describe(
      [
        'Required raw JavaScript workflow script, with no Markdown fences.',
        "First statement: export const meta = { name: 'short_snake_case', description: 'non-empty description' }.",
        'The orchestrator must be deterministic: Date.now(), new Date(), and Math.random() are unavailable.',
        'Use phase(title), agent(prompt, opts), parallel(thunks), pipeline(items, ...stages), log(message), args, cwd, process.cwd(), and budget.',
        'Call agent() or callTool(name, input) at least once.',
      ].join(' '),
    ),
  args: z.unknown().optional().describe('Optional JSON value exposed to the workflow script as global args.'),
  concurrency: z
    .number()
    .int()
    .min(1)
    .max(16)
    .optional()
    .describe('Maximum concurrent workflow agents and tool calls. Defaults to available CPU minus two, capped at 16.'),
  tokenBudget: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Optional rough token budget for workflow subagent outputs.'),
})

export const updateTodosSchema = z.object({
  todos: z.array(z.object({
    content: z.string().trim().min(1).max(200).describe('The step in a few words, such as "Add tests for the parser".'),
    status: z.enum(['pending', 'in_progress', 'completed']).describe('Keep one step in_progress, or several when agents work on them at once.'),
  })).max(50).describe('The complete list, in order.'),
})

export const webFetchSchema = z.object({
  url: z.string().trim().min(1).describe('Full address of the page, starting with https:// or http://.'),
  offset: z.number().int().nonnegative().optional().describe('Character to start from, to read on in a long page.'),
})

export const webSearchSchema = z.object({
  query: z.string().trim().min(1).max(400).describe('What to search for. Never include secrets or private data.'),
  count: z.number().int().min(1).max(10).optional().describe('Number of results. Defaults to 5.'),
  sites: z.array(z.string().trim().min(1)).max(10).optional().describe('Search only these sites, such as docs.python.org.'),
})

export const readTaskOutputSchema = z.object({
  taskId: z.string().describe('Task id to inspect.'),
  maxBytes: z
    .number()
    .int()
    .positive()
    .max(256 * 1024)
    .optional()
    .describe('Maximum recent output bytes to return. Defaults to 65536 and is capped at 262144.'),
})

export const listTasksSchema = z.object({})

export const getTaskStatusSchema = z.object({
  taskId: z.string().describe('Task id to inspect.'),
})

export const waitForTasksSchema = z.object({
  taskIds: z.array(z.string()).min(1).max(50).describe('Task ids to wait for.'),
  mode: z.enum(['any', 'all']).optional().describe('Return on the first finished task or wait for all (default).'),
  timeoutMs: z.number().int().positive().optional().describe('Optional timeout in milliseconds. Omit for no timeout.'),
})

export const cancelTaskSchema = z.object({
  taskId: z.string().describe('Task id to cancel.'),
})

export const writeMemorySchema = z.object({
  type: z
    .enum(['user', 'feedback', 'project', 'reference'])
    .default('feedback')
    .describe('user or feedback applies in every project; project or reference applies in this project only.'),
  name: z.string().trim().min(1).describe('Short stable name. Reuse an existing name to replace that memory.'),
  description: z
    .string()
    .trim()
    .min(1)
    .describe('One line stating the memory itself, specific enough to act on alone, e.g. "Write commit messages in Spanish".'),
  content: z.string().trim().min(1).describe('The full memory: the fact or rule, why it matters, and when it applies.'),
})

export const deleteMemorySchema = z.object({
  name: z.string().trim().min(1).describe('Name of the saved memory to forget, as listed under "Saved memories".'),
})

export const activateSkillSchema = z.object({
  name: z
    .string()
    .describe('Exact name of the skill to activate. Must match one of the skills listed in the tool description.'),
})
