import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'

import { MAX_FILE_CHARS, workspaceRoot } from '../../config'
import { createUnifiedDiff } from '../../lib/change-diff'
import { truncate } from '../../lib/text'
import { relativeWorkspacePath, resolveReadablePath, resolveWorkspacePath } from '../../lib/workspace'
import { getActiveWorkspaceRoot } from '../../lib/workspace-scope'
import { isSessionPlanFile } from '../../plans/plan-store'
import { writeOrDelete } from '../../session/file-history'
import { getJobStart } from '../../tasks/running-tasks'
import type { AnyToolDefinition, ToolDefinition, ToolExecutionContext } from '../tool-types'
import {
  editFileSchema,
  globFilesSchema,
  patchFileSchema,
  readFileSchema,
  searchFilesSchema,
  writeFileSchema,
} from './schemas'
import { applyPatch, getSolePatchTarget, listPatchTargets } from './patch-file'
import {
  ensureNonEmptyString,
  formatFileChangeResult,
  runRipgrepGlob,
  runRipgrepSearch,
  summarizeBuiltInToolCompletion,
  withLegacyAliases,
} from './utils'

const DEFAULT_READ_LIMIT = 2000
const MAX_LINE_LENGTH = 2000

function splitDisplayLines(content: string): string[] {
  if (!content) {
    return []
  }
  const lines = content.split(/\r?\n/)
  if (content.endsWith('\n') || content.endsWith('\r\n')) {
    lines.pop()
  }
  return lines
}

function truncateLine(line: string): string {
  if (line.length <= MAX_LINE_LENGTH) {
    return line
  }
  return `${line.slice(0, MAX_LINE_LENGTH)}... (line truncated to ${MAX_LINE_LENGTH} chars)`
}

async function readPagedPath(input: { path: string; offset?: number; limit?: number }): Promise<string> {
  const normalizedPath = ensureNonEmptyString(input.path, 'path')
  const offset = input.offset ?? 1
  const limit = input.limit ?? DEFAULT_READ_LIMIT
  const { absolutePath: resolvedPath, displayPath } = resolveReadablePath(normalizedPath)

  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(resolvedPath)
  } catch {
    return `File not found: ${displayPath}`
  }

  if (info.isDirectory()) {
    const entries = (await readdir(resolvedPath, { withFileTypes: true }))
      .map((entry) => `${entry.name}${entry.isDirectory() ? '/' : ''}`)
      .sort((left, right) => left.localeCompare(right))
    const start = offset - 1
    const sliced = entries.slice(start, start + limit)
    const last = offset + sliced.length - 1
    const hasMore = start + sliced.length < entries.length
    return [
      `<path>${displayPath}</path>`,
      '<type>directory</type>',
      '<entries>',
      sliced.join('\n'),
      hasMore
        ? `\n(Showing entries ${offset}-${last} of ${entries.length}. Use offset=${last + 1} to continue.)`
        : `\n(End of directory - total ${entries.length} entries)`,
      '</entries>',
    ].join('\n')
  }

  if (!info.isFile()) {
    return `Path is not a regular file: ${displayPath}`
  }

  const content = await Bun.file(resolvedPath).text()
  const lines = splitDisplayLines(content)
  const start = offset - 1
  if (start > lines.length && !(lines.length === 0 && offset === 1)) {
    throw new Error(`Offset ${offset} is out of range for ${displayPath} (${lines.length} lines).`)
  }

  const sliced = lines.slice(start, start + limit)
  const numbered = sliced.map((line, index) => `${offset + index}: ${truncateLine(line)}`)
  const last = offset + sliced.length - 1
  const hasMore = start + sliced.length < lines.length
  const body = numbered.join('\n')
  const output = [
    `<path>${displayPath}</path>`,
    '<type>file</type>',
    '<content>',
    body,
    hasMore
      ? `\n(Showing lines ${offset}-${last} of ${lines.length}. Use offset=${last + 1} to continue.)`
      : `\n(End of file - total ${lines.length} lines)`,
    '</content>',
  ].join('\n')

  return truncate(output, MAX_FILE_CHARS)
}

function detectLineEnding(text: string): '\n' | '\r\n' {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

function convertLineEndings(text: string, ending: '\n' | '\r\n'): string {
  return ending === '\n' ? text : text.replace(/\n/g, '\r\n')
}

function replaceExact(content: string, oldString: string, newString: string, replaceAll = false): string {
  if (oldString === newString) {
    throw new Error('No changes to apply: oldString and newString are identical.')
  }
  if (!oldString) {
    throw new Error('oldString must not be empty. Use write for full-file creation or replacement.')
  }

  const first = content.indexOf(oldString)
  if (first === -1) {
    throw new Error('Could not find oldString in the file. Re-read the file and provide exact text.')
  }

  if (replaceAll) {
    // Replacer function: a plain string would expand `$&`, `$1`, `$$`, ...
    return content.replaceAll(oldString, () => newString)
  }

  const last = content.lastIndexOf(oldString)
  if (first !== last) {
    throw new Error('Found multiple matches for oldString. Provide more surrounding context or set replaceAll.')
  }

  return `${content.slice(0, first)}${newString}${content.slice(first + oldString.length)}`
}

/** Change a file and, when a rewind could reach it, remember how it was. */
async function changeFile(context: ToolExecutionContext, filePath: string, content: string | null): Promise<void> {
  const { fileHistory, taskRuntime } = context
  // An isolated agent works in its own checkout, which is brought over separately.
  if (!fileHistory || context.workspaceRoot !== workspaceRoot || isSessionPlanFile(filePath)) {
    return writeOrDelete(filePath, content)
  }
  const agentTaskId = context.agentExecutionOptions?.agentTaskId
  await fileHistory.change(
    filePath,
    content,
    agentTaskId && taskRuntime ? getJobStart(taskRuntime.getSnapshot().tasks, agentTaskId) : undefined,
  )
}

/** Drop lines about files that a permission rule keeps from being read. */
async function leaveOutDenied(output: string, context: ToolExecutionContext, file: RegExp, empty: string): Promise<string> {
  const isReadable = await context.permissionEngine?.getReadFilter()
  if (!isReadable) return output
  const lines = output.split('\n').filter((line) => {
    const name = file.exec(line)?.[1]
    return !name || isReadable(name)
  })
  return lines.join('\n').trim() ? lines.join('\n') : empty
}

function resolveWritePath(targetPath: string): string {
  const candidate = path.resolve(getActiveWorkspaceRoot(), targetPath)
  if (isSessionPlanFile(candidate)) {
    return candidate
  }
  return resolveWorkspacePath(targetPath)
}

export function createFileTools(): AnyToolDefinition[] {
  const readTool: ToolDefinition<typeof readFileSchema, string> = {
    id: 'read',
    displayName: 'Read',
    readOnly: true,
    description:
      'Read a file or directory with line-numbered, paged output using path, offset, and limit.',
    inputSchema: readFileSchema,
    execute: readPagedPath,
  }

  const grepTool: ToolDefinition<typeof searchFilesSchema, string> = {
    id: 'grep',
    displayName: 'Grep',
    readOnly: true,
    description:
      'Search file contents with a regex pattern plus optional path and glob/include filter. Use glob when looking for file names.',
    inputSchema: searchFilesSchema,
    execute: async (input, context) => leaveOutDenied(await runRipgrepSearch(input), context, /^(.+?):\d+:/, 'No matches found.'),
  }

  const globTool: ToolDefinition<typeof globFilesSchema, string> = {
    id: 'glob',
    displayName: 'Glob',
    readOnly: true,
    description:
      'Find files by glob pattern, optionally scoped to a workspace-relative path.',
    inputSchema: globFilesSchema,
    execute: async (input, context) => leaveOutDenied(await runRipgrepGlob(input), context, /^(.+)$/, 'No files found.'),
  }

  const writeTool: ToolDefinition<typeof writeFileSchema, string> = {
    id: 'write',
    displayName: 'Write',
    description:
      'Create or overwrite a workspace-relative file with complete content. Prefer edit for exact local changes and patchFile for multi-file diffs.',
    inputSchema: writeFileSchema,
    execute: async ({ path: targetPath, content }, context) => {
      const normalizedPath = ensureNonEmptyString(targetPath, 'path')
      if (typeof content !== 'string') {
        throw new Error('Parameter "content" must be a string.')
      }

      const resolvedPath = resolveWritePath(normalizedPath)
      const relativePath = relativeWorkspacePath(resolvedPath)
      const file = Bun.file(resolvedPath)
      const exists = await file.exists()
      const oldText = exists ? await file.text() : ''
      const diff = exists ? createUnifiedDiff({ oldPath: relativePath, newPath: relativePath, oldText, newText: content }) : ''

      await changeFile(context, resolvedPath, content)
      const written = `Wrote ${Buffer.byteLength(content)} bytes to`
      // The model has just written every line of a new file; no need to repeat them.
      return exists ? formatFileChangeResult(`${written} ${relativePath}.`, diff) : `${written} new file ${relativePath}.`
    },
    getPermissionRequest: ({ path: targetPath }) => ({
      subject: `Write file: ${targetPath}`,
      metadata: { path: targetPath },
    }),
    permissionMetadata: {
      planFilePath: ({ path: targetPath }) => targetPath,
    },
  }

  const editTool: ToolDefinition<typeof editFileSchema, string> = {
    id: 'edit',
    displayName: 'Edit',
    description:
      'Replace exact text in an existing workspace file using oldString and newString.',
    inputSchema: editFileSchema,
    execute: async ({ path: targetPath, oldString, newString, replaceAll }, context) => {
      const normalizedPath = ensureNonEmptyString(targetPath, 'path')
      if (typeof oldString !== 'string' || typeof newString !== 'string') {
        throw new Error('Parameters "oldString" and "newString" must be strings.')
      }

      const resolvedPath = resolveWritePath(normalizedPath)
      const relativePath = relativeWorkspacePath(resolvedPath)
      const file = Bun.file(resolvedPath)
      if (!(await file.exists())) {
        throw new Error(`File not found: ${relativePath}`)
      }

      const oldText = await file.text()
      const ending = detectLineEnding(oldText)
      const normalizedOldString = convertLineEndings(normalizeLineEndings(oldString), ending)
      const normalizedNewString = convertLineEndings(normalizeLineEndings(newString), ending)
      const newText = replaceExact(oldText, normalizedOldString, normalizedNewString, replaceAll)
      const diff = createUnifiedDiff({
        oldPath: relativePath,
        newPath: relativePath,
        oldText,
        newText,
      })

      await changeFile(context, resolvedPath, newText)
      return formatFileChangeResult(`Edited ${relativePath}.`, diff)
    },
    getPermissionRequest: ({ path: targetPath, replaceAll }) => ({
      subject: `Edit file: ${targetPath}`,
      metadata: { path: targetPath, replaceAll: replaceAll ?? false },
    }),
    permissionMetadata: {
      planFilePath: ({ path: targetPath }) => targetPath,
    },
  }

  const patchFileTool: ToolDefinition<typeof patchFileSchema, string> = {
    id: 'patchFile',
    displayName: 'Patch File',
    description:
      'Apply a git-style unified diff in the workspace. Supports single-file or multi-file update/create/delete/rename patches; omit path for multi-file patches. Do not use apply_patch formatted patches.',
    inputSchema: patchFileSchema,
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('patchFile', context.input, result, context.artifactPath),
    execute: async ({ path: targetPath, patch }, context) => {
      const normalizedPatch = ensureNonEmptyString(patch, 'patch')
      if (/^\s*\*\*\*\s+(?:Add|Update|Delete) File:/m.test(normalizedPatch)) {
        throw new Error('apply_patch formatted patches are not supported.')
      }
      return applyPatch(normalizedPatch, targetPath, resolveWritePath, (filePath, content) => changeFile(context, filePath, content))
    },
    getPermissionRequest: ({ path: targetPath, patch }) => {
      const targets = listPatchTargets(patch, targetPath)
      return {
        subject: `Apply patch${targets.length > 0 ? `: ${targets.join(', ')}` : ''}`,
        metadata: { path: targetPath ?? (targets.length === 1 ? targets[0] : null), paths: targets },
      }
    },
    permissionMetadata: {
      planFilePath: ({ path: targetPath, patch }) => getSolePatchTarget(patch, targetPath),
    },
  }

  return [
    ...withLegacyAliases(readTool, { readFile: 'Read File' }),
    ...withLegacyAliases(globTool, { globFiles: 'Glob Files' }),
    ...withLegacyAliases(grepTool, { grepFiles: 'Grep Files', searchFiles: 'Search Files' }),
    ...withLegacyAliases(editTool, { editFile: 'Edit File' }),
    ...withLegacyAliases(writeTool, { writeFile: 'Write File' }),
    patchFileTool,
  ]
}
