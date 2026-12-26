import { expect, test } from 'bun:test'

import { layoutFlowchart } from './flowchart-layout'
import { type FlowDirection, parseFlowchart } from './flowchart-parse'
import { drawFlowchart } from './flowchart-render'
import { routeEdges } from './flowchart-route'
import { renderMermaid, toPlainText } from './index'

/** Written by a model for this repository; it used to be drawn unreadably. */
const ARCHITECTURE = String.raw`flowchart TD
  subgraph Entry["Entry points"]
    CLI["src/gambit.tsx<br/>compiled binary"]
    DEV["src/index.tsx<br/>dev UI"]
    ACP["gambit acp<br/>src/acp/agent-server.ts"]
  end

  ENTRY["src/app/cli-entry.tsx<br/>launch options"]

  subgraph Front["Front ends"]
    TUI["AppShell → ReplScreen<br/>@opentui/react"]
    HEAD["headless-runner.ts<br/>-p / json / stream-json"]
  end

  BOOT["src/app/bootstrap.ts<br/>bootstrapAppRuntime()"]
  CTX["AppRuntimeProvider<br/>src/app/providers.tsx"]

  subgraph Services["AppRuntime services"]
    CS["ConversationStore<br/>+ ConversationRunner"]
    MEM["MemoryStore<br/>typed markdown"]
    PERM["PermissionEngine"]
    QUES["QuestionEngine"]
    TASK["TaskRuntime"]
    HOOK["HookManager<br/>.gambit/plugins"]
  end

  subgraph TuiLayer["TUI composition (ReplScreen)"]
    SIDEBAR["Sidebar"]
    CONV["ConversationPanel<br/>+ Markdown / Mermaid"]
    TODOS["TodoStrip<br/>src/ui/panels/TodoList.tsx"]
    CHANGES["ChangesViewer<br/>src/repl/components/ChangesViewer.tsx"]
    DRAWER["TaskDrawer + SessionZoom<br/>Ctrl+B"]
    OVERLAYS["Overlays<br/>permission · question · plan approval<br/>session · model · theme · MCP"]
    COMPOSER["ReplComposer<br/>text + image attachments"]
  end

  subgraph Tools["Tool plane"]
    REG["ToolRegistry"]
    PIPE["DefaultToolExecutionPipeline"]
    MCP["MCP bridge<br/>stdio + streamable-http"]
  end

  subgraph Workers["Task runners"]
    SHELL["ShellTaskRunner"]
    AGENT["AgentTaskRunner + AgentRunner"]
  end

  subgraph Data["Persistence"]
    UHOME["~/.gambit<br/>conversations · tasks · memory<br/>plans · permissions · config"]
    WSPACE["<workspace>/.gambit<br/>plugins · commands · agents<br/>skills · prompts"]
  end

  CLI --> ENTRY
  DEV --> ENTRY
  ENTRY -->|interactive| TUI
  ENTRY -->|"-p / --prompt"| HEAD
  ENTRY -->|acp| ACP
  TUI --> CTX
  HEAD --> BOOT
  ACP --> BOOT
  CTX --> BOOT
  BOOT --> Services
  BOOT --> Tools
  Services --> Tools
  Services --> Workers
  Services --> Data
  TUI --> TuiLayer
  PIPE --> PERM
  PIPE --> QUES
  PIPE --> HOOK
  PIPE --> MCP
  Workers --> TASK
  HEAD --> PIPE
  TUI --> PIPE`

const draw = (source: string, width: number) => toPlainText(renderMermaid(source, width) ?? [])
const SMALL = {
  loop: 'flowchart TD\n A[Push] --> B[CI]\n B --> C{Tests pass?}\n C -->|yes| D[Build image]\n C -->|no| E[Notify author]\n E --> A',
  fan: 'graph LR\n A & B & C --> D & E\n D -.-> F((End))\n E ==> F',
  nested: 'flowchart BT\n subgraph Outer\n subgraph Inner [Inner part]\n X --> Y\n end\n Z\n end\n Y --> Outside\n Outside --> Outer',
}

test('a chart with groups keeps every name whole and stays within the width', () => {
  for (const width of [80, 100, 150, 230]) {
    const lines = draw(ARCHITECTURE, width)
    const drawing = lines.join('\n')
    expect(Math.max(...lines.map((line) => Bun.stringWidth(line)))).toBeLessThanOrEqual(width)
    for (const text of ['Entry points', 'TUI composition (ReplScreen)', 'src/app/cli-entry.tsx', 'DefaultToolExecutionPipeline', 'AgentTaskRunner + AgentRunner', '<workspace>/.gambit', 'interactive', '-p / --prompt']) {
      expect([width, text, drawing.includes(text)]).toEqual([width, text, true])
    }
    expect(drawing).not.toContain('…')
  }
})

test('boxes do not overlap and are within their group', () => {
  for (const source of [ARCHITECTURE, ...Object.values(SMALL)]) {
    const chart = parseFlowchart(source)!
    const { nodes, groups } = layoutFlowchart(chart, { maxWidth: 150, labelWidth: 40, direction: chart.direction })!
    const boxes = [...nodes.values()]
    for (const [index, box] of boxes.entries()) {
      for (const other of boxes.slice(index + 1)) {
        const isApart = box.x + box.width <= other.x || other.x + other.width <= box.x || box.y + box.height <= other.y || other.y + other.height <= box.y
        expect([box.id, other.id, isApart]).toEqual([box.id, other.id, true])
      }
      const group = groups.get(chart.nodes.find(({ id }) => id === box.id)!.group ?? '')
      if (!group) continue
      expect(box.x > group.x && box.y > group.y && box.x + box.width < group.x + group.width && box.y + box.height < group.y + group.height).toBe(true)
    }
  }
})

test('every link is drawn, around the boxes, and shares its way only with links of the same box', () => {
  for (const source of [ARCHITECTURE, ...Object.values(SMALL)]) {
    const chart = parseFlowchart(source)!
    const placed = layoutFlowchart(chart, { maxWidth: 150, labelWidth: 40, direction: chart.direction })!
    // The margin the drawing adds.
    const move = <T extends { x: number; y: number }>(entries: Map<string, T>) => new Map([...entries].map(([id, box]) => [id, { ...box, x: box.x + 5, y: box.y + 2 }]))
    const layout = { width: placed.width + 10, height: placed.height + 4, nodes: move(placed.nodes), groups: move(placed.groups) }
    const isVertical = chart.direction === 'TD' || chart.direction === 'BT'
    const { routed, missing } = routeEdges(layout, chart.edges, isVertical, chart.direction === 'BT' || chart.direction === 'RL')
    expect(missing).toEqual([])
    expect(routed).toHaveLength(chart.edges.length)
    const runs = new Map<string, typeof routed>()
    for (const route of routed) {
      route.path.forEach(({ x, y }, at) => {
        expect([...layout.nodes.values()].some((box) => x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height)).toBe(false)
        const next = route.path[at + 1]
        if (!next) return
        expect(Math.abs(next.x - x) + Math.abs(next.y - y)).toBe(1)
        const key = [`${x},${y}`, `${next.x},${next.y}`].sort().join('-')
        runs.set(key, [...(runs.get(key) ?? []), route])
      })
    }
    for (const together of runs.values()) {
      const [{ edge: first }] = together as [(typeof routed)[number]]
      expect(together.every(({ edge }) => edge.from === first.from) || together.every(({ edge }) => edge.to === first.to)).toBe(true)
    }
  }
})

test('a loop starts where its author started', () => {
  const lines = draw(SMALL.loop, 80)
  const rowOf = (text: string) => lines.findIndex((line) => line.includes(text))
  expect(rowOf('Push')).toBeLessThan(rowOf('CI'))
  expect(rowOf('CI')).toBeLessThan(rowOf('Tests pass?'))
  expect(rowOf('Tests pass?')).toBeLessThan(rowOf('Notify author'))
  expect(lines.join('\n')).toContain('yes')
})

test('what does not fit into the drawing is written below it', () => {
  expect(draw('flowchart TD\n A[Retry] -->|again| A\n A --> B[Done]', 60).at(-1)).toBe('Retry → Retry: again')
})

test('large charts are drawn quickly enough to resize with', () => {
  const chart = parseFlowchart(ARCHITECTURE)!
  const directions: FlowDirection[] = ['TD', 'LR']
  for (const direction of directions) {
    const started = performance.now()
    drawFlowchart(chart, { maxWidth: 230, labelWidth: 40, direction })
    expect(performance.now() - started).toBeLessThan(1_500)
  }
})
