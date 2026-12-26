import { TextAttributes } from '@opentui/core'
import { useKeyboard, useTerminalDimensions } from '@opentui/react'
import path from 'node:path'

import { theme } from './theme'

export type WorkspaceTrustAnswer = 'trust' | 'restricted' | 'exit'

export interface WorkspaceTrustPromptProps {
  root: string
  /** Files with code or commands that would run if the folder is trusted. */
  plugins: readonly string[]
  onAnswer: (answer: WorkspaceTrustAnswer) => void
}

const MAX_LISTED_PLUGINS = 5

export function WorkspaceTrustPrompt({ root, plugins, onAnswer }: WorkspaceTrustPromptProps) {
  const { width } = useTerminalDimensions()

  // No default on Enter: trusting a folder should be a deliberate key press.
  useKeyboard((key) => {
    if (key.ctrl && (key.name === 'c' || key.name === 'd')) onAnswer('exit')
    else if (key.ctrl || key.meta) return
    else if (key.name === 'y') onAnswer('trust')
    else if (key.name === 'n' || key.name === 'escape') onAnswer('restricted')
  })

  const hiddenCount = plugins.length - MAX_LISTED_PLUGINS

  return (
    <box width="100%" height="100%" justifyContent="center" alignItems="center" backgroundColor={theme.background}>
      <box
        flexDirection="column"
        gap={1}
        style={{
          border: ['left'],
          borderStyle: 'heavy',
          borderColor: theme.inputBorder,
          paddingLeft: 2,
          paddingRight: 2,
          backgroundColor: theme.header,
          width: Math.max(30, Math.min(84, width - 4)),
        }}
      >
        <text fg={theme.headerAccent} attributes={TextAttributes.BOLD} content="Do you trust this folder?" />
        <text fg={theme.userFg} content={root} />
        <text
          fg={theme.statusFg}
          content="Trust it only if you know where its files came from. In a trusted folder Gambit edits files and runs commands without asking, and runs the project's plugins and hooks."
        />
        {plugins.length > 0 ? (
          <box flexDirection="column">
            <text
              fg={theme.warningFg}
              content={`Files whose code it will run (${plugins.length}):`}
            />
            {plugins.slice(0, MAX_LISTED_PLUGINS).map((plugin) => (
              <text key={plugin} fg={theme.statusFg} content={`  ${path.relative(root, plugin)}`} />
            ))}
            {hiddenCount > 0 ? <text fg={theme.statusFg} content={`  and ${hiddenCount} more`} /> : null}
          </box>
        ) : null}
        <box flexDirection="column">
          <text fg={theme.userFg} content="Y  Trust it and remember my choice" />
          <text fg={theme.userFg} content="N  Continue without trusting: ask before acting, no project plugins or hooks" />
        </box>
      </box>
    </box>
  )
}
