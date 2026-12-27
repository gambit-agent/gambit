import { expect, test } from 'bun:test'
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

const root = path.join(import.meta.dir, '../..')
const isWindows = process.platform === 'win32'

test('the Bash installers run on the Bash 3.2 that comes with macOS', async () => {
  for (const name of ['install', 'install.sh']) {
    const lines = (await Bun.file(path.join(root, name)).text()).split('\n').filter((line) => !/^\s*#/.test(line))
    // ${name,,} and ${name^^}, associative arrays, mapfile, &>> and |& came with Bash 4.
    expect(lines.filter((line) => /\$\{[^}]*(?:,,|\^\^)[^}]*\}|declare -A|\bmapfile\b|\breadarray\b|&>>|\|&/.test(line))).toEqual([])
    // Early versions of 3.2 cannot read a pattern with parentheses in the condition itself.
    expect(lines.filter((line) => /=~ [^$]*\(/.test(line))).toEqual([])
  }
})

test.skipIf(!isWindows)('install.ps1 replaces a Gambit that is running', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gambit-installer-'))
  const destination = path.join(directory, 'gambit.exe')
  const next = path.join(directory, 'next.bin')
  await copyFile(process.execPath, destination)
  await Bun.write(next, 'the next version')
  const running = Bun.spawn([destination, '-e', 'console.log("ready"); setTimeout(() => {}, 60_000)'], { stdout: 'pipe' })
  try {
    await running.stdout.getReader().read()
    const installer = Bun.spawn([
      'powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'install.ps1'),
      '-Binary', next, '-InstallDir', directory, '-NoModifyPath',
    ], { stdout: 'pipe', stderr: 'pipe' })
    const [printed, code] = await Promise.all([new Response(installer.stdout).text(), installer.exited])
    expect(printed).toContain('Gambit windows that are open keep their version')
    expect(code).toBe(0)
    expect(await Bun.file(destination).text()).toBe('the next version')
    expect(running.exitCode).toBeNull()
    // The updater looks for this name to delete it later.
    expect((await readdir(directory)).filter((name) => name.startsWith('gambit.exe.old-'))).toHaveLength(1)
  } finally {
    running.kill()
    await running.exited
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}, 30_000)
