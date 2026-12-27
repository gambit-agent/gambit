import type { OutputStream } from './output'

export type ProgressStream = OutputStream & { isTTY?: boolean; columns?: number }

const REFRESH_MS = 100
const MAX_BAR_WIDTH = 30
/** The speed is that of the last seconds, so that it follows the connection. */
const SPEED_WINDOW_MS = 5_000

export function formatMegabytes(bytes: number): string {
  const megabytes = bytes / 1_000_000
  return megabytes >= 100 ? String(Math.round(megabytes)) : megabytes.toFixed(1)
}

function formatDuration(seconds: number): string {
  const rounded = Math.max(1, Math.ceil(seconds))
  return rounded < 60 ? `${rounded} s` : `${Math.floor(rounded / 60)} min ${rounded % 60} s`
}

/** A line with a bar, the size, the speed and the time left. Nothing when the output is not a terminal. */
export class ProgressBar {
  private readonly samples: Array<{ at: number; received: number }> = []
  private drawnAt = -Infinity

  constructor(
    private readonly total: number,
    private readonly stream: ProgressStream = process.stdout,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.update(0)
  }

  update(received: number): void {
    const at = this.now()
    this.samples.push({ at, received })
    while (this.samples.length > 2 && at - this.samples[0]!.at > SPEED_WINDOW_MS) this.samples.shift()
    if (at - this.drawnAt < REFRESH_MS && received < this.total) return
    this.drawnAt = at
    if (this.stream.isTTY) this.stream.write(`\r\x1b[K${this.format(received)}`)
  }

  /** Leave the line as it is, also when the download failed. */
  end(): void {
    if (this.stream.isTTY) this.stream.write('\n')
  }

  format(received: number): string {
    const share = this.total > 0 ? Math.min(1, received / this.total) : 1
    const first = this.samples[0]!
    const last = this.samples.at(-1)!
    const speed = last.at > first.at ? (last.received - first.received) / (last.at - first.at) * 1_000 : 0
    const parts = [
      `${String(Math.floor(share * 100)).padStart(3)}%`,
      `${formatMegabytes(received)} of ${formatMegabytes(this.total)} MB`,
      ...(speed > 0 ? [`${formatMegabytes(speed)} MB/s`] : []),
      ...(speed > 0 && share < 1 ? [`${formatDuration((this.total - received) / speed)} left`] : []),
    ]
    const width = Math.min(MAX_BAR_WIDTH, (this.stream.columns ?? 80) - parts.join('  ').length - 3)
    if (width < 5) return parts.slice(0, 2).join('  ')
    const filled = Math.round(share * width)
    return `${'█'.repeat(filled)}${'░'.repeat(width - filled)} ${parts.join('  ')}`
  }
}
