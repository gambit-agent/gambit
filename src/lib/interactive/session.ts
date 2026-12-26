import { cyclePermissionMode, DEFAULT_INTERACTIVE_PERMISSION_MODE, type PermissionMode } from '../../permissions/permission-rules'

export type { PermissionMode }

const MAX_REWIND_POINTS = 50

/** `Point` is whatever a rewind needs to return to the moment before a message. */
export class InteractiveSession<Point = unknown> {
  constructor(private thinking = false) {}

  private permissionMode: PermissionMode = DEFAULT_INTERACTIVE_PERMISSION_MODE
  private abortController: AbortController | null = null
  private readonly rewindPoints: Point[] = []

  get isThinkingEnabled(): boolean {
    return this.thinking
  }

  toggleThinking(): boolean {
    this.thinking = !this.thinking
    return this.thinking
  }

  get currentPermissionMode(): PermissionMode {
    return this.permissionMode
  }

  cyclePermissionMode(): PermissionMode {
    this.permissionMode = cyclePermissionMode(this.permissionMode)
    return this.permissionMode
  }

  /**
   * True while a run started via `startRun` has not yet been cleared or
   * aborted. Unlike store-derived `isRunning` snapshots, this flips
   * synchronously on submit, so it can guard against double-submission.
   */
  get isRunActive(): boolean {
    return this.abortController !== null
  }

  startRun(): AbortSignal {
    this.abortController?.abort()
    this.abortController = new AbortController()
    return this.abortController.signal
  }

  abortRun(): void {
    if (this.abortController) {
      this.abortController.abort()
      this.abortController = null
    }
  }

  clearRun(): void {
    this.abortController = null
  }

  pushRewindPoint(point: Point): void {
    this.rewindPoints.push(point)
    if (this.rewindPoints.length > MAX_REWIND_POINTS) this.rewindPoints.shift()
  }

  popRewindPoint(): Point | undefined {
    return this.rewindPoints.pop()
  }
}
