/**
 * Conservative classifier for shell commands used to decide what a planning
 * agent may run without approval. Only clearly read-only inspection commands
 * are accepted; anything that could write, execute arbitrary code, or reach the
 * network is treated as mutating.
 */

const READ_ONLY_COMMANDS = new Set([
  'basename',
  'cat',
  'cd',
  'cmp',
  'comm',
  'cut',
  'date',
  'df',
  'diff',
  'dirname',
  'du',
  'echo',
  'false',
  'file',
  'find',
  'fold',
  'git',
  'grep',
  'head',
  'hostname',
  'id',
  'jq',
  'ls',
  'md5sum',
  'nl',
  'od',
  'pwd',
  'printf',
  'printenv',
  'readlink',
  'realpath',
  'rg',
  'sed',
  'sha1sum',
  'sha256sum',
  'sha512sum',
  'sort',
  'stat',
  'strings',
  'tail',
  'test',
  'tr',
  'tree',
  'true',
  'type',
  'uname',
  'uniq',
  'wc',
  'which',
  'whoami',
  '[',
])

const GIT_READ_ONLY_SUBCOMMANDS = new Set([
  'blame',
  'cat-file',
  'check-attr',
  'check-ignore',
  'cherry',
  'count-objects',
  'describe',
  'diff',
  'diff-files',
  'diff-index',
  'diff-tree',
  'for-each-ref',
  'grep',
  'log',
  'ls-files',
  'ls-tree',
  'merge-base',
  'name-rev',
  'rev-list',
  'rev-parse',
  'show',
  'show-ref',
  'shortlog',
  'status',
])

const GIT_BRANCH_VALUE_OPTIONS = new Set([
  '--contains',
  '--format',
  '--merged',
  '--no-merged',
  '--points-at',
  '--sort',
])

const GIT_TAG_VALUE_OPTIONS = new Set([
  '--contains',
  '--format',
  '--merged',
  '--no-merged',
  '--points-at',
  '--sort',
])

type ShellToken =
  | { type: 'word'; value: string }
  | { type: 'op'; value: string }

const CONTROL_OPS = new Set([';', '&&', '||', '|', '\n'])

function tokenizeShell(input: string): ShellToken[] | null {
  const tokens: ShellToken[] = []
  let current = ''
  let hasWord = false
  let quote: "'" | '"' | null = null

  const pushWord = () => {
    if (hasWord) {
      tokens.push({ type: 'word', value: current })
      current = ''
      hasWord = false
    }
  }

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!

    if (quote === "'") {
      if (ch === "'") quote = null
      else {
        current += ch
        hasWord = true
      }
      continue
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null
        continue
      }
      if (ch === '\\' && i + 1 < input.length) {
        current += input[i + 1]!
        hasWord = true
        i += 1
        continue
      }
      if (ch === '`' || (ch === '$' && input[i + 1] === '(')) return null
      current += ch
      hasWord = true
      continue
    }

    if (ch === "'" || ch === '"') {
      quote = ch
      hasWord = true
      continue
    }
    if (ch === '\\' && i + 1 < input.length) {
      current += input[i + 1]!
      hasWord = true
      i += 1
      continue
    }
    if (ch === '`' || (ch === '$' && input[i + 1] === '(')) return null
    if (ch === '<' && input[i + 1] === '(') return null
    if (ch === '>' && input[i + 1] === '(') return null

    if (ch === ' ' || ch === '\t' || ch === '\r') {
      pushWord()
      continue
    }
    if (ch === '\n') {
      pushWord()
      tokens.push({ type: 'op', value: '\n' })
      continue
    }
    if (ch === ';') {
      pushWord()
      tokens.push({ type: 'op', value: ';' })
      continue
    }
    if (ch === '|') {
      pushWord()
      if (input[i + 1] === '|') {
        tokens.push({ type: 'op', value: '||' })
        i += 1
      } else {
        tokens.push({ type: 'op', value: '|' })
      }
      continue
    }
    if (ch === '&') {
      pushWord()
      if (input[i + 1] === '&') {
        tokens.push({ type: 'op', value: '&&' })
        i += 1
      } else if (input[i + 1] === '>') {
        tokens.push({ type: 'op', value: '&>' })
        i += 1
      } else {
        // Background execution changes process state; treat as unsafe.
        return null
      }
      continue
    }
    if (ch === '>') {
      if (/^\d+$/.test(current)) {
        current = ''
        hasWord = false
      } else {
        pushWord()
      }
      let op = '>'
      if (input[i + 1] === '>') {
        op = '>>'
        i += 1
      }
      if (input[i + 1] === '&') {
        let target = '&'
        i += 1
        while (i + 1 < input.length && /\d/.test(input[i + 1]!)) {
          i += 1
          target += input[i]!
        }
        tokens.push({ type: 'op', value: `${op}${target}` })
      } else {
        tokens.push({ type: 'op', value: op })
      }
      continue
    }
    if (ch === '<') {
      if (/^\d+$/.test(current)) {
        current = ''
        hasWord = false
      } else {
        pushWord()
      }
      if (input[i + 1] === '<') {
        // Heredocs/herestrings are hard to validate statically.
        return null
      }
      tokens.push({ type: 'op', value: '<' })
      continue
    }

    current += ch
    hasWord = true
  }

  if (quote) return null
  pushWord()
  return tokens
}

function splitSegments(tokens: ShellToken[]): ShellToken[][] {
  const segments: ShellToken[][] = []
  let segment: ShellToken[] = []
  for (const token of tokens) {
    if (token.type === 'op' && CONTROL_OPS.has(token.value)) {
      if (segment.length > 0) segments.push(segment)
      segment = []
      continue
    }
    segment.push(token)
  }
  if (segment.length > 0) segments.push(segment)
  return segments
}

function isDevNull(target: string): boolean {
  return target === '/dev/null' || target === 'nul' || target === 'NUL'
}

function hasFlag(args: readonly string[], ...flags: string[]): boolean {
  return args.some((arg) => flags.includes(arg))
}

function isReadOnlyGit(args: readonly string[]): boolean {
  const [subcommand, ...rest] = args
  if (!subcommand) return false
  if (
    args.some(
      (arg) =>
        arg === '--output' ||
        arg.startsWith('--output=') ||
        arg === '--ext-diff' ||
        arg === '--open-files-in-pager' ||
        arg.startsWith('--open-files-in-pager='),
    )
  ) {
    return false
  }

  if (GIT_READ_ONLY_SUBCOMMANDS.has(subcommand)) return true

  if (subcommand === 'branch') {
    if (rest.length === 0) return true
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i]!
      if (GIT_BRANCH_VALUE_OPTIONS.has(arg)) {
        i += 1
        continue
      }
      if (arg.startsWith('-')) {
        if (/^-(d|D|m|M|c|C|f|u)/.test(arg)) return false
        if (
          arg === '--delete' ||
          arg === '--move' ||
          arg === '--copy' ||
          arg === '--edit-description' ||
          arg === '--set-upstream-to' ||
          arg === '--unset-upstream' ||
          arg === '--force' ||
          arg === '--create-reflog'
        ) {
          return false
        }
        continue
      }
      // Positional arguments create/rename a branch.
      return false
    }
    return true
  }

  if (subcommand === 'tag') {
    if (rest.length === 0) return true
    for (let i = 0; i < rest.length; i += 1) {
      const arg = rest[i]!
      if (GIT_TAG_VALUE_OPTIONS.has(arg)) {
        i += 1
        continue
      }
      if (arg === '-l' || arg === '--list') continue
      return false
    }
    return true
  }

  if (subcommand === 'remote') {
    const [action] = rest
    if (!action || action === '-v' || action === '--verbose' || action === 'show' || action === 'get-url') {
      return true
    }
    return false
  }

  if (subcommand === 'config') {
    return hasFlag(rest, '--get', '--get-all', '--get-regexp', '--list', '-l', '--get-urlmatch')
  }

  if (subcommand === 'stash') {
    const [action] = rest
    return action === undefined || action === 'list' || action === 'show'
  }

  if (subcommand === 'worktree') {
    const [action] = rest
    return action === undefined || action === 'list'
  }

  if (subcommand === 'submodule') {
    const [action] = rest
    return action === 'status' || action === 'summary'
  }

  if (subcommand === 'reflog') {
    const [action] = rest
    return action !== 'expire' && action !== 'delete'
  }

  return false
}

function isReadOnlyCommandSegment(segment: ShellToken[]): boolean {
  const words: string[] = []

  for (let i = 0; i < segment.length; i += 1) {
    const token = segment[i]!
    if (token.type === 'word') {
      words.push(token.value)
      continue
    }

    const op = token.value
    if (op === '<') {
      const target = segment[i + 1]
      if (!target || target.type !== 'word') return false
      i += 1
      continue
    }
    if (op.startsWith('>') || op.startsWith('&>')) {
      // File-descriptor duplication (e.g. 2>&1) does not write to disk.
      if (/^>>?&\d+$/.test(op) || /^&>&\d+$/.test(op)) continue
      const target = segment[i + 1]
      if (!target || target.type !== 'word') return false
      if (!isDevNull(target.value)) return false
      i += 1
      continue
    }
    return false
  }

  // Strip leading `VAR=value` environment assignments.
  let start = 0
  while (start < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[start]!)) {
    start += 1
  }
  const commandWords = words.slice(start)
  if (commandWords.length === 0) return false

  const [command, ...args] = commandWords
  const base = command!.split('/').pop() ?? command!
  if (!READ_ONLY_COMMANDS.has(base)) return false

  if (base === 'git') return isReadOnlyGit(args)

  if (base === 'sed') {
    return !args.some(
      (arg) => arg === '-i' || arg === '--in-place' || arg.startsWith('--in-place=') || /^-[a-zA-Z]*i/.test(arg),
    )
  }

  if (base === 'find') {
    return !args.some(
      (arg) =>
        arg === '-delete' ||
        arg === '-exec' ||
        arg === '-execdir' ||
        arg === '-ok' ||
        arg === '-okdir' ||
        arg === '-fls' ||
        arg === '-fprint' ||
        arg === '-fprint0' ||
        arg === '-fprintf',
    )
  }

  if (base === 'sort') {
    return !args.some((arg) => arg === '-o' || arg === '--output' || arg.startsWith('--output='))
  }

  if (base === 'tree') {
    return !args.some((arg) => arg === '-o')
  }

  if (base === 'uniq') {
    const positional = args.filter((arg) => !arg.startsWith('-'))
    return positional.length <= 1
  }

  if (base === 'date') {
    return !args.some((arg) => arg === '-s' || arg === '--set' || arg.startsWith('--set='))
  }

  if (base === 'rg') {
    return !args.some(
      (arg) => arg === '--pre' || arg.startsWith('--pre=') || arg === '--pre-glob',
    )
  }

  return true
}

export function isReadOnlyShellCommand(command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) return false

  const tokens = tokenizeShell(trimmed)
  if (!tokens) return false

  const segments = splitSegments(tokens)
  if (segments.length === 0) return false

  return segments.every(isReadOnlyCommandSegment)
}
