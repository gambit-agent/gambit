import { afterEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { fixGitBashPrompt } from './git-bash'
import { parseLaunchOptions } from './launch-options'

let base = ''

afterEach(async () => {
  setUserGambitDirectoryForTesting(null)
  if (base) await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

test('a Git Bash rewritten slash command is fixed when MSYSTEM is set and the command exists', async () => {
  base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'gambit-gitbash-')))
  const root = path.join(base, 'repo')
  const home = path.join(base, 'home')
  await mkdir(path.join(root, '.gambit', 'commands'), { recursive: true })
  await mkdir(home, { recursive: true })
  await writeFile(
    path.join(root, '.gambit', 'commands', 'deploy.md'),
    ['---', 'description: custom', '---', 'Deploy $ARGUMENTS'].join('\n'),
  )
  setUserGambitDirectoryForTesting(home)

  const env = { MSYSTEM: 'MINGW64', ProgramFiles: 'C:\\Program Files' }
  const fakeGit = path.join(root, 'Git', 'cmd', 'git.exe')

  expect(fixGitBashPrompt('C:/Program Files/Git/review', { env, gitPath: fakeGit, cwd: root })).toBe('/review')
  expect(fixGitBashPrompt('C:/Program Files/Git/review fix src/a.ts', { env, gitPath: fakeGit, cwd: root })).toBe('/review fix src/a.ts')
  expect(fixGitBashPrompt('C:/Program Files/Git/goal match \\d+ in src\\', { env, gitPath: fakeGit, cwd: root })).toBe('/goal match \\d+ in src\\')
  expect(fixGitBashPrompt('C:/Program Files/Git/help', { env, gitPath: fakeGit, cwd: root })).toBe('/help')
  expect(fixGitBashPrompt('C:/Program Files/Git/not-a-command', { env, gitPath: fakeGit, cwd: root })).toBe('C:/Program Files/Git/not-a-command')
  expect(fixGitBashPrompt('C:/Program Files/Git/help', { env: { ProgramFiles: 'C:\\Program Files' }, gitPath: fakeGit, cwd: root })).toBe('C:/Program Files/Git/help')

  const parsed = parseLaunchOptions(['-p', 'C:/Program Files/Git/review fix'], { env, gitPath: fakeGit, cwd: root })
  expect(parsed.headless?.prompt).toBe('/review fix')

  // Custom commands count as existing commands too.
  const customRoot = path.join(root, 'Git')
  expect(fixGitBashPrompt(`${customRoot}/deploy hi`, { env: { MSYSTEM: 'MINGW64' }, gitPath: fakeGit, cwd: root })).toBe('/deploy hi')
  expect(fixGitBashPrompt(`${customRoot}/review hi`, { env: { MSYSTEM: 'MINGW64' }, gitPath: fakeGit, cwd: root })).toBe('/review hi')
})
