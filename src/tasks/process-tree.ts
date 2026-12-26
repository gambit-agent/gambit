import { type ChildProcess, spawn } from 'node:child_process'

import { trackWindowsJob } from './windows-job'

const isWindows = process.platform === 'win32'

/**
 * Follows a child so that everything it started can be stopped with it. On
 * POSIX it must have been spawned `detached`, as the leader of its own group.
 */
export function trackProcessTree(child: ChildProcess): { kill(force: boolean): void; release(): void } {
  const job = isWindows && child.pid ? trackWindowsJob(child.pid) : null
  const killChild = (signal?: NodeJS.Signals) => {
    try {
      child.kill(signal)
    } catch {
      // Process already exited.
    }
  }
  let isReleased = false
  const kill = (force: boolean): void => {
    const pid = child.pid
    // After the release its id and handle can belong to another command.
    if (isReleased || typeof pid !== 'number' || pid <= 0) return
    if (isWindows) {
      if (job?.terminate()) return
      try {
        // /t includes descendants, /f forces termination.
        spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }).on('error', () => killChild())
      } catch {
        killChild()
      }
      return
    }
    const signal: NodeJS.Signals = force ? 'SIGKILL' : 'SIGTERM'
    try {
      process.kill(-pid, signal)
    } catch {
      killChild(signal)
    }
  }
  const release = (): void => {
    if (isReleased) return
    isReleased = true
    job?.close()
  }
  return { kill, release }
}
