import { expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  buildInstallerArgs,
  buildPowerShellInstallerArgs,
  buildWindowsUpdateScript,
  isUpdateNeeded,
  parseUpdateArgs,
  patchInstallerScript,
  resolveWindowsPowerShell,
} from './update'

function stubFetch(json: unknown): void {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(json), { status: 200 })) as unknown as typeof fetch
}

const realFetch = globalThis.fetch

test('parses update defaults', () => {
  expect(parseUpdateArgs([])).toEqual({
    version: undefined,
    installDir: undefined,
    noModifyPath: false,
    help: false,
  })
  expect(buildInstallerArgs(parseUpdateArgs([]))).toEqual(['latest'])
})

test('parses positional and flag versions', () => {
  expect(parseUpdateArgs(['0.8.0']).version).toBe('0.8.0')
  expect(parseUpdateArgs(['--version', 'v0.8.0']).version).toBe('v0.8.0')
  expect(parseUpdateArgs(['-v', '0.8.1']).version).toBe('0.8.1')
})

test('passes install options through to the installer', () => {
  const options = parseUpdateArgs(['latest', '--install-dir', '/tmp/bin', '--no-modify-path'])
  expect(buildInstallerArgs(options)).toEqual(['latest', '--install-dir', '/tmp/bin', '--no-modify-path'])
})

test('passes install options through to the PowerShell installer', () => {
  const options = parseUpdateArgs(['latest', '--install-dir', 'C:\\Users\\me\\bin', '--no-modify-path'])
  expect(buildPowerShellInstallerArgs(options)).toEqual([
    '-Version',
    'latest',
    '-InstallDir',
    'C:\\Users\\me\\bin',
    '-NoModifyPath',
  ])
})

test('treats stable as the latest release alias', () => {
  expect(buildInstallerArgs(parseUpdateArgs(['stable']))).toEqual(['latest'])
  expect(buildPowerShellInstallerArgs(parseUpdateArgs(['stable']))).toEqual(['-Version', 'latest'])
})

test('rejects invalid update arguments', () => {
  expect(() => parseUpdateArgs(['--version'])).toThrow('--version requires a version argument.')
  expect(() => parseUpdateArgs(['--install-dir'])).toThrow('--install-dir requires a path argument.')
  expect(() => parseUpdateArgs(['--bad'])).toThrow('Unknown update option: --bad')
  expect(() => parseUpdateArgs(['0.8.0', '0.8.1'])).toThrow('Multiple versions provided')
})

test('patches installer cp to handle busy binary', () => {
  const original = `install_binary() {
  local source="$1"
  local destination="$INSTALL_DIR/$APP"

  mkdir -p "$INSTALL_DIR"
  cp "$source" "$destination"
  chmod 755 "$destination"
}`

  const patched = patchInstallerScript(original)
  expect(patched).toContain('if cp "$source" "$destination" 2>/dev/null; then')
  expect(patched).toContain('mv -f "$tmp_dest" "$destination"')
  expect(patched).not.toContain('\n  cp "$source" "$destination"\n')
})

test('patchInstallerScript warns on unknown installer', () => {
  const warnings: string[] = []
  const result = patchInstallerScript('some random script', (message) => warnings.push(message))
  expect(result).toBe('some random script')
  expect(warnings).toEqual(['Warning: could not patch installer for "Text file busy" workaround.'])
})

test('patchInstallerScript recognizes the current repo installer without warning', async () => {
  const installer = await Bun.file(path.join(import.meta.dir, '../../install')).text()
  const warnings: string[] = []
  const patched = patchInstallerScript(installer, (message) => warnings.push(message))
  expect(warnings).toEqual([])
  expect(patched).toContain('mv -f "$tmp_dest" "$destination"')
})

test('buildWindowsUpdateScript generates valid PowerShell with default settings', () => {
  const pid = 12345
  const cleanupPath = path.join(tmpdir(), 'gambit-test-cleanup')
  const script = buildWindowsUpdateScript(pid, cleanupPath, 'gambit-agent/gambit', 'latest', '', false)

  expect(script).toContain('param()')
  expect(script).toContain('$ErrorActionPreference')
  expect(script).toContain('function Wait-ForProcessExit')
  expect(script).toContain(`Wait-ForProcessExit ${pid}`)
  expect(script).toContain('function Resolve-InstallDir')
  expect(script).toContain('$env:GAMBIT_BIN_DIR')
  expect(script).toContain("Join-Path $HOME '.local\\bin'")
  expect(script).toContain('function Invoke-DownloadText')
  expect(script).toContain('$response.Content -is [byte[]]')
  expect(script).toContain('$response.Content -is [System.Array]')
  expect(script).toContain('$manifestJson = Invoke-DownloadText -Url $manifestUrl')
  expect(script).toContain('function Get-FileSha256')
  expect(script).toContain('[System.Security.Cryptography.SHA256]::Create()')
  expect(script).toContain('$actualChecksum = Get-FileSha256 -Path $downloadPath')
  expect(script).not.toContain('Get-FileHash')
  expect(script).toContain('function Add-ToUserPath')
  expect(script).toContain('function Install-Binary')
  expect(script).toContain('Copy-Item -LiteralPath')
  expect(script).toContain('Remove-Item -LiteralPath')
  expect(script).toContain(cleanupPath)
  expect(script).toContain('github.com/gambit-agent/gambit/releases')
  expect(script).toContain('gambit-$platform.exe')
  expect(script).toContain('$updateSucceeded = $false')
  expect(script).toContain('$updateSucceeded = $true')
  expect(script).toContain('Log "ERROR: $($_.Exception.Message)"')
  expect(script).toContain('if ($updateSucceeded)')

  // Verify no JS template syntax leaked into output
  expect(script).not.toMatch(/\$\{[a-zA-Z]/)
})

test('buildWindowsUpdateScript with specific version and install dir', () => {
  const script = buildWindowsUpdateScript(
    999,
    'C:\\Windows\\Temp\\gambit-upd',
    'custom/repo',
    'v0.8.0',
    'C:\\Users\\me\\.local\\bin',
    false,
  )

  expect(script).toContain('v0.8.0')
  expect(script).toContain('C:\\Users\\me\\.local\\bin')
  expect(script).toContain('custom/repo')
  expect(script).toContain('Wait-ForProcessExit 999')
})

test('buildWindowsUpdateScript with noModifyPath skips PATH modification', () => {
  const script = buildWindowsUpdateScript(0, '/tmp/c', 'repo/foo', 'latest', '', true)

  // Add-ToUserPath should just return immediately
  const addToUserPathIndex = script.indexOf('function Add-ToUserPath')
  const addToUserPathEnd = script.indexOf('function Install-Binary')
  const addToUserPathSection = script.slice(addToUserPathIndex, addToUserPathEnd)

  // With noModifyPath=true, the function body should be just 'return'
  expect(addToUserPathSection).not.toContain('SetEnvironmentVariable')
  expect(addToUserPathSection).not.toContain('Test-PathContainsDirectory $env:Path')
})

test('buildWindowsUpdateScript suppresses the PowerShell progress bar', () => {
  // Windows PowerShell 5.1 repaints the Invoke-WebRequest progress bar on every
  // read, which turns a ~2s download of the release binary into ~110s and makes
  // the update look hung. The preference must be set before any download runs.
  for (const version of ['latest', 'stable', 'v1.2.3']) {
    const script = buildWindowsUpdateScript(1, '/tmp/x', 'r/o', version, '', false)

    expect(script).toContain("$ProgressPreference = 'SilentlyContinue'")
    expect(script.indexOf("$ProgressPreference = 'SilentlyContinue'")).toBeLessThan(
      script.indexOf('Invoke-WebRequest'),
    )
  }
})

test('buildWindowsUpdateScript logs download size and duration', () => {
  const script = buildWindowsUpdateScript(1, '/tmp/x', 'r/o', 'latest', '', false)

  expect(script).toContain('$downloadTimer = [System.Diagnostics.Stopwatch]::StartNew()')
  expect(script).toContain('$downloadTimer.Stop()')
  expect(script).toContain('$downloadedMb MB in $($downloadSeconds)s')
})

test('resolveWindowsPowerShell prefers pwsh and falls back to powershell.exe', () => {
  expect(resolveWindowsPowerShell(() => 'C:\\Program Files\\PowerShell\\7\\pwsh.exe')).toBe('pwsh.exe')
  expect(resolveWindowsPowerShell(() => null)).toBe('powershell.exe')
})

test('buildWindowsUpdateScript does not leak JS template syntax', () => {
  // Generate with various parameter combinations to ensure no leaks
  for (const version of ['latest', 'stable', 'v1.2.3', '0.8.0']) {
    const script = buildWindowsUpdateScript(100, '/tmp/x', 'r/o', version, '', false)
    expect(script).not.toMatch(/\$\{[a-zA-Z]/)
  }
})

test('isUpdateNeeded reports no update when the installed version matches latest', async () => {
  stubFetch({ version: '0.16.5', platforms: {} })
  try {
    const result = await isUpdateNeeded('gambit-agent/gambit', 'latest', '0.16.5')
    expect(result.needed).toBe(false)
    expect(result.latestVersion).toBe('0.16.5')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('isUpdateNeeded ignores a leading v when comparing latest', async () => {
  stubFetch({ version: '0.16.5', platforms: {} })
  try {
    const result = await isUpdateNeeded('gambit-agent/gambit', 'stable', 'v0.16.5')
    expect(result.needed).toBe(false)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('isUpdateNeeded reports an update when the installed version is behind latest', async () => {
  stubFetch({ version: '0.17.2', platforms: {} })
  try {
    const result = await isUpdateNeeded('gambit-agent/gambit', 'latest', '0.16.5')
    expect(result.needed).toBe(true)
  } finally {
    globalThis.fetch = realFetch
  }
})

test('isUpdateNeeded compares a specific version directly without fetching', async () => {
  const fetches: string[] = []
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetches.push(String(input))
    return new Response('{}', { status: 200 })
  }) as unknown as typeof fetch
  try {
    expect((await isUpdateNeeded('r/o', 'v0.16.5', '0.16.5')).needed).toBe(false)
    expect((await isUpdateNeeded('r/o', '0.17.0', '0.16.5')).needed).toBe(true)
    expect(fetches).toEqual([])
  } finally {
    globalThis.fetch = realFetch
  }
})

test('isUpdateNeeded throws when the latest manifest cannot be fetched', async () => {
  globalThis.fetch = (async () => new Response('not found', { status: 404 })) as unknown as typeof fetch
  try {
    await expect(isUpdateNeeded('gambit-agent/gambit', 'latest', '0.16.5')).rejects.toThrow(
      'failed to resolve latest version',
    )
  } finally {
    globalThis.fetch = realFetch
  }
})
