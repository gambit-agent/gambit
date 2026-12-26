import { parseFlowchart } from './flowchart-parse'
import { type DiagramLine, renderFlowchart } from './flowchart-render'
import { parseSequenceDiagram } from './sequence-parse'
import { renderSequenceDiagram } from './sequence-render'

/**
 * Entry point for drawing mermaid code blocks in the TUI.
 *
 * Returns the rendered lines, or null when the diagram is a type we do not
 * draw or cannot be fitted into the available width. A null result means the
 * caller should fall back to showing the block's source, so nothing the model
 * wrote is ever lost to a rendering limit.
 */

/** Progressively tighter layouts, tried in order. */
const SEQUENCE_ATTEMPTS: ReadonlyArray<{ maxLabelWidth?: number; laneGap: number }> = [
  { maxLabelWidth: undefined, laneGap: 4 },
  { maxLabelWidth: 24, laneGap: 3 },
  { maxLabelWidth: 18, laneGap: 2 },
  { maxLabelWidth: 12, laneGap: 2 },
  { maxLabelWidth: 8, laneGap: 1 },
]

/** Below this there is no room for even a minimal diagram. */
const MIN_DIAGRAM_WIDTH = 12

export function isMermaidLanguage(lang: string | undefined): boolean {
  return typeof lang === 'string' && lang.trim().toLowerCase().split(/\s+/u)[0] === 'mermaid'
}

export type MermaidDiagramKind = 'flowchart' | 'sequence' | 'unsupported'

/** Which diagram a block declares, read from its first meaningful line. */
export function detectDiagramKind(source: string): MermaidDiagramKind {
  for (const rawLine of source.split(/\r?\n/u)) {
    const line = rawLine.replace(/%%.*$/u, '').trim()
    if (!line) {
      continue
    }
    if (/^(?:flowchart|graph)\b/iu.test(line)) {
      return 'flowchart'
    }
    if (/^sequenceDiagram\b/iu.test(line)) {
      return 'sequence'
    }
    return 'unsupported'
  }
  return 'unsupported'
}

/** Drawing is done again on every resize and theme change, and routing links takes a moment. */
const MAX_CACHED = 40
const cache = new Map<string, DiagramLine[] | null>()

export function renderMermaid(source: string, maxWidth: number): DiagramLine[] | null {
  if (!Number.isFinite(maxWidth) || maxWidth < MIN_DIAGRAM_WIDTH) return null
  const key = `${maxWidth}\n${source}`
  const known = cache.get(key)
  if (known !== undefined) return known
  const lines = draw(source, maxWidth)
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!)
  cache.set(key, lines)
  return lines
}

function draw(source: string, maxWidth: number): DiagramLine[] | null {
  switch (detectDiagramKind(source)) {
    case 'flowchart': {
      const chart = parseFlowchart(source)
      return chart && renderFlowchart(chart, maxWidth)
    }
    case 'sequence': {
      const diagram = parseSequenceDiagram(source)
      if (!diagram) return null
      for (const attempt of SEQUENCE_ATTEMPTS) {
        const lines = renderSequenceDiagram(diagram, { maxWidth, ...attempt })
        if (lines && lines.length > 0) return lines.map((text) => [{ text, part: 'text' }])
      }
      return null
    }
    default:
      return null
  }
}

export function toPlainText(lines: readonly DiagramLine[]): string[] {
  return lines.map((line) => line.map(({ text }) => text).join(''))
}

export type { DiagramLine, DiagramSpan } from './flowchart-render'
export { parseFlowchart } from './flowchart-parse'
export { parseSequenceDiagram } from './sequence-parse'
