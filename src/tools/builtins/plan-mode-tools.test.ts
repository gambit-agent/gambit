import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot as originalWorkspaceRoot } from '../../config'
import { getPlanFilePath } from '../../plans/plan-store'
import { PermissionEngine } from '../../permissions/permission-engine'
import { setUserGambitDirectoryForTesting } from '../../session/user-data-paths'
import { createToolRegistry } from '../tool-registry'
import { DefaultToolExecutionPipeline } from '../tool-execution-pipeline'
import { createCommandTools } from './command-tools'
import { createFileTools } from './file-tools'

describe('Plan mode tool access', () => {
  let workspace = ''
  let userData = ''

  beforeEach(async () => {
    workspace = await mkdtemp(path.join(os.tmpdir(), 'gambit-plan-workspace-'))
    userData = await mkdtemp(path.join(os.tmpdir(), 'gambit-plan-userdata-'))
    setWorkspaceRootForTesting(workspace)
    setUserGambitDirectoryForTesting(userData)
  })

  afterEach(async () => {
    setWorkspaceRootForTesting(originalWorkspaceRoot)
    setUserGambitDirectoryForTesting(null)
    await rm(workspace, { recursive: true, force: true })
    await rm(userData, { recursive: true, force: true })
  })

  function createPipeline() {
    const registry = createToolRegistry([...createFileTools(), ...createCommandTools([])])
    const pipeline = new DefaultToolExecutionPipeline(registry, { workspaceRoot: workspace })
    const engine = new PermissionEngine()
    engine.setMode('Plan')
    return { pipeline, engine }
  }

  test('allows read-only shell inspection commands without a permission request', async () => {
    const { pipeline, engine } = createPipeline()
    const result = await pipeline.run(
      'bash',
      { command: 'ls' },
      { permissionEngine: engine, sessionId: 'plan-session' },
    )
    expect(result.toolId).toBe('bash')
    expect(engine.getSnapshot().requests).toHaveLength(0)
  })

  test('blocks mutating shell commands and file edits in Plan mode', async () => {
    const { pipeline, engine } = createPipeline()

    await expect(
      pipeline.run(
        'bash',
        { command: 'touch should-not-exist.txt' },
        { permissionEngine: engine, sessionId: 'plan-session' },
      ),
    ).rejects.toThrow('Permission denied for bash.')

    await expect(
      pipeline.run(
        'write',
        { path: 'should-not-exist.txt', content: 'nope' },
        { permissionEngine: engine, sessionId: 'plan-session' },
      ),
    ).rejects.toThrow('Permission denied for write.')
  })

  test('allows writing the Plan file outside the workspace root', async () => {
    const { pipeline, engine } = createPipeline()
    const planPath = getPlanFilePath('plan-session')

    await pipeline.run(
      'write',
      { path: planPath, content: '# Plan\n\n1. Research\n2. Implement\n' },
      { permissionEngine: engine, sessionId: 'plan-session' },
    )

    expect(await readFile(planPath, 'utf8')).toContain('# Plan')
    expect(engine.getSnapshot().requests).toHaveLength(0)
  })
})
