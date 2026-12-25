import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { setupTempWorkspace, type TempWorkspace } from '../test-workspace'
import {
  invalidateSlashCommandsCache,
  loadSlashCommands,
  setSlashCommandDirectoriesForTesting,
} from './loader'

let workspace: TempWorkspace
let workspaceDir: string
let userRoot: string
let projectCommandsDir: string
let userCommandsDir: string

beforeEach(async () => {
  workspace = await setupTempWorkspace('gambit-loader-project-')
  workspaceDir = workspace.dir
  // Plain temp dir (not a workspace): the user root must not move the global root.
  userRoot = await mkdtemp(path.join(tmpdir(), 'gambit-loader-user-'))
  projectCommandsDir = path.join(workspaceDir, '.gambit', 'commands')
  userCommandsDir = path.join(userRoot, '.gambit', 'commands')

  await mkdir(projectCommandsDir, { recursive: true })
  await mkdir(userCommandsDir, { recursive: true })

  setSlashCommandDirectoriesForTesting({ project: projectCommandsDir, user: userCommandsDir })
})

afterEach(async () => {
  await workspace.cleanup()
  await rm(userRoot, { recursive: true, force: true })

  setSlashCommandDirectoriesForTesting({ project: null, user: null })
})

test('caches the command catalog until it is invalidated', async () => {
  await writeFile(path.join(projectCommandsDir, 'cached.md'), 'Cached command.\n')
  expect((await loadSlashCommands()).map((command) => command.id)).toEqual(['cached'])

  await writeFile(path.join(projectCommandsDir, 'added-later.md'), 'Added after the first scan.\n')

  // Served from the cache: the rescan that would find added-later is skipped.
  expect((await loadSlashCommands()).map((command) => command.id)).toEqual(['cached'])

  invalidateSlashCommandsCache()
  expect((await loadSlashCommands()).map((command) => command.id)).toEqual([
    'added-later',
    'cached',
  ])
})

test('changing the command directories invalidates the cache', async () => {
  await writeFile(path.join(projectCommandsDir, 'original.md'), 'Original command.\n')
  expect((await loadSlashCommands()).map((command) => command.id)).toEqual(['original'])

  const alternateCommandsDir = path.join(workspaceDir, '.gambit', 'alternate-commands')
  await mkdir(alternateCommandsDir, { recursive: true })
  await writeFile(path.join(alternateCommandsDir, 'replacement.md'), 'Replacement command.\n')

  setSlashCommandDirectoriesForTesting({ project: alternateCommandsDir })
  expect((await loadSlashCommands()).map((command) => command.id)).toEqual(['replacement'])
})
