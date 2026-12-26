import { TextTableRenderable } from '@opentui/core'
import { extend } from '@opentui/react'

/** OpenTUI has this component, but not as a React element. */
declare module '@opentui/react' {
  interface OpenTUIComponents {
    'text-table': typeof TextTableRenderable
  }
}

extend({ 'text-table': TextTableRenderable })
