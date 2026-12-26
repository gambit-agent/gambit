import { mkdir, realpath } from 'node:fs/promises'
import path from 'node:path'

import { collectFiles } from '../lib/file-scanner'
import { findProjectRoot, isSameProject } from '../memory/memory-paths'
import { withFileLock } from '../session/file-lock'
import { isRecord } from '../session/jsonl'
import { getUserGambitDirectory } from '../session/user-data-paths'
import { PROJECT_HOOKS_FILE } from './user-rules'

/**
 * Opening a folder must not be enough to run its code. Until the user trusts a
 * project, its plugins are not loaded, its legacy data is not imported into the
 * user directory, and an interactive session starts by asking before it acts.
 */

/** Project directories whose files are executed at startup. */
export function getProjectPluginDirectories(root: string): string[] {
  return [path.join(root, '.gambit', 'plugins'), path.join(root, '.opencode', 'plugins')]
}

const PLUGIN_EXTENSIONS = new Set(['.js', '.mjs', '.ts'])

/** Plugins, and the file with commands to run as hooks. */
export async function listProjectPlugins(root: string): Promise<string[]> {
  const files = await Promise.all(
    getProjectPluginDirectories(root).map((directory) => collectFiles(directory, { extensions: PLUGIN_EXTENSIONS })),
  )
  const hooks = path.join(root, PROJECT_HOOKS_FILE)
  return [...files.flat(), ...(await Bun.file(hooks).exists() ? [hooks] : [])]
}

function getTrustStorePath(): string {
  return path.join(getUserGambitDirectory(), 'trusted-folders.json')
}

/** Trust covers a whole repository, but never a different one nested inside it. */
async function getTrustKey(root: string): Promise<string> {
  // Resolve links so a trusted path cannot later be pointed somewhere else.
  return findProjectRoot(await realpath(root).catch(() => path.resolve(root)))
}

async function readTrustedFolders(): Promise<string[]> {
  try {
    const parsed: unknown = await Bun.file(getTrustStorePath()).json()
    return isRecord(parsed) && Array.isArray(parsed.folders)
      ? parsed.folders.filter((entry): entry is string => typeof entry === 'string')
      : []
  } catch {
    // Missing or unreadable: trust nothing and ask again.
    return []
  }
}

export async function isWorkspaceTrusted(root: string): Promise<boolean> {
  const [key, folders] = await Promise.all([getTrustKey(root), readTrustedFolders()])
  return folders.some((folder) => isSameProject(folder, key))
}

export async function trustWorkspace(root: string): Promise<void> {
  const key = await getTrustKey(root)
  const storePath = getTrustStorePath()
  await mkdir(path.dirname(storePath), { recursive: true })
  await withFileLock(storePath, async () => {
    const folders = await readTrustedFolders()
    if (folders.some((folder) => isSameProject(folder, key))) return
    await Bun.write(storePath, `${JSON.stringify({ folders: [...folders, key] }, null, 2)}\n`)
  })
}
