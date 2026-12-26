import { generateId } from '../lib/id'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import type { ModelMessage } from '@ai-sdk/provider-utils'

import { workspaceRoot } from '../config'
import { appendJsonlEntry, readRawJsonlEntries } from '../session/jsonl'
import { getAgentMessagesPath, getAgentOutputPath, getAgentRecordPath, getAgentTranscriptPath } from './agent-paths'
import type { AgentDefinition, AgentRunRecord, AgentRunStatus } from './agent-types'

export interface AgentRuntimeOptions {
  rootPath?: string
  modelId?: string
  isolation?: 'worktree'
}

export interface AgentRunHandle {
  record: AgentRunRecord
  appendTranscript: (entry: unknown) => Promise<void>
  updateProgress: (summary: string) => Promise<AgentRunRecord>
  /** Save the context so a later message can continue from it. */
  saveMessages: (messages: readonly ModelMessage[]) => Promise<void>
  setWorktree: (worktree: AgentRunRecord['worktree']) => Promise<void>
  complete: (output: string, summary?: string) => Promise<AgentRunRecord>
  fail: (error: unknown) => Promise<AgentRunRecord>
}

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message
  }
  if (typeof error === 'string') {
    return error
  }
  return JSON.stringify(error)
}

async function writeAgentRecord(recordPath: string, record: AgentRunRecord): Promise<void> {
  await Bun.write(recordPath, `${JSON.stringify(record, null, 2)}\n`)
}

export async function createAgentRun(
  definition: AgentDefinition,
  title: string,
  options: AgentRuntimeOptions = {},
): Promise<AgentRunHandle> {
  const rootPath = options.rootPath ?? workspaceRoot
  const runId = generateId()
  const transcriptPath = getAgentTranscriptPath(runId, rootPath)
  const outputPath = getAgentOutputPath(runId, rootPath)
  const recordPath = getAgentRecordPath(runId, rootPath)
  const now = new Date().toISOString()

  await mkdir(path.dirname(recordPath), { recursive: true })

  const record: AgentRunRecord = {
    id: runId,
    agentId: definition.id,
    role: definition.role,
    title,
    status: 'pending',
    createdAt: now,
    startedAt: now,
    transcriptPath,
    outputPath,
    modelId: options.modelId,
    isolation: options.isolation,
    metadata: {
      allowedToolIds: definition.allowedToolIds ?? [],
      systemPromptAddendum: definition.systemPromptAddendum,
    },
  }

  await writeAgentRecord(recordPath, record)
  await Bun.write(outputPath, '')
  return createHandle(record, rootPath)
}

/** Reopen a finished run. Null when it left no context to continue from. */
export async function reopenAgentRun(
  runId: string,
  rootPath: string = workspaceRoot,
): Promise<{ run: AgentRunHandle; messages: ModelMessage[] } | null> {
  const record = await readAgentRecord(runId, rootPath)
  const messages: unknown = await Bun.file(getAgentMessagesPath(runId, rootPath)).json().catch(() => null)
  if (!record || !Array.isArray(messages) || messages.length === 0) return null
  delete record.finishedAt
  delete record.error
  return { run: createHandle(record, rootPath), messages: messages as ModelMessage[] }
}

function createHandle(record: AgentRunRecord, rootPath: string): AgentRunHandle {
  const { id: runId, transcriptPath, outputPath } = record
  const recordPath = getAgentRecordPath(runId, rootPath)

  const persist = async (nextStatus: AgentRunStatus, patch: Partial<AgentRunRecord>): Promise<AgentRunRecord> => {
    const nextRecord: AgentRunRecord = {
      ...record,
      ...patch,
      status: nextStatus,
    }
    Object.assign(record, nextRecord)
    await writeAgentRecord(recordPath, nextRecord)
    return nextRecord
  }

  return {
    record,
    appendTranscript: async (entry: unknown) => {
      await appendJsonlEntry(transcriptPath, entry)
    },
    updateProgress: async (summary: string) => {
      return await persist('running', { progressSummary: summary })
    },
    saveMessages: async (messages) => {
      await Bun.write(getAgentMessagesPath(runId, rootPath), JSON.stringify(messages))
    },
    setWorktree: async (worktree) => {
      await persist(record.status, { worktree })
    },
    complete: async (output: string, summary?: string) => {
      await Bun.write(outputPath, `${output.trimEnd()}\n`)
      return await persist('completed', {
        progressSummary: summary ?? output.slice(0, 200),
        finishedAt: new Date().toISOString(),
      })
    },
    fail: async (error: unknown) => {
      return await persist('failed', {
        error: toErrorMessage(error),
        finishedAt: new Date().toISOString(),
      })
    },
  }
}

export async function loadAgentTranscript(runId: string, rootPath?: string): Promise<unknown[]> {
  const transcriptPath = getAgentTranscriptPath(runId, rootPath)
  return await readRawJsonlEntries(transcriptPath)
}

export async function readAgentRecord(runId: string, rootPath?: string): Promise<AgentRunRecord | null> {
  const recordPath = getAgentRecordPath(runId, rootPath)

  try {
    return await Bun.file(recordPath, { type: 'application/json' }).json() as AgentRunRecord
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    throw error
  }
}
