import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { setUserGambitDirectoryForTesting } from '../session/user-data-paths'
import {
  addMCPServer,
  getMCPServer,
  listEnabledMCPServers,
  listMCPServerConfigs,
  removeMCPServer,
  setMCPConfigPathOverride,
  updateMCPServer,
} from './mcp-config'

let tempDir: string
let defaultConfigPath: string

beforeEach(() => {
  tempDir = mkdtempSync(path.join(tmpdir(), 'gambit-mcp-config-test-'))
  defaultConfigPath = path.join(tempDir, 'mcp-servers.json')
  setUserGambitDirectoryForTesting(tempDir)
  setMCPConfigPathOverride(undefined)
})

afterEach(() => {
  setMCPConfigPathOverride(undefined)
  setUserGambitDirectoryForTesting(null)
  rmSync(tempDir, { recursive: true, force: true })
})

function writeConfigFile(filePath: string, config: unknown): void {
  writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8')
}

test('default config path resolves under the user gambit directory', () => {
  writeConfigFile(defaultConfigPath, {
    servers: {
      local: { name: 'local', type: 'stdio', command: 'bunx', enabled: true },
    },
  })

  expect(listMCPServerConfigs().map((server) => server.name)).toEqual(['local'])
  expect(getMCPServer('local')?.command).toBe('bunx')
})

test('setMCPConfigPathOverride takes precedence over the default path', () => {
  writeConfigFile(defaultConfigPath, {
    servers: {
      fromDefault: { name: 'fromDefault', type: 'stdio', command: 'bunx', enabled: true },
    },
  })

  const overridePath = path.join(tempDir, 'override', 'custom.json')
  setMCPConfigPathOverride(overridePath)

  addMCPServer({ name: 'fromOverride', type: 'stdio', command: 'bunx', enabled: true })

  expect(listMCPServerConfigs().map((server) => server.name)).toEqual(['fromOverride'])
  expect(JSON.parse(readFileSync(overridePath, 'utf-8')).servers.fromOverride.command).toBe('bunx')
  // The default-path file is untouched while the override is active.
  expect(JSON.parse(readFileSync(defaultConfigPath, 'utf-8')).servers.fromDefault).toBeTruthy()
  expect(JSON.parse(readFileSync(defaultConfigPath, 'utf-8')).servers.fromOverride).toBeUndefined()
})

test('add/get/update/remove round-trip preserves cwd and auth headers', () => {
  addMCPServer({
    name: 'local',
    type: 'stdio',
    command: 'bunx',
    args: ['-y', 'example-mcp'],
    cwd: '/tmp/example workdir',
    env: { FOO: 'bar' },
    enabled: true,
  })

  const stored = getMCPServer('local')
  expect(stored?.cwd).toBe('/tmp/example workdir')
  expect(stored?.args).toEqual(['-y', 'example-mcp'])
  expect(stored?.env).toEqual({ FOO: 'bar' })

  addMCPServer({
    name: 'remote',
    type: 'streamable-http',
    url: 'https://example.test/mcp',
    auth: {
      bearerToken: 'token-value',
      apiKey: 'key-value',
      headerName: 'X-Custom-Key',
      customHeaders: { 'X-Team': 'core', 'X-Trace': 'on' },
    },
    enabled: true,
  })

  expect(getMCPServer('remote')?.auth).toEqual({
    bearerToken: 'token-value',
    apiKey: 'key-value',
    headerName: 'X-Custom-Key',
    customHeaders: { 'X-Team': 'core', 'X-Trace': 'on' },
  })

  updateMCPServer('local', { cwd: '/tmp/other workdir', enabled: false })

  const updated = getMCPServer('local')
  expect(updated?.cwd).toBe('/tmp/other workdir')
  expect(updated?.command).toBe('bunx')
  expect(updated?.enabled).toBe(false)

  removeMCPServer('local')

  expect(getMCPServer('local')).toBeUndefined()
  expect(listMCPServerConfigs().map((server) => server.name)).toEqual(['remote'])
})

test('enabled filters exclude disabled servers', () => {
  addMCPServer({ name: 'on', type: 'stdio', command: 'bunx', enabled: true })
  addMCPServer({ name: 'off', type: 'stdio', command: 'bunx', enabled: false })

  expect(listMCPServerConfigs().map((server) => server.name).sort()).toEqual(['off', 'on'])
  expect(listMCPServerConfigs({ enabledOnly: true }).map((server) => server.name)).toEqual(['on'])
  expect(Object.keys(listEnabledMCPServers())).toEqual(['on'])
  expect(listEnabledMCPServers().on?.enabled).toBe(true)
})

test('unknown fields survive a load and save round-trip', () => {
  writeConfigFile(defaultConfigPath, {
    schemaVersion: 2,
    futureTopLevel: { nested: true },
    servers: {
      local: {
        name: 'local',
        type: 'stdio',
        command: 'bunx',
        enabled: true,
        futurePerServerField: 'keep-me',
      },
    },
  })

  updateMCPServer('local', { args: ['--verbose'], cwd: '/tmp/workdir' })

  const saved = JSON.parse(readFileSync(defaultConfigPath, 'utf-8'))
  expect(saved.schemaVersion).toBe(2)
  expect(saved.futureTopLevel).toEqual({ nested: true })
  expect(saved.servers.local.futurePerServerField).toBe('keep-me')
  expect(saved.servers.local.args).toEqual(['--verbose'])
  expect(saved.servers.local.cwd).toBe('/tmp/workdir')

  // Round-trip again through an add so the write path is covered too.
  addMCPServer({ name: 'other', type: 'stdio', command: 'bunx', enabled: true })

  const afterAdd = JSON.parse(readFileSync(defaultConfigPath, 'utf-8'))
  expect(afterAdd.futureTopLevel).toEqual({ nested: true })
  expect(afterAdd.servers.local.futurePerServerField).toBe('keep-me')
  expect(Object.keys(afterAdd.servers).sort()).toEqual(['local', 'other'])
})

test('invalid JSON falls back to an empty server list', () => {
  const warnSpy = spyOn(process, 'emitWarning').mockImplementation(() => {})
  try {
    writeFileSync(defaultConfigPath, '{ this is not json', 'utf-8')

    expect(listMCPServerConfigs()).toEqual([])
    expect(listMCPServerConfigs({ enabledOnly: true })).toEqual([])
    expect(listEnabledMCPServers()).toEqual({})
    expect(getMCPServer('anything')).toBeUndefined()
    expect(warnSpy).toHaveBeenCalled()
  } finally {
    warnSpy.mockRestore()
  }
})
