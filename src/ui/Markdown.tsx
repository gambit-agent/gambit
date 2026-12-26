import { createContext, useContext, useMemo, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { TextAttributes, type CliRenderer } from '@opentui/core'
import { useRenderer } from '@opentui/react'
import { marked, type Token, type Tokens } from 'marked'

import { copyTextWithRendererClipboard } from '../lib/clipboard'
import {
  buildBorderLine,
  buildRowLines,
  type CellLine,
  type CellRun,
  type ColumnAlign,
  layoutMarkdownTable,
  type RunStyle,
} from './markdown-table'
import { isMermaidLanguage, renderMermaid } from './mermaid'
import { getSyntaxColor, splitTokenLines, type SyntaxToken, tokenizeCode } from './syntax'
import { layout, theme } from './theme'

marked.use({
  gfm: true,
  breaks: true,
})

interface MarkdownProps {
  content: string
  textColor?: string
  strongColor?: string
  /**
   * Columns available to block content. Defaults to the width of the
   * conversation less its padding; diagrams and tables need it to decide
   * whether they fit.
   */
  availableWidth?: number
}

interface RenderOptions {
  textColor: string
  strongColor: string
  availableWidth: number
}

const HORIZONTAL_RULE = '─'.repeat(40)
/** Screen padding plus message padding on both sides of a rendered block. */
const CONVERSATION_CHROME_WIDTH = (layout.screenPadding + layout.messagePaddingX) * 2

/** Width of the conversation when something is shown next to it. */
export const ConversationWidthContext = createContext<number | null>(null)

// A transcript can mount hundreds of Markdown blocks. Share the renderer
// listener, and only invalidate their layouts when the width changes.
function createWidthSource(renderer: CliRenderer) {
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  return {
    getSnapshot: () => renderer.width,
    subscribe(listener: () => void) {
      if (!listeners.size) renderer.on('resize', notify)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (!listeners.size) renderer.off('resize', notify)
      }
    },
  }
}

const widthSources = new WeakMap<CliRenderer, ReturnType<typeof createWidthSource>>()
const skipSubscription = () => () => {}

function useMarkdownWidth(availableWidth?: number): number {
  const renderer = useRenderer()
  let source = widthSources.get(renderer)
  if (!source) {
    source = createWidthSource(renderer)
    widthSources.set(renderer, source)
  }
  const conversationWidth = useContext(ConversationWidthContext)
  const isGiven = availableWidth !== undefined || conversationWidth !== null
  const terminalWidth = useSyncExternalStore(isGiven ? skipSubscription : source.subscribe, source.getSnapshot)
  return Math.max(0, availableWidth ?? (conversationWidth ?? terminalWidth) - CONVERSATION_CHROME_WIDTH)
}

type InlineNode = ReactNode

function renderPlainText(text: string): InlineNode[] {
  if (!text.includes('\n')) {
    return [text]
  }

  const nodes: InlineNode[] = []
  const parts = text.split(/\n/g)
  parts.forEach((part, index) => {
    if (index > 0) {
      nodes.push('\n')
    }
    if (part.length > 0) {
      nodes.push(part)
    }
  })
  return nodes
}

function renderInline(tokens: Token[] | undefined, keyPrefix: string, options: RenderOptions): InlineNode[] {
  if (!tokens?.length) {
    return []
  }

  const nodes: InlineNode[] = []

  tokens.forEach((token, index) => {
    const key = `${keyPrefix}-inline-${index}`

    switch (token.type) {
      case 'text':
      case 'escape': {
        nodes.push(...renderPlainText(token.text))
        break
      }
      case 'strong': {
        nodes.push(
          <span key={key} fg={options.strongColor}>
            <b>{renderInline(token.tokens, key, options)}</b>
          </span>,
        )
        break
      }
      case 'em': {
        nodes.push(<i key={key}>{renderInline(token.tokens, key, options)}</i>)
        break
      }
      case 'del': {
        nodes.push(
          <span key={key} attributes={TextAttributes.STRIKETHROUGH}>
            {renderInline(token.tokens, key, options)}
          </span>,
        )
        break
      }
      case 'codespan': {
        nodes.push(
          <span
            key={key}
            bg={theme.codeInlineBg}
            fg={theme.codeInlineFg}
          >
            {token.text}
          </span>,
        )
        break
      }
      case 'br': {
        nodes.push('\n')
        break
      }
      case 'link': {
        const children = token.tokens?.length ? renderInline(token.tokens, key, options) : renderPlainText(token.text)
        nodes.push(
          <a key={key} href={token.href}>
            <span fg={theme.linkFg} attributes={TextAttributes.UNDERLINE}>{children}</span>
          </a>,
        )
        // Not every terminal can open a link, so the address stays readable.
        if (token.href && !isSameAddress(token.text, token.href)) {
          nodes.push(
            <span key={`${key}-href`} fg={theme.linkSecondaryFg}>{` <${token.href}>`}</span>,
          )
        }
        break
      }
      case 'image': {
        const alt = token.text || 'image'
        nodes.push(
          <span key={key} attributes={TextAttributes.DIM}>
            {`[${alt}]`}
          </span>,
        )
        break
      }
      default:
        if ('tokens' in token && token.tokens) {
          nodes.push(...renderInline(token.tokens, key, options))
        } else if (token.raw) {
          nodes.push(token.raw)
        }
    }
  })

  return nodes
}

function isSameAddress(label: string, href: string): boolean {
  const normalize = (value: string) => value.replace(/^(?:https?:\/\/|mailto:)/, '').replace(/\/$/, '')
  return normalize(label) === normalize(href)
}

function toColumnAlign(value: string | null | undefined): ColumnAlign {
  return value === 'center' || value === 'right' ? value : 'left'
}

const RUN_STYLES: Readonly<Record<string, RunStyle>> = { strong: 'strong', em: 'em', codespan: 'code', link: 'link', del: 'del' }

/** A cell's text in pieces of one style each. A style within another one replaces it. */
function toCellRuns(tokens: readonly Token[] | undefined, inherited: Omit<CellRun, 'text'> = {}): CellRun[] {
  return (tokens ?? []).flatMap((token): CellRun[] => {
    if (token.type === 'br') return [{ text: ' ' }]
    const style = RUN_STYLES[token.type]
    const run = style ? { style, href: token.type === 'link' ? (token as Tokens.Link).href : inherited.href } : inherited
    if ('tokens' in token && token.tokens?.length) return toCellRuns(token.tokens, run)
    return [{ ...run, text: (token as { text?: string }).text ?? token.raw ?? '' }]
  })
}

function renderRuns(line: CellLine, keyPrefix: string, options: RenderOptions, isHeader: boolean): InlineNode[] {
  return line.map(({ text, style, href }, index) => {
    const key = `${keyPrefix}-${index}`
    if (style === 'code') return <span key={key} fg={theme.codeInlineFg} bg={theme.codeInlineBg}>{text}</span>
    if (style === 'link') {
      const label = <span key={key} fg={theme.linkFg} attributes={TextAttributes.UNDERLINE}>{text}</span>
      return href ? <a key={key} href={href}>{label}</a> : label
    }
    const attributes = style === 'em' ? TextAttributes.ITALIC : style === 'del' ? TextAttributes.STRIKETHROUGH : undefined
    const isStrong = style === 'strong' || isHeader
    return (
      <span
        key={key}
        fg={isHeader ? theme.headingFg : style === 'strong' ? options.strongColor : theme.tableFg}
        attributes={isStrong ? TextAttributes.BOLD : attributes}
      >
        {text}
      </span>
    )
  })
}

function renderTable(token: Tokens.Table, key: string, options: RenderOptions): ReactNode {
  const header = token.header.map((cell) => toCellRuns(cell.tokens))
  const rows = token.rows.map((row) => row.map((cell) => toCellRuns(cell.tokens)))
  const table = layoutMarkdownTable(header, rows, token.align.map(toColumnAlign), options.availableWidth)
  if (!table) return renderTableAsList(header, rows, key, options)

  const { columnWidths, aligns } = table
  const border = (kind: Parameters<typeof buildBorderLine>[1], lineKey: string): ReactNode => (
    <text key={lineKey} wrapMode="none" fg={theme.codeBlockBorder} content={buildBorderLine(columnWidths, kind)} />
  )
  const drawRow = (cells: ReadonlyArray<readonly CellLine[]>, rowKey: string, isHeader = false): ReactNode[] =>
    buildRowLines(cells, columnWidths, aligns).map((line, lineIndex) => (
      <text selectable wrapMode="none" key={`${rowKey}-${lineIndex}`}>
        {line.map((cell, index) => [
          <span key={`edge-${index}`} fg={theme.codeBlockBorder}>│</span>,
          ...renderRuns(cell, `cell-${index}`, options, isHeader),
        ])}
        <span fg={theme.codeBlockBorder}>│</span>
      </text>
    ))
  // Rows of several lines run into each other without a rule between them.
  const needsRules = table.rows.some((row) => row.some((lines) => lines.length > 1))

  return (
    <box key={key} flexDirection="column" gap={0}>
      {border('top', 'top')}
      {drawRow(table.header, 'header', true)}
      {border('middle', 'header-rule')}
      {table.rows.flatMap((row, index) => [
        ...(needsRules && index > 0 ? [border('middle', `rule-${index}`)] : []),
        ...drawRow(row, `row-${index}`),
      ])}
      {border('bottom', 'bottom')}
    </box>
  )
}

/** For tables with more columns than fit: one block per row. */
function renderTableAsList(
  header: readonly CellRun[][],
  rows: ReadonlyArray<readonly CellRun[][]>,
  key: string,
  options: RenderOptions,
): ReactNode {
  return (
    <box key={key} flexDirection="column" border={['left']} borderColor={theme.codeBlockBorder} paddingLeft={1} gap={1}>
      {rows.map((row, rowIndex) => (
        <box key={rowIndex} flexDirection="column">
          {row.map((cell, index) => (
            <text selectable key={index}>
              <span fg={theme.mutedFg}>{`${header[index]?.map(({ text }) => text).join('') || `Column ${index + 1}`}: `}</span>
              {renderRuns(cell, `cell-${index}`, options, false)}
            </text>
          ))}
        </box>
      ))}
    </box>
  )
}

/** Lines of a diff in a code block, coloured by what they do. */
function getDiffLineColor(line: string): string | undefined {
  if (/^(?:\+\+\+|---|diff |index )/.test(line)) return theme.headingFg
  if (line.startsWith('@@')) return theme.infoFg
  return line.startsWith('+') ? theme.diffAddedFg : line.startsWith('-') ? theme.diffRemovedFg : undefined
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const renderer = useRenderer()
  const [copied, setCopied] = useState(false)
  const isDiff = /^(?:diff|patch)$/i.test(language)
  const lines = useMemo(
    (): SyntaxToken[][] => splitTokenLines(tokenizeCode(code, isDiff ? undefined : language)),
    [code, isDiff, language],
  )
  const copy = () => {
    void copyTextWithRendererClipboard(renderer, code).then(() => setCopied(true), () => undefined)
  }
  return (
    <box
      flexDirection="column"
      border={['left']}
      borderColor={theme.codeBlockBorder}
      paddingX={1}
      backgroundColor={theme.codeBlockBg}
    >
      <box flexDirection="row" justifyContent="space-between" gap={2}>
        <text selectable={false} fg={theme.mutedFg} content={language || 'text'} />
        <box onMouseDown={copy}>
          <text selectable={false} fg={copied ? theme.successFg : theme.mutedFg} content={copied ? 'copied' : 'copy'} />
        </box>
      </box>
      {lines.map((line, index) => {
        const text = line.map((token) => token.text).join('')
        return (
          <text selectable key={index} fg={(isDiff && getDiffLineColor(text)) || theme.codeBlockFg}>
            {text ? line.map((token, at) => <span key={at} fg={getSyntaxColor(token.kind, theme)}>{token.text}</span>) : ' '}
          </text>
        )
      })}
    </box>
  )
}

function renderListItem(
  item: Tokens.ListItem,
  key: string,
  symbol: string,
  depth: number,
  options: RenderOptions,
): ReactNode {
  let inlineTokens: Token[] | undefined
  const nestedTokens: Token[] = []

  for (const child of item.tokens) {
    // Drawn as the bullet.
    if (child.type === 'checkbox') continue
    if (!inlineTokens && (child.type === 'text' || child.type === 'paragraph')) {
      inlineTokens = child.type === 'paragraph' ? child.tokens : child.tokens ?? [child]
      continue
    }
    nestedTokens.push(child)
  }

  const inlineContent = inlineTokens?.length ? renderInline(inlineTokens, `${key}-inline`, options) : []
  const nestedContent = nestedTokens.length ? (
    <box flexDirection="column" gap={layout.markdownBlockGap}>
      {renderBlocks(nestedTokens, `${key}-nested`, depth + 1, { ...options, availableWidth: options.availableWidth - 4 })}
    </box>
  ) : null

  return (
    <box key={key} flexDirection="row" gap={1} alignItems="flex-start">
      <text selectable content={symbol} fg={theme.listBulletFg} attributes={TextAttributes.BOLD} />
      <box flexDirection="column" gap={nestedContent ? layout.markdownBlockGap : 0} flexGrow={1}>
        {inlineContent.length ? <text selectable fg={options.textColor}>{inlineContent}</text> : null}
        {nestedContent}
      </box>
    </box>
  )
}

function renderBlocks(
  tokens: Token[] | undefined,
  keyPrefix: string,
  depth: number,
  options: RenderOptions,
): ReactNode[] {
  if (!tokens?.length) {
    return []
  }

  const elements: ReactNode[] = []

  tokens.forEach((token, index) => {
    const key = `${keyPrefix}-block-${index}`

    switch (token.type) {
      case 'space': {
        break
      }
      case 'paragraph': {
        elements.push(
          <text selectable key={key} fg={options.textColor}>
            {renderInline(token.tokens, key, options)}
          </text>,
        )
        break
      }
      case 'heading': {
        const isTitle = token.depth <= 2
        elements.push(
          <text
            selectable
            key={key}
            attributes={TextAttributes.BOLD | (token.depth === 1 ? TextAttributes.UNDERLINE : 0)}
            fg={isTitle ? theme.responseStrongFg : theme.headingFg}
          >
            {renderInline(token.tokens, key, options)}
          </text>,
        )
        break
      }
      case 'code': {
        // Mermaid blocks are drawn as diagrams when they fit; anything we
        // cannot draw falls through to the normal code block below, so the
        // source is always still readable.
        if (isMermaidLanguage(token.lang)) {
          const diagram = renderMermaid(token.text, options.availableWidth)
          if (diagram) {
            elements.push(
              <box
                key={key}
                flexDirection="column"
                gap={0}
                style={{
                  border: ['left'],
                  borderColor: theme.codeBlockBorder,
                  paddingLeft: 1,
                  paddingRight: 1,
                }}
              >
                {diagram.map((line: string, lineIndex: number) => (
                  <text
                    selectable
                    key={`${key}-diagram-${lineIndex}`}
                    content={line.length > 0 ? line : ' '}
                    fg={theme.tableFg}
                  />
                ))}
              </box>,
            )
            break
          }
        }

        elements.push(<CodeBlock key={key} code={token.text.replace(/\n$/u, '')} language={token.lang?.split(/\s/)[0] ?? ''} />)
        break
      }
      case 'blockquote': {
        const blockquoteToken = token as Tokens.Blockquote
        elements.push(
          <box
            key={key}
            flexDirection="column"
            gap={layout.markdownBlockGap}
            style={{
              border: ['left'],
              borderColor: theme.blockquoteBorder,
              paddingLeft: 2,
              backgroundColor: theme.blockquoteBg,
            }}
          >
            {renderBlocks(blockquoteToken.tokens, `${key}-quote`, depth + 1, { ...options, availableWidth: options.availableWidth - 3 })}
          </box>,
        )
        break
      }
      case 'list': {
        const listToken = token as Tokens.List
        const start = listToken.start === '' ? 1 : Number(listToken.start || 1)
        const symbols = listToken.items.map((item: Tokens.ListItem, itemIndex: number) =>
          item.task ? (item.checked ? '✓' : '○') : listToken.ordered ? `${start + itemIndex}.` : '•',
        )

        elements.push(
          <box key={key} flexDirection="column" gap={0} style={{ paddingLeft: depth > 0 ? 2 : 0 }}>
            {listToken.items.map((item: Tokens.ListItem, itemIndex: number) =>
              renderListItem(item, `${key}-item-${itemIndex}`, symbols[itemIndex] ?? '•', depth, options),
            )}
          </box>,
        )
        break
      }
      case 'hr': {
        elements.push(
          <text selectable key={key} fg={theme.divider} attributes={TextAttributes.DIM} content={HORIZONTAL_RULE} />,
        )
        break
      }
      case 'table': {
        elements.push(renderTable(token as Tokens.Table, key, options))
        break
      }
      case 'html':
      case 'tag': {
        elements.push(
          <text selectable key={key} fg={options.textColor}>
            {token.text ?? token.raw}
          </text>,
        )
        break
      }
      case 'text': {
        const inlineTokens = token.tokens?.length ? token.tokens : [token]
        elements.push(
          <text selectable key={key} fg={options.textColor}>
            {renderInline(inlineTokens, key, options)}
          </text>,
        )
        break
      }
      default: {
        elements.push(
          <text selectable key={key} fg={options.textColor}>
            {token.raw ?? ''}
          </text>,
        )
      }
    }
  })

  return elements
}

export function Markdown({ content, textColor, strongColor, availableWidth }: MarkdownProps) {
  const sanitizedContent = content.trimEnd()
  const tokens = useMemo(() => marked.lexer(sanitizedContent), [sanitizedContent])
  const resolvedColor = textColor ?? theme.assistantFg
  const resolvedStrongColor = strongColor ?? theme.responseStrongFg
  const resolvedWidth = useMarkdownWidth(availableWidth)
  const renderedBlocks = useMemo(
    () =>
      renderBlocks(tokens, 'md', 0, {
        textColor: resolvedColor,
        strongColor: resolvedStrongColor,
        availableWidth: resolvedWidth,
      }),
    [resolvedColor, resolvedStrongColor, resolvedWidth, tokens],
  )

  if (!tokens.length) {
    return <text selectable fg={resolvedColor} content={content.length ? content : ' '} />
  }

  return (
    <box flexDirection="column" gap={layout.markdownBlockGap}>
      {renderedBlocks}
    </box>
  )
}
