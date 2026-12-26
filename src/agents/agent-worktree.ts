import { mkdir, realpath } from 'node:fs/promises'
import path from 'node:path'

import { getChildEnvObject } from '../lib/env'
import { createSerialQueue } from '../lib/serial-queue'
import { getUserGambitDirectory } from '../session/user-data-paths'

export interface AgentWorktree {
  /** Checkout the agent works in. */
  path: string
  /** The workspace inside it; differs when Gambit was opened in a subdirectory. */
  workspaceRoot: string
  branch: string
  /** Commit the worktree started from. */
  baseCommit: string
  repositoryRoot: string
}

export interface KeptWorktree {
  path: string
  branch: string
  changedFiles: string[]
  /** Tells the delegating agent where the work is and how to bring it over. */
  note: string
}

const MAX_LISTED_FILES = 30

async function git(cwd: string, args: string[]): Promise<string> {
  const child = Bun.spawn(['git', ...args], { cwd, stdout: 'pipe', stderr: 'pipe', env: getChildEnvObject() })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  if (exitCode !== 0) throw new Error(stderr.trim() || `git ${args[0]} exited with code ${exitCode}`)
  return stdout.trimEnd()
}

/** Agents of a batch start together, and git locks shared files while adding a worktree. */
const worktreeQueue = createSerialQueue()

export async function createAgentWorktree(workspaceRoot: string, runId: string): Promise<AgentWorktree> {
  let repositoryRoot: string
  let baseCommit: string
  try {
    repositoryRoot = path.resolve(await git(workspaceRoot, ['rev-parse', '--show-toplevel']))
    baseCommit = await git(workspaceRoot, ['rev-parse', '--verify', 'HEAD'])
  } catch (error) {
    throw new Error(
      `isolation "worktree" needs a git repository with at least one commit: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  const id = runId.slice(0, 8)
  const branch = `gambit/agent-${id}`
  const worktreePath = path.join(getUserGambitDirectory(), 'worktrees', `${path.basename(repositoryRoot)}-${id}`)
  await mkdir(path.dirname(worktreePath), { recursive: true })
  await worktreeQueue.run(() => git(repositoryRoot, ['worktree', 'add', '-b', branch, worktreePath, baseCommit]))

  // Compare real paths: git reports links resolved, the workspace may not be.
  const subdirectory = path.relative(await realpath(repositoryRoot), await realpath(workspaceRoot))
  const isolatedRoot = path.join(worktreePath, subdirectory)
  // An untracked subdirectory does not exist in a fresh checkout.
  await mkdir(isolatedRoot, { recursive: true })
  return { path: worktreePath, workspaceRoot: isolatedRoot, branch, baseCommit, repositoryRoot }
}

/** Remove the worktree when the agent changed nothing; otherwise keep it and describe it. */
export async function finishAgentWorktree(worktree: AgentWorktree): Promise<KeptWorktree | null> {
  // Staging makes new files part of the diff. The index belongs to this worktree.
  await git(worktree.path, ['add', '--all'])
  const changed = await git(worktree.path, ['-c', 'core.quotePath=false', 'diff', '--cached', '--name-only', worktree.baseCommit])
  const head = await git(worktree.path, ['rev-parse', 'HEAD'])

  if (!changed && head === worktree.baseCommit) {
    await worktreeQueue.run(async () => {
      await git(worktree.repositoryRoot, ['worktree', 'remove', '--force', worktree.path])
      await git(worktree.repositoryRoot, ['branch', '-D', worktree.branch])
    })
    return null
  }

  const changedFiles = changed.split('\n').filter(Boolean)
  const hidden = changedFiles.length - MAX_LISTED_FILES
  const location = `git -C "${worktree.path.split(path.sep).join('/')}"`
  return {
    path: worktree.path,
    branch: worktree.branch,
    changedFiles,
    note: [
      `[The agent worked in an isolated git worktree. Its changes are NOT in your workspace yet.]`,
      `Worktree: ${worktree.path} (branch ${worktree.branch}, all changes staged)`,
      'Changed files:',
      ...changedFiles.slice(0, MAX_LISTED_FILES).map((file) => `- ${file}`),
      ...(hidden > 0 ? [`- and ${hidden} more`] : []),
      `Review: ${location} diff --cached ${worktree.baseCommit}`,
      `Bring over (from the repository root): ${location} diff --cached --binary ${worktree.baseCommit} | git apply`,
      `Clean up afterwards: git worktree remove --force "${worktree.path.split(path.sep).join('/')}" && git branch -D ${worktree.branch}`,
    ].join('\n'),
  }
}

export function describeWorktreeToAgent(worktree: AgentWorktree): string {
  return [
    '## Isolated worktree',
    '',
    `You work in your own git worktree: ${worktree.workspaceRoot} (branch ${worktree.branch}). This replaces the working directory and branch given above.`,
    'Every built-in tool already uses it, so use relative paths, and never reach into the original checkout by absolute path.',
    'MCP tools (`mcp__...`) do not know about it. Do not change project files with them.',
    'It was created from the last commit. Uncommitted changes and ignored files such as installed dependencies are not here; install what you need.',
    'You do not need to commit. Your changes are handed to the agent that started you.',
  ].join('\n')
}
