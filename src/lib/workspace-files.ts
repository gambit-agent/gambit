import { glob, stat } from 'node:fs/promises'
import path from 'node:path'
import { workspaceRoot } from '../config'

const EXCLUDE_DIRS = new Set([
  '.git', 'node_modules', '.gambit', '.next', '.cache',
  'target', 'build', 'dist', '.venv', 'venv', '__pycache__',
])

const EXCLUDE_GLOBS = Array.from(EXCLUDE_DIRS).flatMap((dir) => [
  dir, `${dir}/**`, `**/${dir}`, `**/${dir}/**`,
])

let cachedScan: { root: string; promise: Promise<string[]> } | null = null

async function scanFiles(dir: string): Promise<string[]> {
  const files: string[] = []
  // Dirents are lstat-based, so a symlink reports `isFile() === false` even
  // when it points at a regular file. Those are collected and resolved with a
  // real stat below; without it, monorepo shims and linked config files would
  // silently disappear from `@` completion.
  const symlinks: string[] = []

  try {
    // The glob yields directories too. Asking for dirents lets us keep only
    // regular files from the directory listing itself instead of issuing a
    // separate stat for every entry (one extra syscall per file on big trees).
    for await (const entry of glob('**/*', { cwd: dir, exclude: EXCLUDE_GLOBS, withFileTypes: true })) {
      const fullPath = path.join(entry.parentPath, entry.name)
      if (entry.isFile()) {
        files.push(fullPath)
      } else if (entry.isSymbolicLink()) {
        symlinks.push(fullPath)
      }
    }
  } catch {
    return []
  }

  // Only symlinks pay for the extra stat, and a broken link resolves to null.
  const resolved = await Promise.all(symlinks.map(async (fullPath) => {
    try {
      return (await stat(fullPath)).isFile() ? fullPath : null
    } catch {
      return null
    }
  }))
  for (const fullPath of resolved) {
    if (fullPath !== null) {
      files.push(fullPath)
    }
  }

  return files
}

export async function getWorkspaceFiles(
  forceRefresh = false,
  rootPath: string = workspaceRoot,
): Promise<string[]> {
  const root = path.resolve(rootPath)
  if (cachedScan?.root === root && !forceRefresh) return cachedScan.promise

  // Cache the promise itself so an older in-flight scan cannot overwrite a
  // newer refresh or the listing for a different workspace when it finishes.
  const promise = scanFiles(root).then((files) => files
    .map((file) => path.relative(root, file))
    .filter((file) => file !== '..' && !file.startsWith(`..${path.sep}`) && !path.isAbsolute(file))
    // @mention tokens use slash separators on every platform. Normalize once per scan.
    .map(file => path.sep === '/' ? file : file.replaceAll(path.sep, '/'))
    .sort())
  cachedScan = { root, promise }
  return promise
}
