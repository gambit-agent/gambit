import { afterAll, afterEach, beforeEach, expect, test } from 'bun:test'
import { chmod, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { createOutputWriter } from './output'
import { parseUpdateArgs, removeReplacedBinaries, runUpdate } from './update'
import { type Bytes, packBlocks } from './update-blocks'

test('parses update arguments', () => {
  expect(parseUpdateArgs([])).toEqual({ version: undefined, installDir: undefined, noModifyPath: false, help: false })
  expect(parseUpdateArgs(['0.8.0']).version).toBe('0.8.0')
  expect(parseUpdateArgs(['--version', 'v0.8.0']).version).toBe('v0.8.0')
  expect(parseUpdateArgs(['latest', '--install-dir', '/tmp/bin', '--no-modify-path']))
    .toMatchObject({ version: 'latest', installDir: '/tmp/bin', noModifyPath: true })
})

test('rejects invalid update arguments', () => {
  expect(() => parseUpdateArgs(['--version'])).toThrow('--version requires a version argument.')
  expect(() => parseUpdateArgs(['--install-dir'])).toThrow('--install-dir requires a path argument.')
  expect(() => parseUpdateArgs(['--bad'])).toThrow('Unknown update option: --bad')
  expect(() => parseUpdateArgs(['0.8.0', '0.8.1'])).toThrow('Multiple versions provided')
})

test('versions up to 0.24.0 can still patch the install script', async () => {
  // They look for this line, and warn when it is gone.
  expect(await Bun.file(path.join(import.meta.dir, '../../install')).text()).toContain('\n  cp "$source" "$destination"\n')
})

const MB = 1024 * 1024
const PLATFORM = 'linux-x64'
const launcher = process.platform === 'win32' ? 'gambit.exe' : 'gambit'

/** Random, so that nothing is alike by accident and compression does not hide the size. */
function noise(size: number): Bytes {
  const bytes = new Uint8Array(size)
  for (let at = 0; at < size; at += 65_536) crypto.getRandomValues(bytes.subarray(at, Math.min(size, at + 65_536)))
  return bytes
}

const sha256 = (bytes: Bytes) => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')

/** What GitHub has, and how it behaves. */
const files = new Map<string, Bytes | string>()
const requests: string[] = []
let sent = 0
/** Called with every request; a number of bytes ends the connection after them, 'stall' keeps it open. */
let misbehave: (name: string) => number | 'stall' | undefined = () => undefined

const server = Bun.serve({
  port: 0,
  idleTimeout: 30,
  fetch(request) {
    const name = new URL(request.url).pathname.slice(1)
    const range = request.headers.get('range')?.match(/bytes=(\d+)-(\d*)/)
    requests.push(range ? `${name} ${range[1]}-${range[2]}` : name)
    const file = files.get(name)
    if (file === undefined) return new Response('Not Found', { status: 404 })
    const whole = typeof file === 'string' ? new TextEncoder().encode(file) : file
    const start = Number(range?.[1] ?? 0)
    const body = whole.subarray(start, range?.[2] ? Number(range[2]) + 1 : undefined)
    const headers = { 'Content-Length': String(body.byteLength) }
    const problem = misbehave(name)
    if (problem === undefined) {
      sent += body.byteLength
      return new Response(body, { status: range ? 206 : 200, headers })
    }
    const given = problem === 'stall' ? 1_000 : problem
    sent += given
    return new Response(new ReadableStream({
      async start(controller) {
        controller.enqueue(body.slice(0, given))
        if (problem === 'stall') return
        await Bun.sleep(20)
        controller.close()
      },
    }), { status: range ? 206 : 200 })
  },
})
afterAll(() => server.stop(true))

let directory = ''
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'gambit-update-test-'))
  files.clear()
  requests.length = 0
  sent = 0
  misbehave = () => undefined
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

async function publish(version: string, binary: Bytes, { blocks = true, isLatest = true } = {}): Promise<void> {
  const manifest = JSON.stringify({ version, platforms: { [PLATFORM]: { checksum: sha256(binary) } } })
  if (isLatest) files.set('latest/download/manifest.json', manifest)
  files.set(`download/v${version}/manifest.json`, manifest)
  files.set(`download/v${version}/gambit-${PLATFORM}`, binary)
  if (!blocks) return
  const { index, packed } = await packBlocks(binary, 3)
  files.set(`download/v${version}/gambit-${PLATFORM}.blocks`, packed)
  files.set(`download/v${version}/gambit-${PLATFORM}.blocks.json`, JSON.stringify(index))
}

async function update(args: string[] = [], currentVersion = '1.0.0') {
  let text = ''
  let progress = ''
  const stream = { write: (chunk: string) => { text += chunk } }
  const code = await runUpdate(['--no-modify-path', ...args], createOutputWriter(stream, stream), {
    releasesUrl: server.url.href.replace(/\/$/, ''),
    currentVersion,
    platform: PLATFORM,
    folder: directory,
    executable: path.join(directory, launcher),
    progress: { isTTY: true, columns: 100, write: (chunk: string) => { progress += chunk } },
    download: { stallMs: 150, retryDelaysMs: [1, 1, 1] },
  })
  return { code, text, progress }
}

const installed = () => Bun.file(path.join(directory, launcher)).bytes()
const install = (binary: Bytes) => Bun.write(path.join(directory, launcher), binary)

test('fetches only what changed, shows how far it is and replaces the binary', async () => {
  const old = noise(20 * MB + 5_000)
  // A changed part in the middle, and an end of another length.
  const next = new Uint8Array(Buffer.concat([old.subarray(0, 8 * MB), noise(2 * MB), old.subarray(10 * MB, 20 * MB), noise(300_000)]))
  await install(old)
  await publish('1.1.0', next)
  const { code, text, progress } = await update()
  expect(code).toBe(0)
  expect(text).toContain('Updating Gambit 1.0.0 to 1.1.0')
  expect(text).toContain(`Installed Gambit 1.1.0 in ${path.join(directory, launcher)}`)
  expect(sha256(await installed() as Bytes)).toBe(sha256(next))
  expect(sent).toBeLessThan(2.5 * MB)
  expect(progress).toContain('0%')
  expect(progress).toContain('100%  2.4 of 2.4 MB')
  expect(requests.some((name) => name === `download/v1.1.0/gambit-${PLATFORM}`)).toBe(false)
  if (process.platform !== 'win32') expect((await Bun.file(path.join(directory, launcher)).stat()).mode & 0o777).toBe(0o755)
  // Nothing is left behind.
  expect(await readdir(directory)).toEqual([launcher])
})

test('without anything in common, or anything installed, it fetches all blocks', async () => {
  const next = noise(3 * MB)
  await publish('1.1.0', next)
  expect((await update()).code).toBe(0)
  expect(await installed()).toEqual(next)
})

test('does nothing when the version is installed already', async () => {
  await install(noise(100))
  await publish('1.1.0', noise(MB))
  const { code, text } = await update([], '1.1.0')
  expect([code, text]).toEqual([0, 'Gambit 1.1.0 is already up to date.\n'])
  expect(requests).toEqual(['latest/download/manifest.json'])
})

test('installs an older release that has no blocks', async () => {
  const old = noise(3 * MB)
  await install(noise(MB))
  await publish('0.9.0', old, { blocks: false, isLatest: false })
  const { code, progress } = await update(['v0.9.0'])
  expect(code).toBe(0)
  expect(progress).toContain('100%')
  expect(await installed()).toEqual(old)
})

test('goes on where it was when the connection drops or stalls', async () => {
  const next = noise(4 * MB)
  await publish('1.1.0', next)
  const problems: Array<number | 'stall'> = [MB, 'stall', 2 * MB]
  misbehave = (name) => (name.endsWith('.blocks') ? problems.shift() : undefined)
  expect((await update()).code).toBe(0)
  expect(await installed()).toEqual(next)
  const starts = requests.filter((name) => name.includes('.blocks ')).map((name) => Number(/ (\d+)-/.exec(name)![1]))
  expect(starts).toEqual([0, MB, MB + 1_000, 3 * MB + 1_000])
})

test('keeps the installed version when the download fails or is damaged', async () => {
  const old = noise(MB)
  await install(old)
  await publish('1.1.0', noise(2 * MB))
  misbehave = (name) => (name.endsWith('.blocks') ? 0 : undefined)
  const failed = await update()
  expect(failed.code).toBe(1)
  expect(failed.text).toContain('your Gambit is unchanged. Could not download')
  expect(failed.text).toContain('the connection was lost')

  misbehave = () => undefined
  files.set('latest/download/manifest.json', JSON.stringify({ version: '1.1.0', platforms: { [PLATFORM]: { checksum: 'a'.repeat(64) } } }))
  const damaged = await update()
  expect(damaged.code).toBe(1)
  expect(damaged.text).toContain('damaged and was not installed')
  expect(await installed()).toEqual(old)
  expect(await readdir(directory)).toEqual([launcher])
})

test('a project cannot decide where Gambit comes from', async () => {
  await publish('1.1.0', noise(100))
  for (const [name, line] of [['.env', 'GAMBIT_REPO=someone/else'], ['.env.local', '  export GAMBIT_BIN_DIR = ".\\bin"']] as const) {
    await Bun.write(path.join(directory, name), `API_KEY=x\n${line}\n`)
    const { code, text } = await update()
    expect(code).toBe(1)
    expect(text).toContain(`The ${name} file in this folder sets ${name === '.env' ? 'GAMBIT_REPO' : 'GAMBIT_BIN_DIR'}.`)
    await rm(path.join(directory, name))
  }
  expect(requests).toEqual([])
  await Bun.write(path.join(directory, '.env'), 'API_KEY=x\n# GAMBIT_REPO=someone/else\n')
  expect((await update()).code).toBe(0)
})

test('says what is wrong with a release', async () => {
  await publish('1.1.0', noise(100))
  expect((await update(['9.9.9'])).text).toContain('There is no release 9.9.9.')
  expect((await update(['../evil'])).text).toContain('The version must look like 1.2.3')
  files.set('latest/download/manifest.json', JSON.stringify({ version: '1.1.0', platforms: {} }))
  expect((await update()).text).toContain(`Gambit 1.1.0 is not available for ${PLATFORM}.`)
  files.set('latest/download/manifest.json', JSON.stringify({ version: '../../evil', platforms: { [PLATFORM]: { checksum: 'a'.repeat(64) } } }))
  expect((await update()).text).toContain('does not say which version it is')
  expect(await readdir(directory)).toEqual([])
})

test('replaces a program while it runs', async () => {
  const running = path.join(directory, launcher)
  await Bun.write(running, Bun.file(process.execPath))
  await chmod(running, 0o755)
  const child = Bun.spawn([running, '-e', 'console.log("ready"); setTimeout(() => {}, 60000)'], { stdout: 'pipe' })
  try {
    const reader = child.stdout.getReader()
    await reader.read()
    const next = noise(2 * MB)
    await publish('1.1.0', next)
    expect((await update()).code).toBe(0)
    expect(await installed()).toEqual(next)
    expect(child.exitCode).toBeNull()
  } finally {
    child.kill()
    await child.exited
  }
  // Windows only lets go of the old one now.
  for (let attempt = 0; attempt < 20 && (await readdir(directory)).length > 1; attempt += 1) {
    await removeReplacedBinaries(directory)
    await Bun.sleep(50)
  }
  expect(await readdir(directory)).toEqual([launcher])
}, 20_000)
