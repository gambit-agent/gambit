import { describe, expect, test } from 'bun:test'

import { deleteEnv, getChildEnvObject, getEnv, setEnv } from '../lib/env'
import { ensureProductionEnv } from './production-env'

describe('ensureProductionEnv', () => {
  test('defaults an unset NODE_ENV to production', () => {
    const env: { NODE_ENV?: string } = {}
    ensureProductionEnv(env)
    expect(env.NODE_ENV).toBe('production')
  })

  test('treats an empty NODE_ENV as unset', () => {
    const env: { NODE_ENV?: string } = { NODE_ENV: '' }
    ensureProductionEnv(env)
    expect(env.NODE_ENV).toBe('production')
  })

  test('keeps an explicit NODE_ENV', () => {
    for (const value of ['development', 'test', 'staging']) {
      const env: { NODE_ENV?: string } = { NODE_ENV: value }
      ensureProductionEnv(env)
      expect(env.NODE_ENV).toBe(value)
    }
  })

  test('a synthesized NODE_ENV is kept out of the child environment', () => {
    const saved = getEnv('NODE_ENV')
    try {
      deleteEnv('NODE_ENV')
      ensureProductionEnv()
      expect(getEnv('NODE_ENV')).toBe('production')
      // Children inheriting this would get an `npm install` without
      // devDependencies and production-mode project builds.
      expect(getChildEnvObject().NODE_ENV).toBeUndefined()
    } finally {
      if (saved === undefined) deleteEnv('NODE_ENV')
      else setEnv('NODE_ENV', saved)
    }
  })

  test('an inherited NODE_ENV is passed through to children untouched', () => {
    const saved = getEnv('NODE_ENV')
    try {
      setEnv('NODE_ENV', 'development')
      ensureProductionEnv()
      expect(getChildEnvObject().NODE_ENV).toBe('development')
    } finally {
      if (saved === undefined) deleteEnv('NODE_ENV')
      else setEnv('NODE_ENV', saved)
    }
  })

  test('importing the module never overrides the test runner environment', () => {
    // bun test sets NODE_ENV=test before any module loads; the import at the
    // top of this file must have left it untouched.
    expect(process.env.NODE_ENV).toBe('test')
  })
})
