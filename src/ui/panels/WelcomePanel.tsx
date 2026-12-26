import { TextAttributes } from '@opentui/core'
import { useTerminalDimensions } from '@opentui/react'

import { theme } from '../theme'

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
export function WelcomePanel({ model }: { model: string | null }) {
  const { height } = useTerminalDimensions()
  return (
    <box flexGrow={1} flexDirection="column" alignItems="center" justifyContent="center" gap={1}>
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
  )
}
