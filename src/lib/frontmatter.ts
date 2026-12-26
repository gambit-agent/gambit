export interface ParsedFrontmatter {
  values: Record<string, string>
  body: string
  hasFrontmatter: boolean
}

export function parseFrontmatter(
  content: string,
  options: { trimBodyStart?: boolean } = {},
): ParsedFrontmatter {
  if (!content.startsWith('---')) {
    return {
      values: {},
      body: options.trimBodyStart ? content.trimStart() : content,
      hasFrontmatter: false,
    }
  }

  const lines = content.split(/\r?\n/)
  const closingIndex = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
  if (closingIndex === -1) {
    return { values: {}, body: content, hasFrontmatter: false }
  }

  const values: Record<string, string> = {}
  let listKey: string | null = null
  for (const rawLine of lines.slice(1, closingIndex)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) {
      continue
    }
    // A block list under a key is kept as one comma-separated value.
    if (listKey && line.startsWith('- ')) {
      values[listKey] = [values[listKey], stripFrontmatterQuotes(line.slice(2).trim())].filter(Boolean).join(', ')
      continue
    }
    const colonIndex = line.indexOf(':')
    if (colonIndex === -1) {
      continue
    }
    const key = line.slice(0, colonIndex).trim()
    if (!key) {
      continue
    }
    values[key] = stripFrontmatterQuotes(line.slice(colonIndex + 1).trim())
    listKey = values[key] ? null : key
  }

  const body = lines.slice(closingIndex + 1).join('\n')
  return {
    values,
    body: options.trimBodyStart ? body.trimStart() : body,
    hasFrontmatter: true,
  }
}

/** Split an `allowed-tools` value on commas and spaces, keeping `Bash(git add:*)` whole. */
export function parseAllowedTools(value: string): string[] {
  const list = value.trim().replace(/^\[([\s\S]*)\]$/, '$1')
  return (list.match(/[^\s,(]+(?:\([^)]*\))?["']?/g) ?? [])
    .map((entry) => entry.replace(/^["']|["']$/g, ''))
    .filter(Boolean)
}

function stripFrontmatterQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1)
  }
  return value
}
