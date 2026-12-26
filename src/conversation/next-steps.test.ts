import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { bootstrapAppRuntime, type BootstrapAppRuntimeOptions } from '../app/bootstrap'
import { runPreparedTurn } from '../app/turn-input'
import { setWorkspaceRootForTesting, workspaceRoot } from '../config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { generateNextPromptSuggestion } from './next-prompt'
import { findOfferedMessage, nextStepsPrompt } from './next-steps'

const originalRoot = workspaceRoot
const originalFetch = globalThis.fetch
let root = ''
let systems: string[] = []

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-next-steps-')))
  setUserGambitDirectoryForTesting(path.join(root, 'home'))
  systems = []
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
    if (!init?.body) return Response.json({ data: [] })
    const { messages } = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: unknown }> }
    systems.push(JSON.stringify(messages.filter(({ role }) => role === 'system')))
    const isFirst = systems.length === 1
    const delta = isFirst
      ? { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'spawnAgent', arguments: JSON.stringify({ role: 'explorer', prompt: 'look', background: false }) } }] }
      : { content: 'done' }
    const chunk = { id: 'x', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [{ index: 0, delta, finish_reason: isFirst ? 'tool_calls' : 'stop' }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
  }) as typeof fetch
})
afterEach(async () => {
  globalThis.fetch = originalFetch
  setWorkspaceRootForTesting(originalRoot)
  setUserGambitDirectoryForTesting(null)
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

const run = async (options: BootstrapAppRuntimeOptions = {}, turn: { systemPromptOverride?: string } = {}) => {
  systems = []
  const runtime = await bootstrapAppRuntime({ rootPath: root, ...options })
  runtime.permissionEngine.setMode('Auto-accept')
  await runPreparedTurn(runtime, { kind: 'run', prompt: 'hi' }, { apiKey: 'k', modelId: 'x/model', ...turn })
  await runtime.usage.flush()
  return systems.map((system) => system.includes('# Ending a reply'))
}

test('the conversation is told to offer next steps, its agents are not', async () => {
  // The conversation, the agent it starts, the conversation again.
  expect(await run()).toEqual([true, false, true])
})

test('nobody is offered a step who cannot take it or does not want it', async () => {
  expect(await run({ endsWithTurn: true })).not.toContain(true)
  expect(await run({}, { systemPromptOverride: 'Only say yes.' })).not.toContain(true)
  await Bun.write(path.join(root, 'home/config.json'), '{ "nextSteps": false }')
  expect(await run()).not.toContain(true)
})

test('offering a step is not permission, also after a background report', () => {
  expect(nextStepsPrompt).toContain('Offering a step is not permission to do it.')
  expect(nextStepsPrompt).toContain('a turn caused by a background job reporting does not')
})

test('offered steps are not suggested while agents, teams or workflows run', async () => {
  expect(nextStepsPrompt).toContain('offered steps are not suggested while agents, teams or workflows run')
  expect(nextStepsPrompt).not.toContain('offers that at once')
  const architecture = await Bun.file(path.join(import.meta.dir, '../../docs/architecture.md')).text()
  expect(architecture).toMatch(/offered steps are not\s+suggested while\s+agents, teams or workflows/i)
})

test('finds the message of the first step in the last part of a reply', () => {
  const reply = (end: string) => `**Done**\n\nThe button says **"Save all"** now.\n\n${end}`
  expect(findOfferedMessage(reply('**Next**\n\nI did not test it on Linux.\n\nI would add a test first: **"add a test for saving"**. Or **"open the pull request"**.'))).toBe('add a test for saving')
  expect(findOfferedMessage(reply('## Siguiente\n- Di **“ejecuta las pruebas”**.'))).toBe('ejecuta las pruebas')
  expect(findOfferedMessage(reply('**Next:**\nSay "**commit it**".'))).toBe('commit it')
  expect(findOfferedMessage(reply('**Next**\nNothing is left to do.'))).toBeNull()
  // Quoted, but not offered.
  expect(findOfferedMessage('The button says **"Save all"** now.')).toBeNull()
  expect(findOfferedMessage('')).toBeNull()
})

test('an offered step is suggested without asking a model', async () => {
  const suggest = async (content: string) => {
    let asked = 0
    const suggestion = await generateNextPromptSuggestion({
      apiKey: 'k', modelId: 'x/model',
      messages: [{ role: 'user', content: 'fix it' }, { role: 'assistant', content }].map((message, index) => ({ ...message, id: String(index), timestamp: '2026-12-26T12:00:00.000Z' }) as never),
      generate: async () => {
        asked += 1
        return { text: 'from the model' }
      },
    })
    return [suggestion, asked]
  }
  expect(await suggest('Fixed.\n\n**Next**\n\n**"run the tests"**')).toEqual(['run the tests', 0])
  expect(await suggest('Fixed.')).toEqual(['from the model', 1])
})
