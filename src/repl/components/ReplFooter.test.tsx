import { expect, test } from 'bun:test'
import { testRender } from '@opentui/react/test-utils'
import { act } from 'react'

import { InteractiveSession } from '../../lib/interactive/session'
import { PermissionEngine } from '../../permissions/permission-engine'
import { DEFAULT_INTERACTIVE_PERMISSION_MODE, type PermissionMode } from '../../permissions/permission-rules'
import { useReplStatus } from '../hooks/useReplStatus'
import { ReplFooter } from './ReplFooter'

function Footer({ width, mode }: { width: number; mode: PermissionMode }) {
  const { footerSegments, shortModelDisplay, activeTasks } = useReplStatus({
    conversation: { conversationId: 'abc123456', status: 'idle' },
    tasks: [],
    modelId: null,
    reasoningEffort: null,
    providerSlug: null,
    permissionMode: mode,
    isLight: false,
    terminalWidth: width,
    followUpCount: 0,
  })
  return (
    <ReplFooter
      segments={footerSegments}
      contextUsage={null}
      shortModelDisplay={shortModelDisplay}
      activeTasks={activeTasks}
      goalActive={false}
    />
  )
}

test('the interactive controller and permission engine cycle together from Auto', () => {
  const session = new InteractiveSession()
  const engine = new PermissionEngine()
  engine.setMode(DEFAULT_INTERACTIVE_PERMISSION_MODE)
  expect(session.currentPermissionMode).toBe('Auto-accept')
  expect(engine.getSnapshot().mode).toBe('Auto-accept')
  for (const expected of ['Normal', 'Plan', 'Auto-accept'] as const) {
    expect(session.cyclePermissionMode()).toBe(expected)
    expect(engine.cycleMode()).toBe(expected)
  }
})

for (const [width, mode, label] of [
  [140, DEFAULT_INTERACTIVE_PERMISSION_MODE, 'Auto'],
  [100, 'Auto-accept', 'Auto'],
  [140, 'Normal', 'Normal'],
  [80, 'Plan', 'Plan'],
] as const) {
  test(`renders the short ${label} footer at ${width} columns`, async () => {
    const setup = await testRender(<Footer width={width} mode={mode} />, { width, height: 4 })
    try {
      await act(async () => {
        await setup.renderOnce()
      })
      const frame = setup.captureCharFrame().trim()
      const [permission, branch, ...rest] = frame.split(' · ')
      expect(permission).toBe(label)
      expect(branch).toBeTruthy()
      expect(branch?.startsWith('git ')).toBe(false)
      expect(rest).toEqual(width < 88 ? ['idle'] : ['abc123', 'idle'])
    } finally {
      setup.renderer.destroy()
    }
  })
}
