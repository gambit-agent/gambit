import { TextAttributes } from '@opentui/core'

import { theme } from '../theme'

/** Keys and what they do, in one row. Entries that are false are left out. */
export function KeyHints({ hints }: { hints: ReadonlyArray<readonly [key: string, action: string] | false | null | undefined> }) {
  return (
    <text wrapMode="none" flexShrink={0}>
      {hints.filter((hint) => Boolean(hint)).map((hint) => {
        const [key, action] = hint as readonly [string, string]
        return [
          <span key={`${key}-key`} fg={theme.headingFg} attributes={TextAttributes.BOLD}>{key}</span>,
          <span key={`${key}-action`} fg={theme.mutedFg}>{` ${action}   `}</span>,
        ]
      })}
    </text>
  )
}
