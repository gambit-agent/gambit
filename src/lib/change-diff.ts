function toPosix(value: string): string {
  return value.replace(/\\/g, '/')
}

function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines
}

type LineChange = ' ' | '-' | '+'
type DiffLine = readonly [LineChange, string]

/** Beyond this many changed lines, looking for the shortest diff takes too long to be worth it. */
const MAX_EDITS = 1_500
const CONTEXT_LINES = 3

/** The shortest way from one list to the other (Myers), or everything replaced when they have little in common. */
function diffChangedLines(before: readonly string[], after: readonly string[]): DiffLine[] {
  const replaced = (): DiffLine[] => [...before.map((line) => ['-', line] as const), ...after.map((line) => ['+', line] as const)]
  if (before.length === 0 || after.length === 0) return replaced()

  const limit = Math.min(before.length + after.length, MAX_EDITS)
  const reach = new Int32Array(2 * limit + 3)
  const origin = limit + 1
  const history: Int32Array[] = []
  for (let edits = 0; edits <= limit; edits += 1) {
    history.push(reach.slice(origin - edits - 1, origin + edits + 2))
    for (let diagonal = -edits; diagonal <= edits; diagonal += 2) {
      const goesDown = diagonal === -edits || (diagonal !== edits && reach[origin + diagonal - 1]! < reach[origin + diagonal + 1]!)
      let x = goesDown ? reach[origin + diagonal + 1]! : reach[origin + diagonal - 1]! + 1
      while (x < before.length && x - diagonal < after.length && before[x] === after[x - diagonal]) x += 1
      reach[origin + diagonal] = x
      if (x >= before.length && x - diagonal >= after.length) return traceBack(before, after, history)
    }
  }
  return replaced()
}

function traceBack(before: readonly string[], after: readonly string[], history: readonly Int32Array[]): DiffLine[] {
  const lines: DiffLine[] = []
  let x = before.length
  let y = after.length
  for (let edits = history.length - 1; edits >= 0; edits -= 1) {
    const reach = history[edits]!
    const at = (diagonal: number) => reach[diagonal + edits + 1]!
    const diagonal = x - y
    const goesDown = diagonal === -edits || (diagonal !== edits && at(diagonal - 1) < at(diagonal + 1))
    const previousX = edits === 0 ? 0 : goesDown ? at(diagonal + 1) : at(diagonal - 1)
    const previousY = edits === 0 ? 0 : previousX - (goesDown ? diagonal + 1 : diagonal - 1)
    while (x > previousX && y > previousY) {
      x -= 1
      y -= 1
      lines.push([' ', before[x]!])
    }
    if (edits === 0) break
    lines.push(goesDown ? ['+', after[previousY]!] : ['-', before[previousX]!])
    x = previousX
    y = previousY
  }
  return lines.reverse()
}

function diffLines(before: readonly string[], after: readonly string[]): DiffLine[] {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1
  let end = 0
  while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end += 1

  const same = (line: string): DiffLine => [' ', line]
  const changed = diffChangedLines(before.slice(start, before.length - end), after.slice(start, after.length - end))
  const lines = before.slice(0, start).map(same)
  // Within a change, what was removed comes first.
  let added: DiffLine[] = []
  for (const line of changed) {
    if (line[0] === '+') {
      added.push(line)
      continue
    }
    if (line[0] === ' ') {
      lines.push(...added)
      added = []
    }
    lines.push(line)
  }
  return [...lines, ...added, ...before.slice(before.length - end).map(same)]
}

/** The changed parts of a file, each with a few lines around it. */
function formatHunks(lines: readonly DiffLine[]): string[] {
  const output: string[] = []
  let oldLine = 1
  let newLine = 1
  let index = 0
  while (index < lines.length) {
    const change = lines.findIndex(([kind], position) => position >= index && kind !== ' ')
    if (change === -1) break
    const start = Math.max(index, change - CONTEXT_LINES)
    oldLine += start - index
    newLine += start - index
    let end = change
    // Changes with little between them share a hunk.
    for (let position = change; position < lines.length && position - end <= 2 * CONTEXT_LINES; position += 1) {
      if (lines[position]![0] !== ' ') end = position + 1
    }
    end = Math.min(lines.length, end + CONTEXT_LINES)
    const hunk = lines.slice(start, end)
    const oldCount = hunk.filter(([kind]) => kind !== '+').length
    const newCount = hunk.filter(([kind]) => kind !== '-').length
    output.push(`@@ -${oldCount === 0 ? oldLine - 1 : oldLine},${oldCount} +${newCount === 0 ? newLine - 1 : newLine},${newCount} @@`)
    for (const [kind, text] of hunk) output.push(`${kind}${text}`)
    oldLine += oldCount
    newLine += newCount
    index = end
  }
  return output
}

export function createUnifiedDiff(options: {
  oldPath: string | null
  newPath: string | null
  oldText: string
  newText: string
}): string {
  const hunks = formatHunks(diffLines(splitLines(options.oldText), splitLines(options.newText)))
  if (hunks.length === 0) return ''
  const headerName = toPosix(options.newPath ?? options.oldPath ?? 'file')
  return [
    `diff --git a/${headerName} b/${headerName}`,
    `--- ${options.oldPath ? `a/${toPosix(options.oldPath)}` : '/dev/null'}`,
    `+++ ${options.newPath ? `b/${toPosix(options.newPath)}` : '/dev/null'}`,
    ...hunks,
    '',
  ].join('\n')
}

export function inferFiletype(filePath: string | null | undefined): string | undefined {
  const extension = filePath?.split('.').pop()?.toLowerCase()
  switch (extension) {
    case 'ts':
    case 'mts':
    case 'cts':
      return 'typescript'
    case 'tsx':
      return 'typescriptreact'
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'javascript'
    case 'jsx':
      return 'javascriptreact'
    case 'json':
      return 'json'
    case 'md':
    case 'markdown':
      return 'markdown'
    case 'py':
      return 'python'
    case 'rs':
      return 'rust'
    case 'go':
      return 'go'
    case 'html':
      return 'html'
    case 'css':
      return 'css'
    case 'sh':
    case 'bash':
      return 'bash'
    case 'zig':
      return 'zig'
    case 'yaml':
    case 'yml':
      return 'yaml'
    case 'toml':
      return 'toml'
    case 'sql':
      return 'sql'
    case 'c':
    case 'h':
      return 'c'
    case 'cc':
    case 'cpp':
    case 'hpp':
      return 'cpp'
    case 'cs':
      return 'csharp'
    case 'java':
      return 'java'
    case 'kt':
      return 'kotlin'
    case 'swift':
      return 'swift'
    case 'php':
      return 'php'
    case 'rb':
      return 'ruby'
    case 'ps1':
      return 'powershell'
    case 'vue':
    case 'svelte':
    case 'xml':
      return 'html'
    case 'scss':
    case 'less':
      return 'css'
    case 'jsonc':
      return 'json'
    default:
      // Unknown extensions yield no highlighting: callers treat undefined as
      // "render as plain text" instead of receiving a bogus language string.
      return undefined
  }
}
