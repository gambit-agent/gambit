import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { createConversationStore } from '../conversation/conversation-store'
import { getLatestConversationSession, listConversationSessions, listProjectSessions } from './conversation-sessions'
import { setUserGambitDirectoryForTesting } from './user-data-paths'

let tempRoot: string

beforeEach(async () => {
  tempRoot = await mkdtemp(path.join(tmpdir(), 'gambit-session-list-'))
  setUserGambitDirectoryForTesting(tempRoot)
})

afterEach(async () => {
  setUserGambitDirectoryForTesting(null)
  await rm(tempRoot, { recursive: true, force: true })
})

test('lists saved conversations in most-recent-first order with derived titles', async () => {
  const olderStore = createConversationStore({ rootPath: tempRoot, conversationId: 'older-session' })
  await olderStore.initialize()
  await olderStore.pushMessage({
    id: 'older-user',
    role: 'user',
    content: 'Investigate the auth timeout regression',
    timestamp: '2026-03-30T10:00:00.000Z',
  })

  const newerStore = createConversationStore({ rootPath: tempRoot, conversationId: 'newer-session' })
  await newerStore.initialize()
  await newerStore.pushMessage({
    id: 'newer-user',
    role: 'user',
    content: 'Review the new session picker implementation',
    timestamp: '2026-03-31T11:00:00.000Z',
  })
  await newerStore.pushMessage({
    id: 'newer-assistant',
    role: 'assistant',
    content: 'I found two edge cases in the filter handling.',
    timestamp: '2026-03-31T11:01:00.000Z',
  })

  const sessions = await listConversationSessions(tempRoot)

  expect(sessions).toHaveLength(2)
  expect(sessions[0]?.conversationId).toBe('newer-session')
  expect(sessions[0]?.title).toContain('Review the new session picker implementation')
  expect(sessions[0]?.preview).toContain('I found two edge cases')
  expect(sessions[1]?.conversationId).toBe('older-session')
})

async function saveConversation(rootPath: string, conversationId: string, timestamp: string) {
  const store = createConversationStore({ rootPath, conversationId })
  await store.initialize()
  await store.pushMessage({ id: `${conversationId}-user`, role: 'user', content: conversationId, timestamp })
}

test('continuing never opens another project\'s conversation', async () => {
  const projectA = path.join(tempRoot, 'a')
  const projectB = path.join(tempRoot, 'b')
  await mkdir(path.join(projectA, '.git'), { recursive: true })
  await mkdir(path.join(projectA, 'packages', 'api'), { recursive: true })
  await mkdir(projectB, { recursive: true })

  await saveConversation(projectB, 'in-b', '2026-03-01T00:00:00.000Z')
  await saveConversation(projectA, 'in-a', '2026-03-02T00:00:00.000Z')
  await saveConversation(projectB, 'legacy', '2026-03-03T00:00:00.000Z')
  await rm(path.join(tempRoot, 'conversations', 'legacy', 'meta.json'))

  expect((await getLatestConversationSession(projectB))?.conversationId).toBe('in-b')
  // A subdirectory of the repository is the same project.
  expect((await getLatestConversationSession(path.join(projectA, 'packages', 'api')))?.conversationId).toBe('in-a')

  // Conversations from before projects were recorded stay reachable by hand.
  const pickable = await listProjectSessions(projectB, { includeUnassigned: true })
  expect(pickable.map((session) => session.conversationId)).toEqual(['legacy', 'in-b'])
})
