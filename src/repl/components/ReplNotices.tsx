import { TextAttributes } from '@opentui/core'

import { layout, theme } from '../../ui/theme'

/** Keeps a verbose provider error from pushing the composer off screen. */
const MAX_ERROR_ROWS = 8

type NoticeLevel = 'error' | 'warning' | 'info'

/** Everything Gambit reports comes the same way; not all of it is an error. */
export function describeNotice(message: string): { level: NoticeLevel; text: string } {
  if (message === 'Generation cancelled.') return { level: 'info', text: 'Interrupted. Tell Gambit what to do instead.' }
  const [, warning] = /^\w*Warning: ([\s\S]*)$/.exec(message) ?? []
  return warning ? { level: 'warning', text: warning } : { level: 'error', text: message }
}

const NOTICE_LABELS: Record<NoticeLevel, string> = { error: 'Error: ', warning: 'Warning: ', info: '' }

export interface ReplNoticesProps {
  error: string | null
  historySearch: {
    active: boolean
    query: string
    match: string | null
  }
  exitPending: boolean
  /** Background jobs that quitting would stop. */
  runningJobs?: number
  transcriptMode: boolean
  sessionInitializing: boolean
}

export function ReplNotices({
  error,
  historySearch,
  exitPending,
  runningJobs = 0,
  transcriptMode,
  sessionInitializing,
}: ReplNoticesProps) {
  const notice = error ? describeNotice(error) : null
  const noticeColor = { error: theme.errorFg, warning: theme.warningFg, info: theme.mutedFg }
  // The conversation above fills the screen, so notices must refuse to shrink:
  // otherwise flexbox collapses them to their padding and hides the text.
  return (
    <box flexDirection="column" flexShrink={0}>
      {notice ? (
        <box
          style={{
            border: ['left'],
            borderColor: noticeColor[notice.level],
            paddingTop: layout.panelPaddingY,
            paddingRight: layout.panelPaddingX,
            paddingBottom: layout.panelPaddingY,
            paddingLeft: layout.panelPaddingX,
            backgroundColor: theme.systemBg,
          }}
        >
          <box maxHeight={MAX_ERROR_ROWS} overflow="hidden">
            <text selectable fg={noticeColor[notice.level]} content={`${NOTICE_LABELS[notice.level]}${notice.text}`} />
          </box>
          <box>
            <text fg={theme.statusFg} attributes={TextAttributes.DIM} content="Press Esc to dismiss" />
          </box>
        </box>
      ) : null}

      {historySearch.active ? (
        <box flexDirection="column" paddingY={1} paddingX={layout.panelPaddingX}>
          <text
            fg={theme.headerAccent}
            attributes={TextAttributes.BOLD}
            content={`reverse-search: ${historySearch.query || '...'}${historySearch.match ? ` -> ${historySearch.match}` : ''}`}
          />
          <text
            fg={theme.statusFg}
            attributes={TextAttributes.DIM}
            content="Esc to cancel, Ctrl+R to search older matches"
          />
        </box>
      ) : null}

      {exitPending ? (
        <box paddingY={0} paddingX={layout.panelPaddingX}>
          <text fg={theme.errorFg} attributes={TextAttributes.BOLD} content={runningJobs > 0
            ? `Press again to exit. This stops ${runningJobs} background job${runningJobs === 1 ? '' : 's'}.`
            : 'Press again to exit.'} />
        </box>
      ) : null}

      {transcriptMode ? (
        <box paddingY={0} paddingX={layout.panelPaddingX}>
          <text fg={theme.headerAccent} attributes={TextAttributes.DIM} content="Transcript mode - press q, Esc, or Ctrl+C to exit" />
        </box>
      ) : null}

      {sessionInitializing ? (
        <box paddingY={1} paddingX={layout.panelPaddingX}>
          <text
            fg={theme.statusFg}
            attributes={TextAttributes.DIM}
            content="Preparing conversation session..."
          />
        </box>
      ) : null}
    </box>
  )
}
