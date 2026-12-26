import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { clearProviderCredential, setProviderCredential } from '../lib/provider-credentials'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { createSummarizer } from './summarizer'

const originalFetch = globalThis.fetch
let home = ''
let requests: Array<{ model: string; messages: unknown }> = []
let reply = 'the note'

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'gambit-summarizer-'))
  setUserGambitDirectoryForTesting(home)
  setProviderCredential('lmstudio', { apiKey: null, baseURL: 'http://localhost:1/v1' })
  requests = []
  reply = 'the note'
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    requests.push(JSON.parse(String(init?.body)))
    return Response.json({
      id: 'x', object: 'chat.completion', created: 0, model: 'm',
      choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })
  }) as unknown as typeof fetch
})

afterEach(async () => {
  globalThis.fetch = originalFetch
  clearProviderCredential('lmstudio')
  setUserGambitDirectoryForTesting(null)
  await rm(home, { recursive: true, force: true })
})

const request = { transcript: 'User: hi', previousSummary: 'earlier note', focus: 'the parser', maxTokens: 500 }

test('asks the conversation\'s model for a note about the transcript', async () => {
  const summarize = createSummarizer({ apiKey: '', modelId: 'lmstudio:main' })
  expect(await summarize(request)).toBe('the note')
  expect(requests[0]?.model).toBe('main')
  const sent = JSON.stringify(requests[0]?.messages)
  for (const part of ['User: hi', 'earlier note', 'the parser']) expect(sent).toContain(part)
})

test('a configured compactionModel writes the note instead', async () => {
  await writeFile(path.join(home, 'config.json'), JSON.stringify({ compactionModel: 'lmstudio:small' }))
  await createSummarizer({ apiKey: '', modelId: 'lmstudio:main' })(request)
  expect(requests[0]?.model).toBe('small')
})

test('an empty reply counts as a failure so the fallback is used', async () => {
  reply = ''
  await expect(createSummarizer({ apiKey: '', modelId: 'lmstudio:main' })(request)).rejects.toThrow('empty summary')
})
