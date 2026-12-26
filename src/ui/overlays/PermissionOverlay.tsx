import { TextAttributes } from '@opentui/core'
import { useTerminalDimensions } from '@opentui/react'

import type { DiffFile } from '../../lib/diff-model'
import type { PermissionRequestRecord } from '../../permissions/permission-types'
import { DiffPreview } from '../components/DiffView'
import { KeyHints } from '../components/KeyHints'
import { theme } from '../theme'

export interface PermissionOverlayProps {
  request: PermissionRequestRecord
  /** What an edit would change. */
  files?: readonly DiffFile[]
  showExplanation?: boolean
}

const MIN_WIDTH = 60
const MAX_WIDTH = 90
const MAX_WIDTH_WITH_CHANGES = 130
/** Rows of the dialog that are not the changes. */
const CHROME_ROWS = 14
/** Already said in the dialog, or shown as the changes. */
const HIDDEN_DETAILS = new Set(['isPlanApproval', 'suggestedRule', 'askedBecause', 'toolCallId'])

export function PermissionOverlay({ request, files = [], showExplanation = false }: PermissionOverlayProps) {
  const { width, height } = useTerminalDimensions()
  const { suggestedRule, askedBecause } = request.metadata ?? {}
  const details = showExplanation
    ? Object.entries(request.metadata ?? {}).filter(([key, value]) => !HIDDEN_DETAILS.has(key) && value !== undefined && value !== null)
    : []
  const hasChanges = files.length > 0
  const limit = Math.max(MIN_WIDTH, width - 4)

  return (
    <box position="absolute" left={0} top={0} width="100%" height="100%" justifyContent="center" alignItems="center" zIndex={90}>
      <box
        flexDirection="column"
        gap={1}
        border={['left']}
        borderStyle="heavy"
        borderColor={theme.warningFg}
        paddingX={2}
        paddingY={1}
        backgroundColor={theme.header}
        width={hasChanges ? Math.min(MAX_WIDTH_WITH_CHANGES, limit) : undefined}
        minWidth={MIN_WIDTH}
        maxWidth={hasChanges ? undefined : Math.min(MAX_WIDTH, limit)}
      >
        <text fg={theme.headerAccent} attributes={TextAttributes.BOLD} content="Permission Required" />
        <text fg={theme.userFg} content={request.subject} />
        {hasChanges ? <DiffPreview files={files} maxRows={Math.max(4, height - CHROME_ROWS)} context={2} /> : null}
        {typeof askedBecause === 'string' ? (
          <text fg={theme.statusFg} content={`Asked because of your rules: ${askedBecause}`} />
        ) : null}
        {details.length > 0 ? (
          <box flexDirection="column" maxHeight={Math.max(3, height - CHROME_ROWS)} overflow="hidden">
            {details.map(([key, value]) => (
              <text key={key} fg={theme.mutedFg} content={`${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`} />
            ))}
          </box>
        ) : null}
        {typeof suggestedRule === 'string' ? (
          <text>
            <span fg={theme.headingFg} attributes={TextAttributes.BOLD}>A</span>
            <span fg={theme.mutedFg}>{' always allow in this project: '}</span>
            <span fg={theme.userFg}>{suggestedRule}</span>
          </text>
        ) : null}
        <KeyHints hints={[['Y', 'allow'], ['N', 'deny'], ['Shift+Tab', 'change mode'], ['Ctrl+E', 'details']]} />
      </box>
    </box>
  )
}
