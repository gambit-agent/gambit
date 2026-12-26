import path from 'node:path'

import { createUnifiedDiff } from './change-diff'
import { type DiffFile, parseUnifiedDiff } from './diff-model'
import { collectBoundedText } from './process-output'

const MAX_DIFF_BYTES = 4 * 1024 * 1024
const MAX_NEW_FILES = 100
const MAX_NEW_FILE_BYTES = 256 * 1024

async function git(root: string, ...args: string[]): Promise<string | null> {
  const child = Bun.spawn(['git', '-c', 'core.quotepath=off', '--no-optional-locks', ...args], { cwd: root, stdout: 'pipe', stderr: 'ignore' })
  const [{ text }, exitCode] = await Promise.all([collectBoundedText(child.stdout, MAX_DIFF_BYTES), child.exited])
  return exitCode === 0 ? text : null
}

/** Everything that is not committed, whoever changed it. Null outside a git repository. */
export async function readGitChanges(root: string): Promise<DiffFile[] | null> {
  const options = ['--no-color', '--no-ext-diff', '--relative', '-M']
  const [top, tracked, untracked] = await Promise.all([
    git(root, 'rev-parse', '--show-toplevel'),
    // Before the first commit there is no HEAD to compare with.
    git(root, 'diff', 'HEAD', ...options).then((text) => text ?? git(root, 'diff', '--cached', ...options)),
    git(root, 'ls-files', '--others', '--exclude-standard'),
  ]).catch(() => [null, null, null])
  if (top === null) return null

  const added = await Promise.all((untracked ?? '').split('\n').filter(Boolean).slice(0, MAX_NEW_FILES).map(async (name): Promise<DiffFile> => {
    const file: DiffFile = { path: name, status: 'added', additions: 0, removals: 0, hunks: [] }
    try {
      const source = Bun.file(path.join(root, name))
      if (source.size > MAX_NEW_FILE_BYTES) return file
      const newText = await source.text()
      return newText.includes('\0') ? file : parseUnifiedDiff(createUnifiedDiff({ oldPath: null, newPath: name, oldText: '', newText }))[0] ?? file
    } catch {
      return file
    }
  }))
  return [...parseUnifiedDiff(tracked ?? ''), ...added]
}
