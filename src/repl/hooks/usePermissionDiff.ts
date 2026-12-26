import { useEffect, useState } from 'react'

import { createUnifiedDiff } from '../../lib/change-diff'
import { type DiffFile, parseUnifiedDiff } from '../../lib/diff-model'
import { resolveWorkspacePath } from '../../lib/workspace'
import type { PermissionRequestRecord } from '../../permissions/permission-types'
import { isRecord } from '../../session/jsonl'
import { canonicalToolId } from '../../tools/tool-aliases'

const MAX_FILE_BYTES = 2 * 1024 * 1024

async function readCurrent(filePath: string): Promise<string | null> {
  try {
    const file = Bun.file(resolveWorkspacePath(filePath))
    return file.size <= MAX_FILE_BYTES && (await file.exists()) ? (await file.text()).replaceAll('\r\n', '\n') : null
  } catch {
    return null
  }
}

/** What an edit would do to the files if it were allowed. Empty for other requests. */
export async function previewEdit(toolId: string, input: unknown): Promise<DiffFile[]> {
  if (!isRecord(input)) return []
  const text = (value: unknown) => (typeof value === 'string' ? value.replaceAll('\r\n', '\n') : '')
  const path = text(input.path)
  const toDiff = (before: string | null, after: string) =>
    parseUnifiedDiff(createUnifiedDiff({ oldPath: before === null ? null : path, newPath: path, oldText: before ?? '', newText: after }), path)
  switch (canonicalToolId(toolId)) {
    case 'patchFile':
      return parseUnifiedDiff(text(input.patch), path || undefined)
    case 'write':
      return toDiff(await readCurrent(path), text(input.content))
    case 'edit': {
      const [from, to] = [text(input.oldString), text(input.newString)]
      const before = await readCurrent(path)
      // Without the file, at least what is replaced.
      if (!before?.includes(from)) return toDiff(from, to)
      return toDiff(before, input.replaceAll === true ? before.replaceAll(from, () => to) : before.replace(from, () => to))
    }
    default:
      return []
  }
}

const NO_FILES: DiffFile[] = []

export function usePermissionDiff(request: PermissionRequestRecord | null): DiffFile[] {
  const [preview, setPreview] = useState<{ id: string; files: DiffFile[] } | null>(null)
  useEffect(() => {
    if (!request) return
    let isCurrent = true
    void previewEdit(String(request.metadata?.toolId ?? ''), request.metadata?.input).then((files) => {
      if (isCurrent) setPreview({ id: request.id, files })
    }, () => undefined)
    return () => {
      isCurrent = false
    }
  }, [request])
  return request && preview?.id === request.id ? preview.files : NO_FILES
}
