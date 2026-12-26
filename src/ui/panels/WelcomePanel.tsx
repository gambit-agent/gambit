import { type BoxRenderable, TextAttributes } from '@opentui/core'
import { useTerminalDimensions } from '@opentui/react'
import { useRef, useState } from 'react'

import { theme } from '../theme'
import { PIECES } from '../welcome/chess-pieces'
import '../welcome/WelcomeBackdrop'

const TIPS = [
  ['@', 'attach a file, or delegate to an agent'],
  ['/', 'commands, such as /resume, /model and /diff'],
  ['!', 'run a command yourself'],
  ['Ctrl+V', 'attach a screenshot, or drop files here'],
  ['Shift+Tab', 'how much Gambit may do without asking'],
  ['Ctrl+G', 'look through what changed'],
] as const

const KEY_WIDTH = 11

/** What an empty conversation shows. */
export function WelcomePanel({ model, isAnimated = false }: { model: string | null; isAnimated?: boolean }) {
  const { height } = useTerminalDimensions()
  const text = useRef<BoxRenderable>(null)
  const [piece] = useState(() => PIECES[Math.floor(Math.random() * PIECES.length)]!)
  return (
    <box flexGrow={1} alignItems="center" justifyContent="center">
      <welcome-backdrop
        position="absolute"
        width="100%"
        height="100%"
        piece={piece}
        colors={[theme.background, theme.mutedFg, theme.assistantFg, theme.logoFg]}
        isAnimated={isAnimated}
        getText={() => text.current}
      />
      <box ref={text} flexDirection="column" alignItems="center" gap={1}>
        {height >= 24 ? <ascii-font text="GAMBIT" font="tiny" color={theme.logoFg} /> : null}
        <text fg={theme.assistantFg} content="What are we working on?" />
        <box flexDirection="column">
          {TIPS.map(([key, tip]) => (
            <text key={key}>
              <span fg={theme.headingFg} attributes={TextAttributes.BOLD}>{key.padEnd(KEY_WIDTH)}</span>
              <span fg={theme.mutedFg}>{tip}</span>
            </text>
          ))}
        </box>
        {model ? null : (
          <text>
            <span fg={theme.warningFg}>No model yet. </span>
            <span fg={theme.mutedFg}>/connect adds a provider, /model picks a model.</span>
          </text>
        )}
      </box>
    </box>
  )
}
