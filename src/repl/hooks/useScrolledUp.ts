import type { ScrollBoxRenderable } from '@opentui/core'
import { type RefObject, useEffect, useState } from 'react'

const CHECK_INTERVAL_MS = 250
/** Closer to the end than this counts as being there. */
const NEAR_ROWS = 3

/** Whether the user is reading further up, so that new messages arrive out of view. */
export function useScrolledUp(scrollboxRef: RefObject<ScrollBoxRenderable | null>): boolean {
  const [isScrolledUp, setIsScrolledUp] = useState(false)
  useEffect(() => {
    const timer = setInterval(() => {
      const box = scrollboxRef.current
      setIsScrolledUp(box !== null && box.scrollHeight - (box.viewport.height ?? 0) - box.scrollTop > NEAR_ROWS)
    }, CHECK_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [scrollboxRef])
  return isScrolledUp
}
