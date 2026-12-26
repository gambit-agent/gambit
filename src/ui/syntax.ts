import type { Theme } from './theme'

/**
 * Light syntax colouring for code blocks and diffs. It works on any part of a
 * file and at once, also while an answer is still coming in, which a parser
 * that needs a grammar per language and a worker does not.
 */

export type SyntaxKind = 'plain' | 'keyword' | 'constant' | 'string' | 'number' | 'comment' | 'function' | 'type' | 'property'

export interface SyntaxToken {
  text: string
  kind: SyntaxKind
}

const words = (list: string) => new Set(list.split(' '))

const SCRIPT_KEYWORDS = words('abstract as async await break case catch class const continue debugger declare default delete do else enum export extends finally for from function get if implements import in infer instanceof interface is keyof let module namespace new of override private protected public readonly return satisfies set static super switch this throw try type typeof using var void while with yield')
const C_KEYWORDS = words('abstract alignas alignof as async atomic await base bool break byte case catch chan char checked class const constexpr continue crate data decimal default defer delegate delete do double dyn else enum event explicit extern final finally fixed float fn for foreach friend func fun go goto guard if impl implements import in inline instanceof int interface internal is join lateinit let lock long loop macro_rules map match mod module move mut namespace native new object open operator out override package params private protected protocol pub public range readonly ref register return sealed select self short signed sizeof static strictfp string struct suspend super switch synchronized template this throw throws trait transient try type typealias typedef typename union unsafe unsigned use using val var virtual void volatile when where while yield')
const PYTHON_KEYWORDS = words('and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return try while with yield self')
const RUBY_KEYWORDS = words('alias and begin break case class def defined do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield require attr_reader attr_accessor')
const SHELL_KEYWORDS = words('if then else elif fi for while until do done case esac in function select time return exit export local readonly declare unset set shift source alias cd echo sudo eval exec trap param process begin foreach')
const SQL_KEYWORDS = words('add all alter and any as asc begin between by cascade case check column commit constraint create cross database default delete desc distinct drop else end exists explain foreign from full function group having if in index inner insert into is join key left like limit not on or order outer primary references returning right rollback select set table then transaction trigger union unique update using values view when where with')
const CONSTANTS = words('true false null undefined nil None True False NaN Infinity NULL TRUE FALSE nullptr')

const QUOTED = String.raw`"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?`
const TEMPLATE = String.raw`${'`'}(?:[^${'`'}\\]|\\[\s\S])*${'`'}?`
const NUMBER = String.raw`(?<![\w$])(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)[a-zA-Z%]*`
const WORD = String.raw`[@$]?[\p{L}_][\p{L}\p{N}_$]*[!?]?`
const SLASH_COMMENT = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`
const HASH_COMMENT = String.raw`(?<![^\s;(])#[^\n]*`

interface Language {
  pattern: RegExp
  keywords: ReadonlySet<string>
  ignoreCase?: boolean
  /** Words before a colon name something. */
  hasProperties?: boolean
  /** Neither calls nor types. */
  isData?: boolean
}

function define(comment: string, string: string, keywords: ReadonlySet<string>, options: Partial<Language> = {}): Language {
  return {
    pattern: new RegExp(`(?<comment>${comment})|(?<string>${string})|(?<number>${NUMBER})|(?<word>${WORD})`, 'gu'),
    keywords,
    ...options,
  }
}

const NONE = words('')
const SCRIPT = define(SLASH_COMMENT, `${QUOTED}|${TEMPLATE}`, SCRIPT_KEYWORDS)
const C_LIKE = define(SLASH_COMMENT, `${QUOTED}|${TEMPLATE}`, C_KEYWORDS)
const PYTHON = define(HASH_COMMENT, String.raw`[rbfu]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$))|${QUOTED}`, PYTHON_KEYWORDS)
const RUBY = define(HASH_COMMENT, QUOTED, RUBY_KEYWORDS)
const SHELL = define(HASH_COMMENT, QUOTED, SHELL_KEYWORDS, { isData: true })
const SQL = define(String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, QUOTED, SQL_KEYWORDS, { ignoreCase: true })
const JSON_DATA = define(SLASH_COMMENT, QUOTED, NONE, { isData: true, hasProperties: true })
const CONFIG = define(HASH_COMMENT, QUOTED, NONE, { isData: true, hasProperties: true })
const CSS = define(String.raw`\/\*[\s\S]*?(?:\*\/|$)`, QUOTED, NONE, { isData: true, hasProperties: true })
const MARKUP: Language = {
  pattern: /(?<comment><!--[\s\S]*?(?:-->|$))|(?<keyword>(?<=<\/?)[A-Za-z][\w:.-]*)|(?<string>(?<==)(?:"[^"]*"?|'[^']*'?))|(?<property>[\w:@.-]+(?==["'{]))/gu,
  keywords: NONE,
}

const LANGUAGES: Readonly<Record<string, Language>> = {
  typescript: SCRIPT, ts: SCRIPT, tsx: SCRIPT, mts: SCRIPT, cts: SCRIPT, typescriptreact: SCRIPT,
  javascript: SCRIPT, js: SCRIPT, jsx: SCRIPT, mjs: SCRIPT, cjs: SCRIPT, javascriptreact: SCRIPT,
  rust: C_LIKE, rs: C_LIKE, go: C_LIKE, golang: C_LIKE, zig: C_LIKE, c: C_LIKE, h: C_LIKE, cpp: C_LIKE, 'c++': C_LIKE, csharp: C_LIKE, cs: C_LIKE, 'c#': C_LIKE,
  java: C_LIKE, kotlin: C_LIKE, kt: C_LIKE, swift: C_LIKE, php: C_LIKE, scala: C_LIKE, dart: C_LIKE,
  python: PYTHON, py: PYTHON, ruby: RUBY, rb: RUBY,
  bash: SHELL, sh: SHELL, shell: SHELL, zsh: SHELL, console: SHELL, powershell: SHELL, ps1: SHELL, dockerfile: SHELL, makefile: SHELL,
  sql: SQL, json: JSON_DATA, jsonc: JSON_DATA, json5: JSON_DATA, yaml: CONFIG, yml: CONFIG, toml: CONFIG, ini: CONFIG, env: CONFIG,
  css: CSS, scss: CSS, less: CSS, html: MARKUP, xml: MARKUP, vue: MARKUP, svelte: MARKUP, svg: MARKUP,
}

/** Longer code is shown without colours, to keep typing and scrolling smooth. */
const MAX_COLOURED_CHARS = 60_000

function classifyWord(word: string, code: string, end: number, { keywords, ignoreCase, hasProperties, isData }: Language): SyntaxKind {
  if (hasProperties && /^[\w-]*\s*[:=]/.test(code.slice(end, end + 40))) return 'property'
  if (CONSTANTS.has(word)) return 'constant'
  if (keywords.has(ignoreCase ? word.toLowerCase() : word)) return 'keyword'
  if (isData) return 'plain'
  if (code[end] === '(') return 'function'
  return /^\p{Lu}[\p{L}\p{N}]*\p{Ll}/u.test(word) ? 'type' : 'plain'
}

export function tokenizeCode(code: string, filetype: string | undefined): SyntaxToken[] {
  const name = filetype?.toLowerCase() ?? ''
  const language = Object.hasOwn(LANGUAGES, name) ? LANGUAGES[name] : undefined
  if (!language || code.length > MAX_COLOURED_CHARS) return code ? [{ text: code, kind: 'plain' }] : []

  const tokens: SyntaxToken[] = []
  const push = (text: string, kind: SyntaxKind) => {
    const last = tokens.at(-1)
    if (!text) return
    if (last?.kind === kind) last.text += text
    else tokens.push({ text, kind })
  }
  let cursor = 0
  for (const match of code.matchAll(language.pattern)) {
    const [text] = match
    const end = match.index + text.length
    const group = Object.entries(match.groups ?? {}).find(([, value]) => value !== undefined)?.[0]
    push(code.slice(cursor, match.index), 'plain')
    let kind = (group === 'word' ? classifyWord(text, code, end, language) : group) as SyntaxKind
    if (kind === 'string' && language.hasProperties && /^\s*:/.test(code.slice(end, end + 20))) kind = 'property'
    push(text, kind)
    cursor = end
  }
  push(code.slice(cursor), 'plain')
  return tokens
}

/** The same tokens, line by line. */
export function splitTokenLines(tokens: readonly SyntaxToken[]): SyntaxToken[][] {
  const lines: SyntaxToken[][] = [[]]
  for (const { text, kind } of tokens) {
    text.split('\n').forEach((part, index) => {
      if (index > 0) lines.push([])
      if (part) lines.at(-1)!.push({ text: part, kind })
    })
  }
  return lines
}

export function getSyntaxColor(kind: SyntaxKind, theme: Theme): string | undefined {
  switch (kind) {
    case 'keyword': return theme.toolFg
    case 'constant':
    case 'number': return theme.warningFg
    case 'string': return theme.successFg
    case 'comment': return theme.mutedFg
    case 'function':
    case 'property': return theme.codeBlockAccent
    case 'type': return theme.infoFg
    default: return undefined
  }
}
