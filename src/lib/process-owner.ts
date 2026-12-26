import { generateId } from './id'

/**
 * Identifies the Gambit process that created a shared record (a running task,
 * a pending approval). Several Gambit processes share one user data directory,
 * so "still running" is only meaningful together with who is running it.
 */
export interface ProcessOwner {
  pid: number
  /** Unique per process start, so a recycled pid is not mistaken for us. */
  instanceId: string
}

export const currentProcessOwner: ProcessOwner = {
  pid: process.pid,
  instanceId: generateId(),
}

export function parseProcessOwner(value: unknown): ProcessOwner | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { pid, instanceId } = value as Record<string, unknown>
  return typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && typeof instanceId === 'string'
    ? { pid, instanceId }
    : undefined
}

export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Whether the process that created a record can still be working on it. */
export function isOwnerAlive(owner: ProcessOwner | undefined): boolean {
  if (!owner) return false
  if (owner.pid === process.pid) return owner.instanceId === currentProcessOwner.instanceId
  return isProcessAlive(owner.pid)
}
