import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { workspaceRoot } from '../../config'
import type { DiffFile } from '../../lib/diff-model'
import { reportWarning } from '../../lib/diagnostics'
import type { FileHistory } from '../../session/file-history'

const NO_FILES: readonly DiffFile[] = []
/** Several files often change right after each other. */
const SETTLE_MS = 80

/** What Gambit's own tools changed since this conversation was opened, agents included. */
export function useChangedFiles(fileHistory: FileHistory, conversationId: string): readonly DiffFile[] {
  const version = useSyncExternalStore(fileHistory.subscribe, fileHistory.getVersion)
  const openedAt = useRef(new Map<string, number>())
  if (!openedAt.current.has(conversationId)) openedAt.current.set(conversationId, Date.now())
  const [files, setFiles] = useState(NO_FILES)

  // A new version means that files have changed.
  useEffect(() => {
    let isCurrent = true
    const timer = setTimeout(() => {
      fileHistory.listChanges(openedAt.current.get(conversationId)!, workspaceRoot).then(
        (next) => {
          if (isCurrent) setFiles((current) => (current.length === 0 && next.length === 0 ? current : next))
        },
        (error: unknown) => reportWarning('Could not list the changed files:', error),
      )
    }, SETTLE_MS)
    return () => {
      isCurrent = false
      clearTimeout(timer)
    }
  }, [conversationId, fileHistory, version])

  return files
}
