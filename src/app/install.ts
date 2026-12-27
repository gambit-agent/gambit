import { appendFile, chmod, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

import { getEnv } from '../lib/env'
import { output, type OutputWriter } from './output'

export interface InstallOptions {
  target?: string
  installDir?: string
  noModifyPath: boolean
}

function parseInstallArgs(args: string[]): InstallOptions {
  const options: InstallOptions = { noModifyPath: false }
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? ''

    if (arg === '--no-modify-path') {
      options.noModifyPath = true
      continue
    }

    if (arg === '--install-dir') {
      const value = args[index + 1]
      if (value) {
        options.installDir = value
        index += 1
      }
      continue
    }

    if (!arg.startsWith('-')) {
      options.target = arg
    }
  }
  return options
}

export function resolveBinDir(options: InstallOptions): string {
  if (options.installDir) {
    return options.installDir
  }
  const gambitBinDir = getEnv('GAMBIT_BIN_DIR')
  if (gambitBinDir) {
    return gambitBinDir
  }
  const xdgBin = getEnv('XDG_BIN_HOME')
  if (xdgBin) return xdgBin
  return path.join(homedir(), '.local', 'bin')
}

export function isOnPath(dir: string): boolean {
  const rawPath = getEnv('PATH') ?? ''
  const separator = process.platform === 'win32' ? ';' : ':'
  return rawPath.split(separator).some((entry) => path.resolve(entry) === path.resolve(dir))
}

async function fileExists(filePath: string): Promise<boolean> {
  return Bun.file(filePath).exists()
}

async function addPathCommand(configFile: string, command: string, binDir: string, out: OutputWriter): Promise<boolean> {
  const existing = await Bun.file(configFile).text().catch(() => '')
  if (existing.split(/\r?\n/).includes(command)) {
    out.info(`PATH entry already exists in ${configFile}`)
    return true
  }

  await appendFile(configFile, `\n# Gambit CLI\n${command}\n`, 'utf8')
  out.info(`Added ${binDir} to PATH in ${configFile}`)
  return true
}

export async function configurePath(binDir: string, options: InstallOptions, out: OutputWriter): Promise<void> {
  if (options.noModifyPath || isOnPath(binDir) || process.platform === 'win32') {
    return
  }

  const shellName = path.basename(getEnv('SHELL') ?? '')
  const xdgConfigHome = getEnv('XDG_CONFIG_HOME') ?? path.join(homedir(), '.config')
  let configFiles: string[]
  let command: string

  switch (shellName) {
    case 'fish':
      configFiles = [path.join(homedir(), '.config', 'fish', 'config.fish')]
      command = `fish_add_path "${binDir}"`
      break
    case 'zsh': {
      const zdotdir = getEnv('ZDOTDIR') ?? homedir()
      configFiles = [
        path.join(zdotdir, '.zshrc'),
        path.join(zdotdir, '.zshenv'),
        path.join(xdgConfigHome, 'zsh', '.zshrc'),
        path.join(xdgConfigHome, 'zsh', '.zshenv'),
      ]
      command = `export PATH="${binDir}:$PATH"`
      break
    }
    default:
      configFiles = [
        path.join(homedir(), '.bashrc'),
        path.join(homedir(), '.bash_profile'),
        path.join(homedir(), '.profile'),
        path.join(xdgConfigHome, 'bash', '.bashrc'),
        path.join(xdgConfigHome, 'bash', '.bash_profile'),
      ]
      command = `export PATH="${binDir}:$PATH"`
      break
  }

  for (const configFile of configFiles) {
    if (await fileExists(configFile)) {
      await addPathCommand(configFile, command, binDir, out)
      return
    }
  }

  out.info('')
  out.info(`${binDir} is not on your PATH. Add it with:`)
  out.info(`  ${command}`)
}

export async function runInstall(args: string[], out: OutputWriter = output): Promise<number> {
  const options = parseInstallArgs(args)
  const sourcePath = process.execPath

  if (!sourcePath) {
    out.error('Unable to determine the current executable path.')
    return 1
  }

  const binDir = resolveBinDir(options)
  const launcherName = process.platform === 'win32' ? 'gambit.exe' : 'gambit'
  const destination = path.join(binDir, launcherName)

  await mkdir(binDir, { recursive: true })
  await Bun.write(destination, Bun.file(sourcePath))
  await chmod(destination, 0o755)

  out.info(`Installed gambit to ${destination}`)
  if (options.target) {
    out.info(`Requested target: ${options.target}`)
  }

  await configurePath(binDir, options, out)

  if (!isOnPath(binDir)) {
    out.info('')
    if (options.noModifyPath || process.platform === 'win32') {
      out.info(`Note: ${binDir} is not on your PATH. Add it before running gambit globally.`)
      if (process.platform !== 'win32') {
        out.info(`  export PATH="${binDir}:$PATH"`)
      }
      out.info('')
    }
    if (process.platform === 'win32') {
      out.info('Then reload your terminal.')
    } else {
      out.info(`Then reload your shell or run:  export PATH="${binDir}:$PATH"`)
    }
  }

  return 0
}
