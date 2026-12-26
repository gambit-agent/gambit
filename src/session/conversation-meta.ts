import { mkdir } from 'node:fs/promises'
import path from 'node:path'

import { workspaceRoot } from '../config'
import { findProjectRoot } from '../memory/memory-paths'
import { getConversationDirectory } from './conversation-paths'

export interface ConversationMeta {
  forkedFrom?: string
  forkPointMessageId?: string
  createdAt: string
  /**
   * Project the conversation belongs to. Conversations of every project share
   * one directory; absent on ones saved before this was recorded.
   */
  project?: string
}

function getMetaPath(conversationId: string, root: string = workspaceRoot): string {
  return path.join(getConversationDirectory(conversationId, root), 'meta.json')
}

export async function readConversationMeta(
  conversationId: string,
  root: string = workspaceRoot,
): Promise<ConversationMeta | null> {
  try {
    return await Bun.file(getMetaPath(conversationId, root), { type: 'application/json' }).json() as ConversationMeta
  } catch {
    return null
  }
}

export async function writeConversationMeta(
  conversationId: string,
  meta: ConversationMeta,
  root: string = workspaceRoot,
): Promise<void> {
  const dir = getConversationDirectory(conversationId, root)
  await mkdir(dir, { recursive: true })
  await Bun.write(getMetaPath(conversationId, root), JSON.stringify(meta, null, 2))
}

/** Tie a conversation to the project it runs in, unless it already has one. */
export async function recordConversationProject(
  conversationId: string,
  root: string = workspaceRoot,
): Promise<void> {
  const meta = await readConversationMeta(conversationId, root)
  if (meta?.project) return
  await writeConversationMeta(conversationId, {
    ...meta,
    createdAt: meta?.createdAt ?? new Date().toISOString(),
    project: findProjectRoot(root),
  }, root)
}
