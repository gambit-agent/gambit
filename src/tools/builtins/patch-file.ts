import { mkdir, stat, unlink } from 'node:fs/promises'
import path from 'node:path'

import { getActiveWorkspaceRoot } from '../../lib/workspace-scope'
import { applyUnifiedDiff, sanitizePatchTargets, splitUnifiedDiffByFile, type ParsedFilePatch } from '../../lib/diff'
import { describeError } from '../../lib/diagnostics'
import { relativeWorkspacePath } from '../../lib/workspace'

/** Every path a patch touches, as written in the patch (for approval prompts). */
export function listPatchTargets(patch: string, explicitPath?: string): string[] {
  const targets = splitUnifiedDiffByFile(patch).flatMap(({ oldPath, newPath }) => [oldPath, newPath])
  const explicit = explicitPath?.trim()
  const all = targets.length > 0 ? targets : [explicit]
  return [...new Set(all.filter((target): target is string => Boolean(target)))]
}

/**
 * The single file a patch touches, or null when it touches several. Used to
 * recognise plan-file writes, so a patch that also edits (or renames away) a
 * workspace file must never qualify.
 */
export function getSolePatchTarget(patch: string, explicitPath?: string): string | null {
  const candidates = [...listPatchTargets(patch, explicitPath), explicitPath?.trim()]
  const resolved = new Set(
    candidates
      .filter((target): target is string => Boolean(target))
      .map((target) => path.resolve(getActiveWorkspaceRoot(), target)),
  )
  return resolved.size === 1 ? [...resolved][0]! : null
}

/** File contents after the patch, computed in memory before anything is written. */
class PatchPlan {
  /** `null` marks a file that ends up deleted. */
  private readonly staged = new Map<string, string | null>()

  async read(filePath: string): Promise<string | null> {
    if (this.staged.has(filePath)) {
      return this.staged.get(filePath) ?? null
    }
    const file = Bun.file(filePath)
    return (await file.exists()) ? file.text() : null
  }

  stage(filePath: string, content: string | null): void {
    this.staged.set(filePath, content)
  }

  /** Apply the plan; if any file fails, put back the ones already changed. */
  async commit(): Promise<void> {
    // Deletions first, so a case-only rename on a case-insensitive filesystem
    // does not delete the file it just wrote.
    const changes = [...this.staged].sort(([, left], [, right]) => Number(left !== null) - Number(right !== null))
    const originals = new Map<string, Uint8Array | null>()
    for (const [filePath] of changes) {
      const file = Bun.file(filePath)
      originals.set(filePath, (await file.exists()) ? await file.bytes() : null)
    }

    const applied: string[] = []
    try {
      for (const [filePath, content] of changes) {
        applied.push(filePath)
        await writeOrDelete(filePath, content)
      }
    } catch (error) {
      const unrestored: string[] = []
      for (const filePath of applied.reverse()) {
        await writeOrDelete(filePath, originals.get(filePath) ?? null).catch(() => {
          unrestored.push(relativeWorkspacePath(filePath))
        })
      }
      const outcome = unrestored.length === 0
        ? 'No files were changed.'
        : `Could not restore: ${unrestored.join(', ')}.`
      throw new Error(`Failed to apply patch: ${describeError(error)} ${outcome}`, { cause: error })
    }
  }
}

async function writeOrDelete(filePath: string, content: string | Uint8Array | null): Promise<void> {
  if (content === null) {
    await unlink(filePath).catch((error: NodeJS.ErrnoException) => {
      // Already absent. POSIX reports ENOTDIR when a parent is a regular file.
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
    })
    return
  }
  await mkdir(path.dirname(filePath), { recursive: true })
  await Bun.write(filePath, content)
}

async function isSameFile(left: string, right: string): Promise<boolean> {
  const [leftStat, rightStat] = await Promise.all([
    stat(left, { bigint: true }).catch(() => null),
    stat(right, { bigint: true }).catch(() => null),
  ])
  return Boolean(leftStat && rightStat && leftStat.dev === rightStat.dev && leftStat.ino === rightStat.ino)
}

/**
 * Apply a unified diff to one or more workspace files, all or nothing: every
 * hunk is validated in memory first, and a failed write is rolled back.
 */
export async function applyPatch(
  patch: string,
  explicitPath: string | undefined,
  resolveWritePath: (targetPath: string) => string,
): Promise<string> {
  const requestedPath = explicitPath?.trim()
  const explicitTarget = requestedPath ? relativeWorkspacePath(resolveWritePath(requestedPath)) : null
  const filePatches = splitUnifiedDiffByFile(patch)
  if (explicitTarget && filePatches.length > 1) {
    throw new Error('Patch modifies multiple files. Omit the path parameter to allow this.')
  }

  const plan = new PatchPlan()
  if (filePatches.length === 0) {
    // Bare hunks without ---/+++ headers: the path parameter names the file.
    if (!explicitTarget) {
      throw new Error('Unable to determine patch target. Provide a path parameter.')
    }
    const target = resolveWritePath(explicitTarget)
    const current = await plan.read(target)
    plan.stage(target, applyUnifiedDiff(current ?? '', patch))
    await plan.commit()
    return `${current === null ? 'Created' : 'Updated'} ${explicitTarget} via patch.`
  }

  const results: string[] = []
  for (const filePatch of filePatches) {
    results.push(await stageFilePatch(plan, filePatch, explicitTarget, resolveWritePath))
  }
  await plan.commit()
  return results.join('\n')
}

async function stageFilePatch(
  plan: PatchPlan,
  { patchText, oldPath, newPath }: ParsedFilePatch,
  explicitTarget: string | null,
  resolveWritePath: (targetPath: string) => string,
): Promise<string> {
  const resolvedOld = oldPath ? resolveWritePath(oldPath) : null
  const resolvedNew = newPath ? resolveWritePath(newPath) : null
  const relativeOld = resolvedOld ? relativeWorkspacePath(resolvedOld) : null
  const relativeNew = resolvedNew ? relativeWorkspacePath(resolvedNew) : null
  const allowedTargets = [relativeOld, relativeNew].filter((value): value is string => Boolean(value))

  if (explicitTarget && !allowedTargets.includes(explicitTarget)) {
    throw new Error(`Patch modifies ${allowedTargets.join(', ')} but expected ${explicitTarget}.`)
  }
  sanitizePatchTargets(patchText, allowedTargets)

  if (!resolvedNew) {
    if (!resolvedOld) {
      throw new Error('Patch missing target path for deletion.')
    }
    if ((await plan.read(resolvedOld)) === null) {
      throw new Error(`Cannot delete non-existent file: ${relativeOld}`)
    }
    plan.stage(resolvedOld, null)
    return `Deleted ${relativeOld} via patch.`
  }

  if (!resolvedOld) {
    if ((await plan.read(resolvedNew)) !== null) {
      throw new Error(`Cannot create ${relativeNew}: file already exists.`)
    }
    plan.stage(resolvedNew, applyUnifiedDiff('', patchText))
    return `Created ${relativeNew} via patch.`
  }

  const baseText = await plan.read(resolvedOld)
  if (baseText === null) {
    throw new Error(`Base file not found: ${relativeOld}`)
  }
  if (resolvedOld === resolvedNew) {
    plan.stage(resolvedNew, applyUnifiedDiff(baseText, patchText))
    return `Updated ${relativeNew} via patch.`
  }

  if ((await plan.read(resolvedNew)) !== null && !(await isSameFile(resolvedOld, resolvedNew))) {
    throw new Error(`Cannot move ${relativeOld} to ${relativeNew}: file already exists.`)
  }
  plan.stage(resolvedOld, null)
  plan.stage(resolvedNew, applyUnifiedDiff(baseText, patchText))
  const toPosix = (value: string | null) => (value ?? '').split(path.sep).join('/')
  return `Moved ${toPosix(relativeOld)} -> ${toPosix(relativeNew)} via patch.`
}
