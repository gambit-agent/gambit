import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Long pastes are text, whatever they start with. */
const MAX_CHARS = 8_000

/** Split what a terminal inserts when files are dropped on it: quoted, with escaped spaces, or as file:// addresses. */
function splitPaths(text: string): string[] {
  const isWindows = process.platform === 'win32'
  return text.split('\n').flatMap((line) => {
    const trimmed = line.trim()
    if (!trimmed) return []
    // A path with spaces, dropped on its own by terminals that do not quote.
    if (isAbsolutePath(trimmed) && existsSync(trimmed)) return [trimmed]
    const parts = trimmed.match(isWindows ? /"[^"]*"|'[^']*'|\S+/g : /"[^"]*"|'[^']*'|(?:\\.|[^\s\\])+/g) ?? []
    return parts.map((part) => {
      if (/^(["']).*\1$/.test(part)) return part.slice(1, -1)
      return isWindows ? part : part.replace(/\\(.)/g, '$1')
    })
  })
}

function isAbsolutePath(value: string): boolean {
  // `/help` is a command, not a file at the root of the disk.
  return path.isAbsolute(value) && /[\\/].*[\\/.]/.test(value)
}

function toPath(value: string): string | null {
  if (!/^file:\/\//i.test(value)) return isAbsolutePath(value) ? value : null
  try {
    return fileURLToPath(value)
  } catch {
    return null
  }
}

/** The files a paste stands for, or null when it is anything else. */
export function readPastedPaths(text: string, exists: (filePath: string) => boolean = existsSync): string[] | null {
  if (text.length > MAX_CHARS) return null
  const paths = splitPaths(text).map(toPath)
  return paths.length > 0 && paths.every((entry): entry is string => entry !== null && exists(entry)) ? paths : null
}

/** How a dropped file is written in a message: as a mention when Gambit can attach it by name. */
export function formatPastedPath(filePath: string, workspaceRoot: string): string {
  const relative = path.relative(workspaceRoot, filePath).replaceAll('\\', '/')
  const isInside = relative !== '' && !relative.startsWith('../') && !path.isAbsolute(relative)
  if (isInside && /^[A-Za-z0-9._/-]+$/.test(relative)) return `@${relative}`
  return /\s/.test(filePath) ? `"${filePath}"` : filePath
}
