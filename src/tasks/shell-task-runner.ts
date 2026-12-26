import { spawn } from 'node:child_process'
import { Readable } from 'node:stream'

import { MAX_SHELL_OUTPUT, workspaceRoot } from '../config'
import { bashExecutable } from '../lib/bash'
import { getChildEnvObject } from '../lib/env'
import { isInterrupted, type OnInterrupt } from '../lib/interrupts'
import { appendTruncationNotice, collectBoundedText } from '../lib/process-output'
import { formatShellResult } from '../lib/shell-output'
import { appendTaskOutput, writeTaskOutput } from './task-output'
import type { TaskRecord } from './task-types'
import { TaskRuntime } from './task-runtime'
import { trackWindowsJob } from './windows-job'

export interface ShellTaskResult {
  task: TaskRecord
  stdout: string
  stderr: string
  exitCode: number | null
  formattedOutput: string
  /** True when the command was killed because it exceeded its timeout (rather than user abort). */
  timedOut: boolean
  /** A message interrupted the wait. The command goes on and is reported later. */
  movedToBackground?: boolean
}

export interface ShellTaskRunOptions {
  background: boolean
  timeoutMs?: number
  cwd?: string
  /** Conversation/session this task was requested from (used to scope listings). */
  sessionId?: string
  /** Task of the agent running the command, if one does. */
  startedBy?: string
  /**
   * External cancellation signal (e.g. turn cancellation) that aborts the
   * command. Ignored for background tasks, which must outlive the turn and are
   * stopped through task management instead.
   */
  signal?: AbortSignal
  /** Lets a message end the wait for a foreground command. */
  onInterrupt?: OnInterrupt
  /** Report how a background command ended. One that moved there always is. */
  reportEnd?: boolean
}

/** Default timeout applied to foreground shell commands when none is provided. */
export const DEFAULT_FOREGROUND_SHELL_TIMEOUT_MS = 10 * 60_000

/** Grace period between SIGTERM and SIGKILL when tearing down a process group. */
const KILL_ESCALATION_GRACE_MS = 2_000

/**
 * How long a cancelled run waits for stdio to flush after the shell exits
 * before dropping pipes an orphaned descendant may still be holding.
 */
const ORPHANED_PIPE_GRACE_MS = 500

const isWindows = process.platform === 'win32'

function formatTimeoutDuration(ms: number): string {
  if (ms >= 60_000 && ms % 60_000 === 0) {
    return `${ms / 60_000}m`
  }
  if (ms >= 1_000 && ms % 1_000 === 0) {
    return `${ms / 1_000}s`
  }
  return `${ms}ms`
}

/**
 * Ends a still-open child pipe by signalling EOF rather than destroying it, so
 * readers finish with the output captured so far instead of an abort error.
 */
function endStream(stream: Readable | null): void {
  if (!stream || stream.readableEnded || stream.destroyed) {
    return
  }
  stream.once('end', () => stream.destroy())
  try {
    stream.push(null)
  } catch {
    // `readableEnded` only flips once 'end' has been *emitted*, so EOF may
    // already be set internally while the guard above still reads false. The
    // push then throws ERR_STREAM_PUSH_AFTER_EOF, which would surface out of
    // collectBoundedText and turn a cancelled run — which should return the
    // output captured so far — into a rejected promise. Nothing left to end.
  }
}

interface ShellExit {
  exitCode: number | null
  signal: string | null
}

/** Describe why a shell run failed without claiming a bogus exit code. */
function describeShellFailure({ exitCode, signal }: ShellExit): string {
  if (typeof exitCode === 'number') {
    return `Shell exited with code ${exitCode}`
  }
  return signal ? `Shell terminated by signal ${signal}` : 'Shell exited without an exit code'
}

export class ShellTaskRunner {
  constructor(private readonly taskRuntime: TaskRuntime) {}

  async run(command: string, options: ShellTaskRunOptions): Promise<ShellTaskResult> {
    const trimmedCommand = command.trim()
    if (!trimmedCommand) {
      throw new Error('No command provided.')
    }

    const createdTask = await this.taskRuntime.createTask({
      kind: 'shell',
      title: `Shell · ${trimmedCommand}`,
      background: options.background,
      status: 'running',
      startedAt: new Date().toISOString(),
      progressSummary: 'Running shell command',
      sessionId: options.sessionId,
      metadata: { command: trimmedCommand, cwd: options.cwd ?? workspaceRoot, startedBy: options.startedBy },
    })

    const controller = new AbortController()
    const unregister = this.taskRuntime.registerController(createdTask.id, controller)

    const effectiveTimeoutMs =
      options.timeoutMs && options.timeoutMs > 0
        ? options.timeoutMs
        : options.background
          ? null
          : DEFAULT_FOREGROUND_SHELL_TIMEOUT_MS
    // Track WHY the controller aborted so a timeout expiry can be reported
    // distinctly from a user/turn cancellation.
    let timedOut = false
    let timeout: ReturnType<typeof setTimeout> | null = null
    if (effectiveTimeoutMs !== null) {
      timeout = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, effectiveTimeoutMs)
    }

    // Only foreground runs are linked to the caller's cancellation signal.
    // Background tasks must survive turn aborts (ESC / next turn) and are
    // stopped only through their own task-management path.
    const externalSignal = options.background ? undefined : options.signal
    const onExternalAbort = () => controller.abort()
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort()
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true })
      }
    }

    let movedToBackground = false
    /** Go on without the caller. False when the command is ending anyway. */
    const detach = (): boolean => {
      if (this.taskRuntime.isFinishing(createdTask.id) || controller.signal.aborted) return false
      movedToBackground = true
      externalSignal?.removeEventListener('abort', onExternalAbort)
      // The default limit is for callers that wait. One that was asked for stays.
      if (timeout && !options.timeoutMs) clearTimeout(timeout)
      void this.taskRuntime.updateTask(createdTask.id, { background: true })
      return true
    }
    /** Call before saving the result; reports it afterwards if nobody gets it otherwise. */
    const prepareReport = () => {
      const { awaited } = this.taskRuntime.beginFinishing(createdTask.id)
      const wanted = !awaited && (movedToBackground || (options.background && options.reportEnd))
      return (task: TaskRecord | null, output: string) => {
        // Cancelled on request is no news; a timeout is.
        if (wanted && task && (timedOut || task.status !== 'cancelled')) this.taskRuntime.onJobEnd?.(task, output)
      }
    }

    const runProcess = async (): Promise<ShellTaskResult> => {
      // On POSIX, spawn detached so the shell becomes the leader of a new
      // process group; aborting kills the whole group (including
      // grandchildren), not just the direct bash process.
      //
      // Windows has no process groups to lead, and `detached: true` there gives
      // the child its own console window — every command run would pop up a
      // terminal. Keep it hidden and attach the process to a Windows job.
      const child = spawn(bashExecutable(), ['-lc', trimmedCommand], {
        cwd: options.cwd ?? workspaceRoot,
        // Not the raw process env: variables we synthesized for ourselves
        // (NODE_ENV=production, for React's build) would otherwise change how
        // the user's own build and install commands behave.
        env: getChildEnvObject(),
        detached: !isWindows,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      const job = isWindows && child.pid ? trackWindowsJob(child.pid) : null
      const killProcessTree = (force: boolean) => {
        const pid = child.pid
        if (typeof pid !== 'number' || pid <= 0) {
          return
        }
        if (isWindows) {
          if (job?.terminate()) return
          try {
            // /t includes descendants, /f forces termination.
            spawn('taskkill', ['/pid', String(pid), '/t', '/f'], {
              stdio: 'ignore',
              windowsHide: true,
            }).on('error', () => {
              try {
                child.kill()
              } catch {
                // Process already exited.
              }
            })
          } catch {
            try {
              child.kill()
            } catch {
              // Process already exited.
            }
          }
          return
        }
        const signal: NodeJS.Signals = force ? 'SIGKILL' : 'SIGTERM'
        try {
          process.kill(-pid, signal)
        } catch {
          try {
            child.kill(signal)
          } catch {
            // Process already exited.
          }
        }
      }

      let escalation: ReturnType<typeof setTimeout> | null = null
      const onAbort = () => {
        if (isWindows) {
          // Windows has no graceful signal to escalate from.
          killProcessTree(true)
          return
        }
        killProcessTree(false)
        escalation = setTimeout(() => {
          // Kill the whole group even if the direct shell already exited, so
          // grandchildren that ignore SIGTERM cannot linger and hold the pipes.
          killProcessTree(true)
        }, KILL_ESCALATION_GRACE_MS)
        escalation.unref?.()
      }
      if (controller.signal.aborted) {
        onAbort()
      } else {
        controller.signal.addEventListener('abort', onAbort, { once: true })
      }

      // 'close' (rather than 'exit') guarantees every byte of stdio was read
      // before the run resolves.
      const exited = new Promise<ShellExit>((resolve, reject) => {
        child.once('error', reject)
        child.once('close', (code, signal) => resolve({ exitCode: code, signal }))
      })

      // A cancelled run must not wait on a process that outlived the kill — on
      // Windows there is no process group, so a grandchild can survive taskkill
      // and hold the inherited pipes open long after the shell is gone. Once the
      // shell itself has exited, give the pipes a moment to flush and then drop
      // them so 'close' can fire.
      child.once('exit', () => {
        if (!controller.signal.aborted) {
          return
        }
        const dropPipes = setTimeout(() => {
          endStream(child.stdout)
          endStream(child.stderr)
        }, ORPHANED_PIPE_GRACE_MS)
        dropPipes.unref?.()
      })

      try {
        const stdoutStream = child.stdout
          ? (Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>)
          : null
        const stderrStream = child.stderr
          ? (Readable.toWeb(child.stderr) as unknown as ReadableStream<Uint8Array>)
          : null
        const [stdout, stderr, exit] = await Promise.all([
          collectBoundedText(stdoutStream, MAX_SHELL_OUTPUT),
          collectBoundedText(stderrStream, MAX_SHELL_OUTPUT),
          exited,
        ]).catch((error) => {
          // A pipe can fail while the command is still running.
          if (child.exitCode === null && child.signalCode === null) killProcessTree(true)
          throw error
        })
        const boundedStdout = appendTruncationNotice(stdout, 'stdout')
        const boundedStderr = appendTruncationNotice(stderr, 'stderr')
        const { exitCode } = exit
        const failure = describeShellFailure(exit)

        const wasCancelled = controller.signal.aborted
        const timeoutNotice =
          timedOut && effectiveTimeoutMs !== null
            ? `[Command timed out after ${formatTimeoutDuration(effectiveTimeoutMs)}. Pass timeoutMs for longer commands or use background:true.]`
            : null
        const baseOutput = formatShellResult(exitCode, boundedStdout, boundedStderr, { signal: exit.signal })
        const formattedOutput = timeoutNotice
          ? `${baseOutput}\n\n${timeoutNotice}`
          : wasCancelled
            ? `${baseOutput}\n\ncancelled: true`
            : baseOutput
        await writeTaskOutput(createdTask.id, formattedOutput)
        const report = prepareReport()

        const updatedTask = await this.taskRuntime.updateTask(createdTask.id, {
          status: wasCancelled ? 'cancelled' : exitCode === 0 ? 'completed' : 'failed',
          finishedAt: new Date().toISOString(),
          progressSummary: timeoutNotice
            ? `Shell command timed out after ${formatTimeoutDuration(effectiveTimeoutMs ?? 0)}`
            : wasCancelled
              ? 'Shell command cancelled'
              : exitCode === 0
                ? 'Shell command completed'
                : exitCode === null
                  ? failure
                  : `Shell command failed with ${exitCode}`,
          error: timeoutNotice ?? (wasCancelled || exitCode === 0 ? null : failure),
        })
        report(updatedTask, formattedOutput)

        return {
          task: updatedTask ?? createdTask,
          stdout: boundedStdout,
          stderr: boundedStderr,
          exitCode,
          formattedOutput,
          timedOut,
        }
      } finally {
        job?.close()
        controller.signal.removeEventListener('abort', onAbort)
        if (escalation) {
          clearTimeout(escalation)
        }
      }
    }

    // Spawn itself can throw before any child listeners are installed. Settle
    // the task before the caller sees the error, even if output storage failed.
    const execution = runProcess()
      .finally(() => {
        if (timeout) clearTimeout(timeout)
        externalSignal?.removeEventListener('abort', onExternalAbort)
      })
      .catch(async (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        const cancelled = controller.signal.aborted
        await appendTaskOutput(createdTask.id, `\n${message}`).catch(() => {
          // The task record also holds the error if the output file is unavailable.
        })
        const report = prepareReport()
        report(await this.taskRuntime.updateTask(createdTask.id, {
          status: cancelled ? 'cancelled' : 'failed',
          finishedAt: new Date().toISOString(),
          progressSummary: cancelled ? 'Shell command cancelled' : 'Shell command failed',
          error: message,
        }), message)
        throw error
      })
      .finally(unregister)

    if (options.background || (await isInterrupted(execution, options.onInterrupt) && detach())) {
      // Background callers receive errors through the task record.
      void execution.catch(() => {})

      return {
        movedToBackground,
        task: createdTask,
        stdout: '',
        stderr: '',
        exitCode: null,
        formattedOutput: '',
        timedOut: false,
      }
    }

    return execution
  }
}
