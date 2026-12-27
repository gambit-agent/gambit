/** Times and intervals of loops, as people write them. */

const UNIT_MS: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }
const UNIT = String.raw`(?:days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)`
const AMOUNT = String.raw`\d+(?:\.\d+)?`
const DURATION = new RegExp(String.raw`^(?:${AMOUNT}\s*${UNIT}\s*)+$`, 'i')
const COMPACT = String.raw`(?:${AMOUNT}(?:d|h|m|s))+`
const SPELLED = String.raw`(?:${AMOUNT}\s*${UNIT}(?:\s+${AMOUNT}\s*${UNIT})*|minute|hour|day)`

export const MIN_INTERVAL_MS = 60_000

/** `5m`, `1h30m`, `2 hours`, `day`. Null when it is something else. */
export function parseDuration(text: string): number | null {
  const value = text.trim().toLowerCase()
  if (/^(?:minute|hour|day)$/.test(value)) return UNIT_MS[value[0]!]!
  if (!DURATION.test(value)) return null
  let total = 0
  for (const [, amount, unit] of value.matchAll(new RegExp(String.raw`(${AMOUNT})\s*(${UNIT})`, 'gi'))) {
    total += Number(amount) * UNIT_MS[unit![0]!]!
  }
  return total > 0 ? Math.round(total) : null
}

/** `09:30` is the next time the clock shows that; anything else has to be a date with a time. */
export function parseTime(text: string, now: Date): Date | null {
  const clock = text.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (clock) {
    const [hours, minutes] = [Number(clock[1]), Number(clock[2])]
    if (hours > 23 || minutes > 59) return null
    const time = new Date(now)
    time.setHours(hours, minutes, 0, 0)
    if (time <= now) time.setDate(time.getDate() + 1)
    return time
  }
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(text.trim())) return null
  const time = new Date(text.trim().replace(' ', 'T'))
  return Number.isNaN(time.getTime()) ? null : time
}

/** An interval of nothing, such as `0m`, is 0. Splits `5m look at the build` and `look at the build every 5 minutes`. */
export function splitInterval(text: string): { everyMs?: number; rest: string } {
  const value = text.trim()
  const leading = value.match(new RegExp(String.raw`^(?:(${COMPACT})|every\s+(${COMPACT}|${SPELLED}))(?=\s|$)\s*([\s\S]*)$`, 'i'))
  if (leading) return { everyMs: parseDuration(leading[1] ?? leading[2]!) ?? 0, rest: leading[3]! }
  const trailing = value.match(new RegExp(String.raw`^([\s\S]*\S)\s+every\s+(${COMPACT}|${SPELLED})$`, 'i'))
  if (trailing) return { everyMs: parseDuration(trailing[2]!) ?? 0, rest: trailing[1]! }
  return { rest: value }
}

/** The next time after `now` on the grid `last`, `last + every`, … What was missed is not made up for. */
export function getNextTime(last: number, everyMs: number, now: number): number {
  return last + Math.max(1, Math.floor((now - last) / everyMs) + 1) * everyMs
}

/** `5m`, `1h30m`, `2d`. */
export function formatInterval(milliseconds: number): string {
  let seconds = Math.round(milliseconds / 1000)
  const parts: string[] = []
  for (const [unit, size] of [['d', 86_400], ['h', 3_600], ['m', 60], ['s', 1]] as const) {
    const count = Math.floor(seconds / size)
    if (count > 0) parts.push(`${count}${unit}`)
    seconds -= count * size
  }
  return parts.join('') || '0s'
}

/** `18:05`, and with the day when it is not today. */
export function formatWhen(time: Date, now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const clock = `${pad(time.getHours())}:${pad(time.getMinutes())}`
  if (time.toDateString() === now.toDateString()) return clock
  return `${time.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${clock}`
}
