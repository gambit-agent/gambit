import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'bun:test'

import { appendJsonlEntries, appendJsonlEntry } from '../session/jsonl'
import { groupConversationRenderItems } from '../ui/panels/ConversationPanel'
import { createAgentTranscriptReader } from './agent-transcript'

const task = { id: 'agent', createdAt: '2026-01-01T00:00:00.000Z', status: 'running' } as const
let root: string
let path: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'agent-transcript-'))
  path = join(root, 'transcript.jsonl')
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

test('only the panel decides whether multi-paragraph reasoning is visible', async () => {
  const thought = 'First paragraph.\n\nSecond paragraph.'
  await appendJsonlEntries(path, [
    { type: 'system', content: 'secret' },
    { type: 'user', content: 'prompt', timestamp: 'bad' },
    { type: 'reasoning', content: thought },
    { type: 'unknown', content: 'secret' },
    { type: 'assistant', content: 42 },
  ])
  await appendFile(path, 'bad line\nnull\n{"type":"assistant","content":"answer"}')
  const messages = await createAgentTranscriptReader({ ...task, status: 'completed' }, path)()
  expect(messages.map(({ role, content }) => [role, content])).toEqual([
    ['user', 'prompt'], ['assistant', `Reasoning:\n${thought}`], ['assistant', 'answer'],
  ])
  expect(messages[0]?.timestamp).toBe(task.createdAt)
  expect(messages[1]?.metadata?.reasoningText).toBe(thought)
  expect(groupConversationRenderItems(messages, true, false)).toEqual([
    { type: 'message', message: messages[0]! }, { type: 'message', message: messages[2]! },
  ])
  expect(groupConversationRenderItems(messages, true, true)).toHaveLength(3)
})

test('updates parallel calls in place by id without mutating previous snapshots', async () => {
  const read = createAgentTranscriptReader(task, path)
  const timestamp = '2026-01-01T00:01:00.000Z'
  await appendJsonlEntries(path, ['a', 'b', 'c'].map((toolCallId) => ({
    type: 'tool-call', toolName: 'bash', input: { command: toolCallId }, toolCallId, timestamp,
  })))
  const started = await read()
  expect(await read()).toBe(started)
  await appendJsonlEntries(path, [
    { type: 'tool-cancelled', toolCallId: 'c' },
    { type: 'tool-error', toolCallId: 'b', error: 'boom' },
    { type: 'tool-result', toolCallId: 'a', input: {}, output: { stdout: 'ok' } },
  ])
  const finished = await read()
  expect(finished.map((m) => m.id)).toEqual(started.map((m) => m.id))
  expect(started.every((m) => m.metadata?.toolStatus === 'started')).toBe(true)
  expect(finished[0]).toMatchObject({
    role: 'tool', timestamp,
    metadata: { toolCallId: 'a', toolArgs: { command: 'a' }, toolName: 'bash', toolStatus: 'completed', toolResult: { stdout: 'ok' } },
  })
  expect(finished[1]?.metadata).toMatchObject({ toolStatus: 'failed', toolResult: 'Error: boom' })
  expect(finished[2]?.metadata?.toolStatus).toBe('cancelled')
})

test('retries partial UTF-8 records, skips corrupt lines and resets on truncation', async () => {
  const read = createAgentTranscriptReader(task, path)
  await appendJsonlEntry(path, { type: 'user', content: 'prompt' })
  const first = await read()
  const bytes = Buffer.from('broken\n{"type":"assistant","content":"\u2603"}\n')
  await appendFile(path, bytes.subarray(0, -4))
  expect(await read()).toEqual(first)
  await appendFile(path, bytes.subarray(-4))
  const next = await read()
  expect(next[0]).toBe(first[0])
  expect(next.map((m) => m.content)).toEqual(['prompt', '\u2603'])
  await writeFile(path, '{"type":"user","content":"new"}\n')
  expect((await read()).map((m) => m.content)).toEqual(['new'])
})

test('pairs a call with its result when the provider supplied no tool call id', async () => {
  await appendJsonlEntries(path, [
    { type: 'user', content: 'prompt' },
    { type: 'tool-call', toolName: 'bash', input: { command: 'ls' } },
    { type: 'tool-call', toolName: 'read', input: { path: 'a.ts' } },
    { type: 'tool-result', toolName: 'read', output: 'contents' },
    { type: 'tool-error', toolName: 'bash', error: 'boom' },
  ])
  const read = createAgentTranscriptReader(task, path)
  const running = await read()
  expect(running.map((message) => message.metadata?.toolStatus ?? message.role)).toEqual([
    'user', 'failed', 'completed',
  ])
  const final = await createAgentTranscriptReader({ ...task, status: 'completed' }, path)()
  expect(final.map((message) => message.metadata?.toolStatus ?? message.role)).toEqual([
    'user', 'failed', 'completed',
  ])
  expect(final[1]?.id).toBe(running[1]?.id)
})

test('keeps orphan results and never leaves a spinner for interrupted calls', async () => {
  await appendJsonlEntries(path, [
    { type: 'tool-result', toolName: 'read', toolCallId: 'orphan', output: 'text' },
    { type: 'tool-call', toolName: 'read', toolCallId: 'interrupted' },
  ])
  const final = await createAgentTranscriptReader({ ...task, status: 'cancelled' }, path)()
  expect(final.map((m) => m.metadata?.toolStatus)).toEqual(['completed', 'cancelled'])
})
