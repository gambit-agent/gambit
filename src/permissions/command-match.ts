/**
 * Two ways to compare a shell command with a rule. Letting something run needs
 * certainty, so `isCommandCovered` accepts one simple command only. Stopping
 * something must not be easy to miss, so `mayRunCommand` looks through command
 * chains, wrappers and nested shells.
 *
 * Neither is a sandbox: a script can still do what a rule forbids typing.
 */

/** True for a single simple command: no chaining, pipes, redirects or substitution. */
export function isSingleCommand(command: string): boolean {
  // Escaped quotes would throw off the quote stripping below.
  if (/\\['"]/.test(command)) return false
  const withoutLiterals = command.replace(/'[^']*'/g, '')
  if (/`|\$\(/.test(withoutLiterals)) return false
  return !/[;&|<>\n'"]/.test(withoutLiterals.replace(/"[^"]*"/g, ''))
}

/** `git add:*` and `git add *` mean the command with or without more arguments. */
function parsePattern(pattern: string): { text: string; open: boolean } {
  const prefix = /^(.*?)(?::\*|\s\*)$/.exec(pattern.trim())?.[1]
  return { text: (prefix ?? pattern).trim().replace(/\s+/g, ' '), open: prefix !== undefined }
}

function toRegExp(text: string, end: string): RegExp {
  const escaped = text.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${escaped}${end}`)
}

export function isCommandCovered(pattern: string, command: string): boolean {
  if (!isSingleCommand(command)) return false
  const { text, open } = parsePattern(pattern)
  return toRegExp(text, open ? '(?: .*)?$' : '$').test(command.trim().replace(/\s+/g, ' '))
}

/** Words of each simple command, without quotes. Substitutions and groups count as commands. */
function splitCommands(source: string): string[][] {
  const commands: string[][] = [[]]
  let word = ''
  let inWord = false
  let quote: string | null = null
  const endWord = () => {
    if (inWord) commands.at(-1)!.push(word)
    word = ''
    inWord = false
  }
  const endCommand = () => {
    endWord()
    if (commands.at(-1)!.length > 0) commands.push([])
  }
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!
    if (quote !== "'" && (char === '`' || (char === '$' && source[index + 1] === '('))) {
      // What runs inside a substitution runs, wherever it stands.
      endCommand()
      quote = null
    } else if (quote) {
      if (char === quote) quote = null
      else if (char === '\\' && quote === '"' && /["\\$`]/.test(source[index + 1] ?? '')) word += source[index += 1]
      else word += char
    } else if (char === "'" || char === '"') {
      quote = char
      inWord = true
    } else if (char === '\\') {
      index += 1
      // A backslash at the end of a line continues it.
      if (source[index] !== '\n' && index < source.length) {
        word += source[index]
        inWord = true
      }
    } else if (/[;&|\n(){}]/.test(char)) endCommand()
    else if (/[\s<>]/.test(char)) endWord()
    else {
      word += char
      inWord = true
    }
  }
  endWord()
  return commands.filter((words) => words.length > 0)
}

/** Run what follows them, after options and settings of their own. */
const WRAPPERS = new Set([
  'sudo', 'doas', 'command', 'builtin', 'exec', 'env', 'nohup', 'time', 'timeout', 'nice', 'xargs', 'watch', 'stdbuf', 'setsid',
  'if', 'then', 'elif', 'else', 'while', 'until', 'do', '!',
])
/** Run text given to them as an argument. */
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'fish', 'eval', 'ssh', 'cmd', 'powershell', 'pwsh', 'wsl', 'su'])

function commandName(word: string): string {
  return word.split(/[\\/]/).at(-1)!.replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase()
}

/** Stops the search in commands built to be endless. Giving up counts as a match. */
class Budget {
  constructor(private left: number) {}

  spend(): boolean {
    this.left -= 1
    return this.left >= 0
  }
}

/** Compare words, skipping options the rule does not mention: `git -C dir push`. */
function matchesWords(pattern: readonly RegExp[], words: readonly string[]): boolean {
  // Positions in `words` where the next word of the pattern may stand.
  let starts = new Set([0])
  for (const word of pattern) {
    const next = new Set<number>()
    const open = [...starts]
    const seen = new Set(open)
    for (let start = open.pop(); start !== undefined; start = open.pop()) {
      const candidate = words[start]
      if (candidate === undefined) continue
      if (word.test(candidate)) next.add(start + 1)
      if (!candidate.startsWith('-')) continue
      // The option may have a value of its own.
      for (const after of [start + 1, start + 2]) {
        if (!seen.has(after)) {
          seen.add(after)
          open.push(after)
        }
      }
    }
    if (next.size === 0) return false
    starts = next
  }
  return true
}

export function mayRunCommand(pattern: string, command: string): boolean {
  const [name = '', ...rest] = parsePattern(pattern).text.split(' ')
  if (!name || name === '*') return true
  const program = toRegExp(name.toLowerCase(), '$')
  const words = rest.map((word) => toRegExp(word, '$'))
  const budget = new Budget(2_000)
  const search = (source: string): boolean => {
    if (!budget.spend()) return true
    return splitCommands(source).some((command) => searchWords(command))
  }
  const searchWords = (command: readonly string[]): boolean => {
    if (!budget.spend()) return true
    let start = 0
    while (/^\w+=/.test(command[start] ?? '')) start += 1
    const current = commandName(command[start] ?? '')
    const args = command.slice(start + 1)
    if (program.test(current) && matchesWords(words, args)) return true
    if (SHELLS.has(current)) return args.some(search) || search(args.join(' '))
    // Which words belong to the wrapper is its own business, so try from each.
    return WRAPPERS.has(current) && args.some((_, index) => searchWords(args.slice(index)))
  }
  return search(command)
}

/** Commands whose second word says what they do. */
const SUBCOMMAND_TOOLS = new Set(['git', 'npm', 'pnpm', 'yarn', 'bun', 'deno', 'cargo', 'go', 'dotnet', 'docker', 'kubectl', 'gh', 'uv', 'pip', 'poetry', 'make'])
/** Second words after which the third says what runs. */
const RUNNERS = new Set(['run', 'exec', 'x', 'compose'])
/** Hard to take back, so only the exact command is ever remembered. */
const CAREFUL = /^(?:git (?:push|reset|clean|checkout|restore|rebase|branch|stash)|npm publish|docker (?:rm|rmi|system|volume)|kubectl (?:delete|apply)|gh )/

/** The rule "always allow" would save for a command, or null when none is safe to offer. */
export function suggestCommandRule(command: string): string | null {
  const text = command.trim().replace(/\s+/g, ' ')
  // The pattern syntax could not tell these apart from a rule's own characters.
  if (!text || !isSingleCommand(command) || /[*()]|:$/.test(text)) return null
  const [program = '', action = '', target = ''] = text.split(' ')
  if (!SUBCOMMAND_TOOLS.has(program) || !/^[a-z][\w-]*$/i.test(action) || CAREFUL.test(text)) return text
  if (!RUNNERS.has(action)) return `${program} ${action}:*`
  return /^[\w][\w:.-]*$/.test(target) ? `${program} ${action} ${target}:*` : text
}
