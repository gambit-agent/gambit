import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { setWorkspaceRootForTesting, workspaceRoot as originalWorkspaceRoot } from '../config'
import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import { DEFAULT_FOREGROUND_SHELL_TIMEOUT_MS, ShellTaskRunner } from './shell-task-runner'
import { TaskRuntime } from './task-runtime'

function isProcessAlive(pid: number): boolean {
  if (process.platform === 'win32') {
    const result = Bun.spawnSync(['tasklist', '/fi', 'PID eq ' + pid, '/fo', 'csv', '/nh'])
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
    return result.stdout.toString().includes('","' + pid + '","')
  }
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitForProcessDeath(pid: number, timeoutMs = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!isProcessAlive(pid)) {
      return true
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return !isProcessAlive(pid)
}

async function waitForPidFile(filePath: string, timeoutMs: number): Promise<number> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const pid = Number((await readFile(filePath, 'utf8')).trim())
      if (Number.isFinite(pid) && pid > 0) {
        return pid
      }
    } catch {
      // Not written yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`pid file was not written: ${filePath}`)
}

// MSYS assigns a virtual PID. Use its native PID when checking liveness from Bun.
const shellPid = process.platform === 'win32' ? '$(cat /proc/$$/winpid)' : '$$'
const grandchildPidFile = 'grandchild.pid'
const withGrandchild = [
  'sleep 60 &',
  process.platform === 'win32' ? 'pid=$(cat /proc/$!/winpid);' : 'pid=$!;',
  `echo "grandchild-pid:$pid"; echo "$pid" > ${grandchildPidFile}; wait`,
].join(' ')

describe('shell task runner', () => {
  let root = ''
  let runtime: TaskRuntime

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'gambit-shell-runner-'))
    setWorkspaceRootForTesting(root)
    setUserGambitDirectoryForTesting(root)
    runtime = new TaskRuntime()
  })

  afterEach(async () => {
    setUserGambitDirectoryForTesting(null)
    setWorkspaceRootForTesting(originalWorkspaceRoot)
    await rm(root, { recursive: true, force: true })
  })

  test('captures stdout, stderr, and exit code for foreground commands', async () => {
    const runner = new ShellTaskRunner(runtime)
    const result = await runner.run('echo hello-stdout; echo hello-stderr >&2', { background: false })

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('hello-stdout')
    expect(result.stderr).toContain('hello-stderr')
    expect(result.task.status).toBe('completed')
    expect(result.formattedOutput).toContain('exit_code: 0')
  })

  test('tells the model that oversized output was truncated', async () => {
    const runner = new ShellTaskRunner(runtime)
    const result = await runner.run('head -c 60000 /dev/zero | tr "\\0" x', { background: false })

    expect(result.formattedOutput).toContain('[stdout truncated]')
    expect(result.formattedOutput).not.toMatch(/\[truncated \d+ characters\]/)
  })

  test('applies a default foreground timeout when none is provided', () => {
    expect(DEFAULT_FOREGROUND_SHELL_TIMEOUT_MS).toBe(10 * 60_000)
  })

  test('a nonzero exit publishes the failure before the command returns', async () => {
    const runner = new ShellTaskRunner(runtime)
    const result = await runner.run('echo failed >&2; exit 7', { background: false })

    expect(result.exitCode).toBe(7)
    expect(result.stderr).toContain('failed')
    expect(runtime.getSnapshot().tasks[0]).toMatchObject({
      status: 'failed',
      error: 'Shell exited with code 7',
    })
    expect((await runtime.getTask(result.task.id))?.status).toBe('failed')
  })

  test('a timed-out command reports a failure exit code, not 0', async () => {
    const runner = new ShellTaskRunner(runtime)
    const result = await runner.run('sleep 60', { background: false, timeoutMs: 200 })

    expect(result.exitCode).not.toBe(0)
    const exitLine = result.formattedOutput.split('\n')[0] ?? ''
    expect(exitLine).toMatch(/^exit_code: \d+$/)
    expect(exitLine).not.toBe('exit_code: 0')
  }, 30_000)

  test.skipIf(process.platform === 'win32')('a signal-terminated command reports failure, not exit code 0', async () => {
    const runner = new ShellTaskRunner(runtime)
    const result = await runner.run('kill -TERM $$', { background: false })

    expect(result.exitCode).toBeNull()
    expect(result.formattedOutput).toContain('exit_code: 143')
    expect(result.formattedOutput).toContain('signal: SIGTERM')
    expect(result.formattedOutput).not.toContain('exit_code: 0')
    expect(result.task.status).toBe('failed')
    expect(result.task.error).toBe('Shell terminated by signal SIGTERM')
  }, 30_000)

  test('a foreground spawn error clears the running task before rejecting', async () => {
    const runner = new ShellTaskRunner(runtime)
    await expect(runner.run('pwd', {
      background: false,
      cwd: path.join(root, 'missing'),
    })).rejects.toThrow()

    const task = runtime.getSnapshot().tasks[0]!
    expect(task.status).toBe('failed')
    expect(task.finishedAt).toBeTruthy()
    expect(task.error).toBeTruthy()
    expect((await runtime.getTask(task.id))?.status).toBe('failed')
  })

  test('a background spawn error wakes task waiters with a failure', async () => {
    const runner = new ShellTaskRunner(runtime)
    const { task } = await runner.run('pwd', { background: true, cwd: path.join(root, 'missing') })
    const [finished] = await runtime.waitForTasks([task.id], { timeoutMs: 3000 })
    expect(finished?.status).toBe('failed')
    expect(finished?.error).toBeTruthy()
  })

  test('unwritable shell output does not prevent recording a failure', async () => {
    const runner = new ShellTaskRunner(runtime)
    const unsubscribe = runtime.subscribe(() => {
      const task = runtime.getSnapshot().tasks[0]
      // A directory at the output file path rejects both writes and appends.
      if (task?.status === 'running' && task.outputPath) mkdirSync(task.outputPath)
    })
    try {
      await expect(runner.run('exit 1', { background: false })).rejects.toThrow()
      const task = runtime.getSnapshot().tasks[0]!
      expect(task.status).toBe('failed')
      expect(task.error).toBeTruthy()
      expect((await runtime.getTask(task.id))?.status).toBe('failed')
    } finally {
      unsubscribe()
    }
  })

  test('timeout kills the entire process group, including grandchildren', async () => {
    const runner = new ShellTaskRunner(runtime)
    const startedAt = Date.now()

    // The grandchild `sleep` holds the stdout pipe open; without a group kill
    // the runner would hang until the grandchild exits on its own.
    const result = await runner.run(withGrandchild, {
      background: false,
      // Long enough for a login shell to start on a loaded CI machine.
      timeoutMs: 3_000,
    })

    expect(Date.now() - startedAt).toBeLessThan(15_000)
    expect(result.task.status).toBe('cancelled')
    expect(result.timedOut).toBe(true)
    expect(result.formattedOutput).toContain('timed out after 3s')
    expect(result.formattedOutput).not.toContain('cancelled: true')

    const match = result.stdout.match(/grandchild-pid:(\d+)/)
    expect(match).toBeTruthy()
    const grandchildPid = Number(match![1])
    expect(await waitForProcessDeath(grandchildPid, 5_000)).toBe(true)
  }, 30_000)

  test('external abort signal cancels a foreground command and its children', async () => {
    const runner = new ShellTaskRunner(runtime)
    const controller = new AbortController()

    const run = runner.run(withGrandchild, {
      background: false,
      signal: controller.signal,
    })
    // Abort once the child exists, however long the shell took to start.
    await waitForPidFile(path.join(root, grandchildPidFile), 15_000)
    const abortedAt = Date.now()
    controller.abort()
    const result = await run

    expect(Date.now() - abortedAt).toBeLessThan(15_000)
    expect(result.task.status).toBe('cancelled')
    expect(result.timedOut).toBe(false)
    expect(result.formattedOutput).toContain('cancelled: true')
    expect(result.formattedOutput).not.toContain('timed out')

    const match = result.stdout.match(/grandchild-pid:(\d+)/)
    expect(match).toBeTruthy()
    expect(await waitForProcessDeath(Number(match![1]), 5_000)).toBe(true)
  }, 30_000)

  test('already-aborted signal cancels immediately', async () => {
    const runner = new ShellTaskRunner(runtime)
    const controller = new AbortController()
    controller.abort()

    const result = await runner.run('sleep 60', {
      background: false,
      signal: controller.signal,
    })
    expect(result.task.status).toBe('cancelled')
  }, 30_000)

  test('timeout expiry is reported distinctly from user abort', async () => {
    const runner = new ShellTaskRunner(runtime)
    const result = await runner.run('sleep 60', { background: false, timeoutMs: 200 })

    expect(result.task.status).toBe('cancelled')
    expect(result.timedOut).toBe(true)
    expect(result.formattedOutput).toContain(
      '[Command timed out after 200ms. Pass timeoutMs for longer commands or use background:true.]',
    )
    expect(result.formattedOutput).not.toContain('cancelled: true')
    expect(result.task.progressSummary).toContain('timed out')
  }, 30_000)

  test('background tasks ignore the external turn signal', async () => {
    const runner = new ShellTaskRunner(runtime)

    // An already-aborted signal must not prevent a background task from starting.
    const abortedController = new AbortController()
    abortedController.abort()
    const pidFileA = path.join(root, 'bg-pid-a')
    const startedResult = await runner.run(`echo ${shellPid} > bg-pid-a; sleep 60`, {
      background: true,
      signal: abortedController.signal,
    })
    expect(startedResult.task.status).toBe('running')
    const pidA = await waitForPidFile(pidFileA, 5_000)
    expect(isProcessAlive(pidA)).toBe(true)

    // Aborting the signal after start must not kill a background task.
    const controller = new AbortController()
    const pidFileB = path.join(root, 'bg-pid-b')
    const second = await runner.run(`echo ${shellPid} > bg-pid-b; sleep 60`, {
      background: true,
      signal: controller.signal,
    })
    const pidB = await waitForPidFile(pidFileB, 5_000)
    expect(isProcessAlive(pidB)).toBe(true)
    controller.abort()
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(isProcessAlive(pidB)).toBe(true)

    await Promise.all([runtime.cancelTask(startedResult.task.id), runtime.cancelTask(second.task.id)])
    expect(await waitForProcessDeath(pidA)).toBe(true)
    expect(await waitForProcessDeath(pidB)).toBe(true)
  }, 30_000)
})

test('quitting stops running commands, so none outlives Gambit', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'gambit-stop-all-'))
  setWorkspaceRootForTesting(root)
  setUserGambitDirectoryForTesting(root)
  try {
    const runtime = new TaskRuntime()
    await runtime.initialize()
    // Nothing to stop must not cost any time.
    await runtime.stopAll()
    const pidFile = path.join(root, 'pid')
    const { task } = await new ShellTaskRunner(runtime).run(
      process.platform === 'win32' ? 'cat /proc/$$/winpid > pid; sleep 60' : 'echo $$ > pid; sleep 60',
      { background: true, cwd: root },
    )
    const pid = await waitForPidFile(pidFile, 10_000)
    expect(isProcessAlive(pid)).toBe(true)
    await runtime.stopAll()
    expect(await waitForProcessDeath(pid)).toBe(true)
    expect((await runtime.getTask(task.id))?.status).toBe('cancelled')
  } finally {
    setUserGambitDirectoryForTesting(null)
    setWorkspaceRootForTesting(originalWorkspaceRoot)
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}, 30_000)
