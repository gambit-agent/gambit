import { spawn } from 'node:child_process'
import path from 'node:path'
import { Readable } from 'node:stream'

import { bashExecutable } from '../lib/bash'
import { getChildEnvObject } from '../lib/env'
import { collectBoundedText } from '../lib/process-output'
import { trackProcessTree } from '../tasks/process-tree'
import type { CommandHook } from './hook-config'

const isWindows = process.platform === 'win32'
const MAX_OUTPUT_CHARS = 100_000
const KILL_GRACE_MS = 1_000

export interface HookProcessResult {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

/** What it takes to run a command the way hooks run: without a terminal, a task or a login shell. */
export type HookProcess = Pick<CommandHook, 'command' | 'args' | 'shell' | 'timeoutMs'>

function getCommandLine({ command, args, shell }: HookProcess, projectDirectory: string): [string, string[]] {
  // Without a shell nobody else fills this in.
  const fill = (text: string) => text.replace(/\$\{(?:GAMBIT|CLAUDE)_PROJECT_DIR\}/g, () => projectDirectory)
  if (args) return [fill(command), args.map(fill)]
  if (shell === 'powershell') return [Bun.which('pwsh') ?? 'powershell', ['-NoProfile', '-NonInteractive', '-Command', command]]
  return [bashExecutable(), ['-c', command]]
}

function getEnvironment(projectDirectory: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...getChildEnvObject(), GAMBIT_PROJECT_DIR: projectDirectory, CLAUDE_PROJECT_DIR: projectDirectory }
  if (isWindows) {
    // Git's tools, such as cat and grep, are only on the path of a login shell, which takes long to start.
    const key = Object.keys(env).find((name) => name.toLowerCase() === 'path') ?? 'PATH'
    env[key] = [env[key], path.dirname(bashExecutable())].filter(Boolean).join(path.delimiter)
  }
  return env
}

/** Runs one hook with `input` as JSON on its standard input. Throws when it cannot be started. */
export async function runHookProcess(
  hook: HookProcess,
  input: unknown,
  { cwd, projectDirectory, signal }: { cwd: string; projectDirectory: string; signal?: AbortSignal },
): Promise<HookProcessResult> {
  signal?.throwIfAborted()
  const [file, args] = getCommandLine(hook, projectDirectory)
  const child = spawn(file, args, {
    cwd, env: getEnvironment(projectDirectory), detached: !isWindows, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  })
  const { kill, release } = trackProcessTree(child)
  let timedOut = false
  let secondKill: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    kill(isWindows)
    secondKill ??= setTimeout(() => {
      kill(true)
      // Something it started may still hold on to these.
      child.stdout.destroy()
      child.stderr.destroy()
    }, KILL_GRACE_MS)
  }
  const timeout = setTimeout(() => {
    timedOut = true
    stop()
  }, hook.timeoutMs)
  signal?.addEventListener('abort', stop, { once: true })
  try {
    const exit = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    })
    // A hook need not read what it gets.
    child.stdin.on('error', () => undefined)
    child.stdin.end(JSON.stringify(input))
    const read = (stream: Readable) =>
      collectBoundedText(Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>, MAX_OUTPUT_CHARS)
        .then(({ text }) => text, () => '')
    const [stdout, stderr, exitCode] = await Promise.all([read(child.stdout), read(child.stderr), exit])
    signal?.throwIfAborted()
    return { exitCode, stdout: stdout.trim(), stderr: stderr.trim(), timedOut }
  } finally {
    clearTimeout(timeout)
    // Once it is gone, its id and handle can belong to another command.
    clearTimeout(secondKill)
    signal?.removeEventListener('abort', stop)
    release()
  }
}
