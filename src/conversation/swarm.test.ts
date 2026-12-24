import { expect, test } from 'bun:test'

import { prepareHeadlessInput } from '../app/headless-runner'
import type { AppRuntime } from '../app/bootstrap'
import { withTempWorkspace } from '../lib/test-workspace'
import { MemoryStore } from '../memory/memory-store'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { TaskRuntime } from '../tasks/task-runtime'
import { AgentTaskRunner } from '../tasks/agent-task-runner'
import { fakeAgentRunner } from '../tools/test-fixtures'
import { createConversationStore } from './conversation-store'
import { ConversationRunner } from './conversation-runner'

test('/swarm runs three explorers before synthesis and persists the delegated tool result', async () => {
  await withTempWorkspace(async (root) => {
    setUserGambitDirectoryForTesting(root)
    try {
      const store = createConversationStore({
        rootPath: root,
        conversationId: 'swarm-test',
      })
      await store.initialize()
      const input = await prepareHeadlessInput(
        {} as AppRuntime,
        '/swarm fix the parser',
      )
      if (input.kind !== 'run') throw new Error('expected swarm')
      expect(input.swarm).toBe(true)
      const taskRuntime = new TaskRuntime()
      const prompts: string[] = []
      const runner = new AgentTaskRunner(
        taskRuntime,
        fakeAgentRunner(async (options) => {
          expect(options.definition.role).toBe('explorer')
          expect(options.definition.allowedToolIds).not.toContain('slashCommand')
          expect(options.sessionId).toBe('swarm-test')
          expect(options.prompt).toContain('fix the parser')
          prompts.push(options.prompt)
          return { output: 'parser evidence', summary: 'done' }
        }),
        async () => ({}),
      )
      const coordinator = new ConversationRunner({
        store,
        baseSystemPrompt: 'test',
        memoryStore: new MemoryStore(),
        createToolContext: (options) => ({
          ...options,
          workspaceRoot: root,
          taskRuntime,
          sessionId: 'swarm-test',
          agentTaskRunner: runner,
        }),
        createModelStreamRunner: () => ({
          run: async (options) => {
            expect(new Set(prompts).size).toBe(3)
            expect(JSON.stringify(options.messages)).toContain('parser evidence')
            return {
              text: 'verified',
              streamedText: 'verified',
              reasoning: '',
              aborted: false,
              stepCount: 1,
            }
          },
        }),
      })
      await store.pushMessage({
        id: 'user',
        role: 'user',
        content: input.prompt,
        timestamp: new Date().toISOString(),
      })
      const turn = {
        userInput: input.prompt,
        apiKey: '',
        modelId: 'test-model',
        swarm: input.swarm,
      }
      await expect(
        coordinator.runTurn({ ...turn, disabledToolIds: ['runAgents'] }),
      ).rejects.toThrow('requires')
      expect(prompts).toHaveLength(0)
      await expect(coordinator.runTurn(turn)).resolves.toMatchObject({
        assistantOutput: 'verified',
      })
      const toolMessage = (await store.loadMessages()).find(
        (message) => message.role === 'tool',
      )
      expect(toolMessage?.metadata).toMatchObject({
        toolName: 'runAgents',
        toolStatus: 'completed',
      })
      expect(
        taskRuntime
          .getSnapshot()
          .tasks.every((task) => task.status === 'completed'),
      ).toBe(true)
    } finally {
      setUserGambitDirectoryForTesting(null)
    }
  })
})
