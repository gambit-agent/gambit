import type { ConversationMessage } from '../../conversation/conversation-types'
import { extractReadContent, extractTextOutput, parseShellOutput, summarizeToolEvent } from '../../lib/toolSummaries'
import { isRecord } from '../../session/jsonl'
import { parseEmbeddedDiff } from './tool-message-line'

const maxPreviewLines = 8
const maxPreviewChars = 1200

function outputTail(output: string): string {
  const lines = output.trimEnd().split(/\r?\n/)
  const skipped = Math.max(0, lines.length - maxPreviewLines)
  const tail = lines.slice(skipped).join('\n')
  const preview = tail.length > maxPreviewChars ? `…${tail.slice(-maxPreviewChars)}` : tail
  return skipped ? `(${skipped} earlier line${skipped === 1 ? '' : 's'})\n${preview}` : preview
}

function isShell(toolName?: string): boolean {
  return toolName === 'bash' || toolName === 'executeShell'
}

// A successful tool invocation can still represent an unsuccessful shell command.
const shellOutputs = new WeakMap<ConversationMessage, ReturnType<typeof parseShellOutput>>()

function shellOutput(message: ConversationMessage) {
  let output = shellOutputs.get(message)
  if (!output) {
    output = parseShellOutput(message.metadata?.toolResult)
    shellOutputs.set(message, output)
  }
  return output
}

export function shellExitCode(message: ConversationMessage): number | undefined {
  return isShell(message.metadata?.toolName) ? shellOutput(message).exitCode : undefined
}

export function formatToolTranscript(message: ConversationMessage): { heading: string; output: string } {
  const { toolName, toolArgs, toolResult, toolStatus } = message.metadata ?? {}
  const args = isRecord(toolArgs) ? toolArgs : {}
  if (isShell(toolName) && typeof args.command === 'string') {
    const { exitCode, stdout, stderr } = shellOutput(message)
    const text = [stdout, stderr].filter(Boolean).join('\n')
    const fallback = exitCode === undefined ? extractTextOutput(toolResult) : `Exit ${exitCode}`
    return {
      heading: `$ ${args.command}`,
      output: outputTail(text || fallback || ''),
    }
  }

  const embeddedDiff = parseEmbeddedDiff(toolResult)
  const result = embeddedDiff?.message ?? toolResult
  const summary = summarizeToolEvent({ toolName, args, result, status: toolStatus })
  const heading = [summary.headline, summary.detail].filter(Boolean).join(' · ')
  const text = toolName === 'read' || toolName === 'readFile'
    ? extractReadContent(result)
    : extractTextOutput(result)
  // Generic tools sometimes use their first output line as the summary.
  const output = text && (text === summary.detail || text === summary.headline) ? '' : text
  return { heading, output: outputTail(output ?? '') }
}

function activityName(toolName?: string): string {
  switch (toolName) {
    case 'bash':
    case 'executeShell':
    case 'slashCommand':
      return 'command'
    case 'read':
    case 'readFile':
    case 'readTaskOutput':
    case 'read-mcp-resource':
    case 'get-mcp-prompt':
      return 'read'
    case 'glob':
    case 'globFiles':
    case 'grep':
    case 'grepFiles':
    case 'searchFiles':
      return 'search'
    case 'write':
    case 'writeFile':
    case 'edit':
    case 'editFile':
    case 'patchFile':
      return 'edit'
    default:
      return 'tool call'
  }
}

export function formatActivitySummary(messages: readonly ConversationMessage[], thoughts: number): string {
  const counts = new Map<string, number>()
  for (const message of messages) {
    const name = activityName(message.metadata?.toolName)
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  if (thoughts) counts.set('thought', thoughts)
  return ['command', 'thought', 'read', 'search', 'edit', 'tool call']
    .filter((name) => counts.has(name))
    .map((name) => {
      const count = counts.get(name)
      const plural = name === 'search' ? 'searches' : `${name}s`
      return `${count} ${count === 1 ? name : plural}`
    })
    .join(', ')
}
