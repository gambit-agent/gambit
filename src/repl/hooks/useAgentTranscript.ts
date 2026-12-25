import { useEffect, useMemo, useState } from 'react'

import type { ConversationMessage } from '../../conversation/conversation-types'
import { isTerminalTaskStatus } from '../../tasks/task-runtime'
import type { TaskRecord } from '../../tasks/task-types'
import { createAgentTranscriptReader } from '../agent-transcript'

interface AgentTranscriptView {
  messages: ConversationMessage[]
  notice: string | null
}

const REFRESH_MS = 500
const disabled: AgentTranscriptView = { messages: [], notice: null }
const loading: AgentTranscriptView = { messages: [], notice: 'Loading agent transcript...' }
const unavailable: AgentTranscriptView = { messages: [], notice: 'Agent transcript unavailable.' }
const waiting: AgentTranscriptView = { messages: [], notice: 'Waiting for agent transcript...' }

export function useAgentTranscript(task: TaskRecord | null): AgentTranscriptView {
  const { id, createdAt, transcriptPath, status, finishedAt } = task ?? {}
  const path = task?.kind === 'agent' ? transcriptPath : undefined
  // A fresh identity also prevents flashing old messages on a quick A -> B -> A switch.
  const selection = useMemo(() => id && createdAt && path ? { id, createdAt, path } : null, [id, createdAt, path])
  const [snapshot, setSnapshot] = useState<{ selection: typeof selection; view: AgentTranscriptView } | null>(null)

  useEffect(() => {
    if (!selection || !status) {
      setSnapshot(null)
      return
    }
    const active = !isTerminalTaskStatus(status)
    const read = createAgentTranscriptReader({ ...selection, status }, selection.path)
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let last: AgentTranscriptView | undefined

    async function refresh() {
      let view: AgentTranscriptView
      try {
        const messages = await read()
        view = messages.length ? { messages, notice: null } : active ? waiting : unavailable
      } catch (error) {
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
        view = active && missing ? waiting : unavailable
        if (active && last?.messages.length) {
          view = { messages: last.messages, notice: 'Unable to refresh agent transcript.' }
        }
      }
      if (stopped) return
      if (last?.messages !== view.messages || last.notice !== view.notice) {
        last = view
        setSnapshot({ selection, view })
      }
      if (active) timer = setTimeout(refresh, REFRESH_MS)
    }

    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [selection, status, finishedAt])

  if (!task) return disabled
  if (!selection) return unavailable
  return snapshot?.selection === selection ? snapshot.view : loading
}
