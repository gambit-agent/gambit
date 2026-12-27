import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, rename, rm, unlink } from 'node:fs/promises'
import path from 'node:path'

import { getTrimmedEnv, getTrimmedEnvOr } from '../lib/env'
import { renameWithRetry } from '../session/jsonl'
import { download, DownloadError, type DownloadOptions } from './download'
import { configurePath, isOnPath, resolveBinDir } from './install'
import { output, type OutputWriter } from './output'
import { formatMegabytes, ProgressBar, type ProgressStream } from './progress-bar'
import { applyRun, type Bytes, parseBlockIndex, planUpdate } from './update-blocks'
import { appVersion } from './version'

export interface UpdateOptions {
  version?: string
  installDir?: string
  noModifyPath: boolean
  help: boolean
}

/** What tests replace. */
export interface UpdateEnvironment {
  releasesUrl: string
  currentVersion: string
  platform: string
  /** Folder the command was started in. */
  folder: string
  /** The binary that is running. */
  executable: string
  progress: ProgressStream
  download: Pick<DownloadOptions, 'stallMs' | 'retryDelaysMs'>
}

const DEFAULT_REPO = 'gambit-agent/gambit'
const VERSION_PATTERN = /^\d+\.\d+\.\d+(-[A-Za-z0-9._-]+)?$/
const CHECKSUM_PATTERN = /^[a-f0-9]{64}$/i

const UPDATE_HELP = `Update Gambit CLI.

Usage:
  gambit update [latest|VERSION]
  gambit update --version VERSION

Options:
  -h, --help             Show this help.
  -v, --version VERSION  Install a specific release version, with or without leading v.
  --install-dir PATH     Install directory. Defaults to where Gambit is installed now.
  --no-modify-path       Do not update PATH.

Environment:
  GAMBIT_REPO            GitHub repository to download from. Default: gambit-agent/gambit.
  GAMBIT_BIN_DIR         Install directory. Defaults to where Gambit is installed now.
`

function printUpdateHelp(): void {
  process.stdout.write(UPDATE_HELP)
}

export function parseUpdateArgs(args: string[]): UpdateOptions {
  const options: UpdateOptions = { noModifyPath: false, help: false }

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ''

    if (arg === '-h' || arg === '--help') {
      options.help = true
      continue
    }

    if (arg === '--no-modify-path') {
      options.noModifyPath = true
      continue
    }

    if (arg === '-v' || arg === '--version') {
      const value = args[index + 1]
      if (!value) {
        throw new Error(`${arg} requires a version argument.`)
      }
      options.version = value
      index += 1
      continue
    }

    if (arg === '--install-dir') {
      const value = args[index + 1]
      if (!value) {
        throw new Error('--install-dir requires a path argument.')
      }
      options.installDir = value
      index += 1
      continue
    }

    if (arg.startsWith('-')) {
      throw new Error(`Unknown update option: ${arg}`)
    }

    if (options.version) {
      throw new Error(`Multiple versions provided: ${options.version} and ${arg}`)
    }

    options.version = arg
  }

  return options
}

/**
 * Bun reads the `.env` files of the current folder by itself. A project must
 * not decide where Gambit is downloaded from, or where it is installed.
 */
async function refuseProjectSettings(folder: string): Promise<void> {
  const names = (await readdir(folder).catch(() => [])).filter((name) => /^\.env(?:\..+)?$/.test(name))
  for (const name of names) {
    const text = await Bun.file(path.join(folder, name)).text().catch(() => '')
    const setting = /^\s*(?:export\s+)?(GAMBIT_REPO|GAMBIT_BIN_DIR)\s*[=:]/m.exec(text)?.[1]
    if (setting) throw new Error(`The ${name} file in this folder sets ${setting}. Run \`gambit update\` in another folder.`)
  }
}

/** Name of the release for this computer. */
function detectPlatform(): string {
  const { platform, arch } = process
  if (arch !== 'x64' && arch !== 'arm64') throw new Error(`There is no release for ${arch} processors.`)
  if (platform === 'win32') return `windows-${arch}`
  if (platform === 'darwin') {
    // An Intel build that runs through Rosetta makes way for the native one.
    const isTranslated = arch === 'x64' && runQuietly(['sysctl', '-n', 'sysctl.proc_translated']).trim() === '1'
    return `darwin-${isTranslated ? 'arm64' : arch}`
  }
  if (platform !== 'linux') throw new Error(`There is no release for ${platform}.`)
  const isMusl = existsSync('/etc/alpine-release') || /musl/i.test(runQuietly(['ldd', '--version']))
  return `linux-${arch}${isMusl ? '-musl' : ''}`
}

function runQuietly(command: string[]): string {
  try {
    const { stdout, stderr } = Bun.spawnSync(command)
    return `${stdout}${stderr}`
  } catch {
    return ''
  }
}

function getInstallDirectory({ installDir }: UpdateOptions, executable: string): string {
  if (installDir) return path.resolve(installDir)
  const configured = getTrimmedEnv('GAMBIT_BIN_DIR')
  if (configured) return path.resolve(configured)
  // From source the running program is Bun, not Gambit.
  return /^gambit(?:\.exe)?$/i.test(path.basename(executable))
    ? path.dirname(executable)
    : resolveBinDir({ noModifyPath: false })
}

async function readInstalled(files: readonly string[]): Promise<Bytes[]> {
  const contents = await Promise.all([...new Set(files)].map((file) => Bun.file(file).bytes().catch(() => null)))
  return contents.filter((content) => content !== null) as Bytes[]
}

interface Release {
  version: string
  checksum: string
  /** Address of the binary, without the extension of its other forms. */
  url: string
}

async function findRelease(requested: string, { releasesUrl, platform, download: options }: UpdateEnvironment): Promise<Release> {
  const from = requested === 'latest' ? 'latest/download' : `download/v${requested}`
  const manifest = await download(`${releasesUrl}/${from}/manifest.json`, options).catch((error: unknown) => {
    throw error instanceof DownloadError && error.status === 404 ? new Error(requested === 'latest' ? `There are no releases at ${releasesUrl}.` : `There is no release ${requested}.`) : error
  })
  const { version, platforms } = JSON.parse(new TextDecoder().decode(manifest)) as {
    version?: unknown
    platforms?: Record<string, { checksum?: unknown } | undefined>
  }
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) throw new Error('The release does not say which version it is.')
  const checksum = platforms?.[platform]?.checksum
  if (typeof checksum !== 'string' || !CHECKSUM_PATTERN.test(checksum)) throw new Error(`Gambit ${version} is not available for ${platform}.`)
  const extension = platform.startsWith('windows') ? '.exe' : ''
  // Not `latest`, which can become another one meanwhile.
  return { version, checksum: checksum.toLowerCase(), url: `${releasesUrl}/download/v${version}/gambit-${platform}${extension}` }
}

async function fetchBinary({ url }: Release, installed: readonly string[], { progress, download: options }: UpdateEnvironment): Promise<Bytes> {
  let bar: ProgressBar | undefined
  try {
    const index = await download(`${url}.blocks.json`, options).catch((error: unknown) => {
      if (error instanceof DownloadError && error.status === 404) return null
      throw error
    })
    if (!index) {
      // A release from before there were blocks.
      return await download(url, {
        ...options,
        onStart: (total) => { bar = new ProgressBar(total, progress) },
        onBytes: (received) => bar?.update(received),
      })
    }
    const plan = planUpdate(parseBlockIndex(new TextDecoder().decode(index)), await readInstalled(installed))
    bar = new ProgressBar(plan.downloadBytes, progress)
    let done = 0
    for (const run of plan.runs) {
      const data = await download(`${url}.blocks`, { ...options, range: run, onBytes: (received) => bar?.update(done + received) })
      await applyRun(plan, run, data)
      done += run.length
    }
    return plan.binary
  } finally {
    bar?.end()
  }
}

const REPLACED_SUFFIX = '.old-'

/** Windows cannot delete a program that is running, so what an update replaced is deleted later. */
export async function removeReplacedBinaries(directory: string): Promise<void> {
  const names = await readdir(directory).catch(() => [])
  await Promise.all(names
    .filter((name) => name.toLowerCase().startsWith(`gambit.exe${REPLACED_SUFFIX}`))
    .map((name) => unlink(path.join(directory, name)).catch(() => undefined)))
}

/** Put a new binary in place, also while the old one is running. There is a working one at any time. */
async function replaceBinary(destination: string, binary: Bytes): Promise<void> {
  const directory = path.dirname(destination)
  await mkdir(directory, { recursive: true })
  const fresh = `${destination}.new-${process.pid}`
  try {
    await Bun.write(fresh, binary)
    await chmod(fresh, 0o755)
    if (process.platform !== 'win32' || !existsSync(destination)) {
      await rename(fresh, destination)
      return
    }
    await removeReplacedBinaries(directory)
    // A running program can be renamed, but not replaced.
    const replaced = `${destination}${REPLACED_SUFFIX}${Date.now()}`
    await renameWithRetry(destination, replaced)
    try {
      await renameWithRetry(fresh, destination)
    } catch (error) {
      await rename(replaced, destination)
      throw error
    }
    await unlink(replaced).catch(() => undefined)
  } finally {
    await rm(fresh, { force: true }).catch(() => undefined)
  }
}

export async function runUpdate(
  args: string[],
  out: OutputWriter = output,
  replaced: Partial<UpdateEnvironment> = {},
): Promise<number> {
  let options: UpdateOptions
  try {
    options = parseUpdateArgs(args)
  } catch (error) {
    out.error(error instanceof Error ? error.message : String(error))
    out.error('Run `gambit update --help` for usage.')
    return 1
  }

  if (options.help) {
    printUpdateHelp()
    return 0
  }

  try {
    const environment: UpdateEnvironment = {
      releasesUrl: `https://github.com/${getTrimmedEnvOr('GAMBIT_REPO', DEFAULT_REPO)}/releases`,
      currentVersion: appVersion,
      platform: replaced.platform ?? detectPlatform(),
      folder: process.cwd(),
      executable: process.execPath,
      progress: process.stdout,
      download: {},
      ...replaced,
    }
    const { currentVersion, executable } = environment
    await refuseProjectSettings(environment.folder)
    const requested = options.version?.trim().replace(/^v/i, '') || 'latest'
    const isLatest = requested === 'latest' || requested === 'stable'
    if (!isLatest && !VERSION_PATTERN.test(requested)) throw new Error('The version must look like 1.2.3, v1.2.3 or latest.')

    const started = performance.now()
    const release = await findRelease(isLatest ? 'latest' : requested, environment)
    const directory = getInstallDirectory(options, executable)
    const destination = path.join(directory, process.platform === 'win32' ? 'gambit.exe' : 'gambit')
    if (release.version === currentVersion && existsSync(destination)) {
      out.info(`Gambit ${currentVersion} is already up to date.`)
      return 0
    }

    const repo = getTrimmedEnvOr('GAMBIT_REPO', DEFAULT_REPO)
    out.info(`Updating Gambit ${currentVersion} to ${release.version}${repo === DEFAULT_REPO ? '' : ` from ${repo}`}`)
    const binary = await fetchBinary(release, [destination, executable], environment)
    const checksum = new Bun.CryptoHasher('sha256').update(binary).digest('hex')
    if (checksum !== release.checksum) {
      throw new Error(`The download is damaged and was not installed (checksum ${checksum}, expected ${release.checksum}). Try again.`)
    }
    await replaceBinary(destination, binary)
    out.info(`Installed Gambit ${release.version} in ${destination} (${formatMegabytes(binary.byteLength)} MB, ${Math.max(1, Math.round((performance.now() - started) / 1_000))} s).`)
    out.info('Gambit windows that are open keep their version until you start them again.')

    if (!isOnPath(directory)) {
      if (options.noModifyPath || process.platform === 'win32') out.info(`${directory} is not on your PATH.`)
      else await configurePath(directory, { noModifyPath: false }, out)
    }
    return 0
  } catch (error) {
    out.error(`The update failed, your Gambit is unchanged. ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}
