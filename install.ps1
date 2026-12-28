#Requires -Version 5.1
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [string]$Release,

  [Alias('v')]
  [string]$Version,

  [Alias('b')]
  [string]$Binary,

  [string]$InstallDir,

  [switch]$NoModifyPath,

  [switch]$Help,

  [int]$WaitForPid = 0,

  [string]$CleanupPath
)

$ErrorActionPreference = 'Stop'

$App = 'gambit'
$Repo = if ($env:GAMBIT_REPO) { $env:GAMBIT_REPO } else { 'gambit-agent/gambit' }

function Show-Usage {
  @"
Install Gambit CLI.

Usage:
  irm https://raw.githubusercontent.com/gambit-agent/gambit/main/install.ps1 | iex
  & ([scriptblock]::Create((irm https://raw.githubusercontent.com/gambit-agent/gambit/main/install.ps1))) -Version 0.7.0
  .\install.ps1 -Binary .\gambit.exe

Options:
  -Help                 Show this help.
  -Version VERSION      Install a specific release version, with or without leading v.
  -Binary PATH          Install from a local compiled binary.
  -InstallDir PATH      Install directory. Defaults to `$HOME\.local\bin.
  -NoModifyPath         Do not update the user PATH.

Environment:
  GAMBIT_REPO           GitHub repository to download from. Default: gambit-agent/gambit.
  GAMBIT_BIN_DIR        Install directory. Default: `$HOME\.local\bin.
  VERSION               Release version to install when -Version is not passed.
"@
}

function Resolve-InstallDir {
  if ($InstallDir) {
    return $InstallDir
  }
  if ($env:GAMBIT_BIN_DIR) {
    return $env:GAMBIT_BIN_DIR
  }
  return Join-Path $HOME '.local\bin'
}

function Resolve-RequestedVersion {
  if ($Version -and $Release) {
    throw 'Provide a version either positionally or with -Version, not both.'
  }
  if ($Version) {
    return $Version
  }
  if ($Release) {
    return $Release
  }
  if ($env:VERSION) {
    return $env:VERSION
  }
  return ''
}

function Invoke-DownloadText {
  param([string]$Url)

  $parameters = @{
    Uri = $Url
    ErrorAction = 'Stop'
  }
  if ((Get-Command Invoke-WebRequest).Parameters.ContainsKey('UseBasicParsing')) {
    $parameters.UseBasicParsing = $true
  }

  $response = Invoke-WebRequest @parameters
  if ($response.Content -is [string]) {
    return $response.Content
  }
  if ($response.Content -is [byte[]]) {
    return [System.Text.Encoding]::UTF8.GetString([byte[]]$response.Content)
  }
  if ($response.Content -is [System.Array]) {
    return [System.Text.Encoding]::UTF8.GetString([byte[]]$response.Content)
  }
  return [string]$response.Content
}

function Invoke-DownloadFile {
  param(
    [string]$Url,
    [string]$Output
  )

  # Windows PowerShell 5.1 repaints the progress bar on every read, which
  # throttles large downloads by roughly 50x (the ~109 MB release binary takes
  # ~110s with the bar and ~2s without). This assignment is function-scoped, so
  # it is restored on return and never leaks into an `irm | iex` caller session.
  $ProgressPreference = 'SilentlyContinue'

  # Part of Windows since 2018. It shows how far it is. Connections to GitHub sometimes go dead
  # halfway or crawl, while the next one is fast. So this gives up on one quickly and goes on where
  # it stopped. Only the first tries want speed: a slow line has to get there, too.
  $curl = Get-Command curl.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($curl) {
    for ($attempt = 1; $attempt -le 6; $attempt += 1) {
      $least = if ($attempt -le 3) { 100000 } else { 1000 }
      & $curl.Source -fL --progress-bar --connect-timeout 15 --speed-limit $least --speed-time 10 -C - -o $Output $Url
      if ($LASTEXITCODE -eq 0) {
        return
      }
      # An answer of the server, which would be the same again.
      if ($LASTEXITCODE -eq 22) {
        break
      }
      Write-Host 'The download was interrupted or too slow. Going on where it stopped...'
      Start-Sleep -Seconds 1
    }
    Remove-Item -LiteralPath $Output -Force -ErrorAction SilentlyContinue
  }

  $parameters = @{
    Uri = $Url
    OutFile = $Output
    ErrorAction = 'Stop'
  }
  if ((Get-Command Invoke-WebRequest).Parameters.ContainsKey('UseBasicParsing')) {
    $parameters.UseBasicParsing = $true
  }

  Invoke-WebRequest @parameters
}

function Test-UrlExists {
  param([string]$Url)

  try {
    Invoke-WebRequest -UseBasicParsing -Method Head -Uri $Url -ErrorAction Stop | Out-Null
    return $true
  } catch {
    return $false
  }
}

function Expand-GzipFile {
  param(
    [string]$Source,
    [string]$Destination
  )

  $packed = [System.IO.File]::OpenRead($Source)
  try {
    $gzip = New-Object System.IO.Compression.GZipStream($packed, [System.IO.Compression.CompressionMode]::Decompress)
    $target = [System.IO.File]::Create($Destination)
    try {
      $gzip.CopyTo($target)
    } finally {
      $target.Dispose()
      $gzip.Dispose()
    }
  } finally {
    $packed.Dispose()
  }
}

function Get-Platform {
  if (($env:OS -ne 'Windows_NT') -and (-not $IsWindows)) {
    throw 'The PowerShell installer supports Windows. On WSL, Linux, or macOS, use the Bash installer.'
  }

  $rawArch = ''
  try {
    $rawArch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
  } catch {
    $rawArch = ''
  }

  if (-not $rawArch) {
    $rawArch = if ($env:PROCESSOR_ARCHITEW6432) {
      $env:PROCESSOR_ARCHITEW6432
    } else {
      $env:PROCESSOR_ARCHITECTURE
    }
  }

  switch ($rawArch.ToLowerInvariant()) {
    { $_ -in @('x64', 'amd64') } { return 'windows-x64' }
    { $_ -in @('arm64', 'aarch64') } {
      throw 'Windows ARM64 release binaries are not published yet. Use WSL, or run from source with Bun.'
    }
    default {
      throw "Unsupported Windows architecture: $rawArch."
    }
  }
}

function Get-ManifestPlatform {
  param(
    [object]$Manifest,
    [string]$Platform
  )

  if (-not $Manifest.platforms) {
    return $null
  }

  $platformProperty = $Manifest.platforms.PSObject.Properties[$Platform]
  if (($null -eq $platformProperty) -and $Platform.StartsWith('windows-')) {
    $platformProperty = $Manifest.platforms.PSObject.Properties["$Platform.exe"]
  }
  if ($null -eq $platformProperty) {
    return $null
  }

  return $platformProperty.Value
}

function Normalize-PathEntry {
  param([string]$Entry)

  try {
    return [System.IO.Path]::GetFullPath($Entry).TrimEnd('\')
  } catch {
    return $Entry.TrimEnd('\')
  }
}

function Test-PathContainsDirectory {
  param(
    [string]$PathValue,
    [string]$Directory
  )

  if (-not $PathValue) {
    return $false
  }

  $target = Normalize-PathEntry $Directory
  foreach ($entry in $PathValue.Split(';', [System.StringSplitOptions]::RemoveEmptyEntries)) {
    if ((Normalize-PathEntry $entry) -ieq $target) {
      return $true
    }
  }

  return $false
}

function Add-ToUserPath {
  param([string]$Directory)

  if ($NoModifyPath -or (Test-PathContainsDirectory $env:Path $Directory)) {
    return
  }

  try {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (Test-PathContainsDirectory $userPath $Directory) {
      $env:Path = "$env:Path;$Directory"
      return
    }

    $newPath = if ($userPath) { "$userPath;$Directory" } else { $Directory }
    [Environment]::SetEnvironmentVariable('Path', $newPath, 'User')
    $env:Path = "$env:Path;$Directory"
    Write-Host "Added $Directory to the user PATH."
  } catch {
    Write-Warning "Could not update the user PATH. Add this directory manually: $Directory"
  }
}

# Moving can fail for a moment while a virus scanner looks at a new file.
function Move-WithRetry {
  param(
    [string]$Source,
    [string]$Destination
  )

  for ($attempt = 1; $true; $attempt += 1) {
    try {
      [System.IO.File]::Move($Source, $Destination)
      return
    } catch {
      if ($attempt -ge 10) {
        throw
      }
      Start-Sleep -Milliseconds 250
    }
  }
}

function Install-Binary {
  param(
    [string]$Source,
    [string]$DestinationDirectory
  )

  New-Item -ItemType Directory -Force -Path $DestinationDirectory | Out-Null
  # .NET has a current folder of its own.
  $directory = (Get-Item -LiteralPath $DestinationDirectory).FullName
  $destination = Join-Path $directory "$App.exe"

  # What earlier installations replaced. The one that still runs cannot be deleted yet.
  Get-ChildItem -LiteralPath $directory -Filter "$App.exe.old-*" -ErrorAction SilentlyContinue |
    Remove-Item -Force -ErrorAction SilentlyContinue

  # Copied next to the old one first, so that there is a working one at any time.
  $fresh = "$destination.new-$PID"
  try {
    Copy-Item -LiteralPath $Source -Destination $fresh -Force
    if (Get-Command Unblock-File -ErrorAction SilentlyContinue) {
      Unblock-File -LiteralPath $fresh -ErrorAction SilentlyContinue
    }

    if (Test-Path -LiteralPath $destination) {
      # A running program can be renamed, but not replaced. Gambit deletes it when it starts next.
      $replaced = "$destination.old-$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())"
      Move-WithRetry $destination $replaced
      try {
        Move-WithRetry $fresh $destination
      } catch {
        [System.IO.File]::Move($replaced, $destination)
        throw
      }
      Remove-Item -LiteralPath $replaced -Force -ErrorAction SilentlyContinue
      if (Test-Path -LiteralPath $replaced) {
        Write-Host 'Gambit windows that are open keep their version until you start them again.'
      }
    } else {
      Move-WithRetry $fresh $destination
    }
  } finally {
    Remove-Item -LiteralPath $fresh -Force -ErrorAction SilentlyContinue
  }

  Write-Host "Installed $App to $destination"
  return $destination
}

function Wait-ForProcessExit {
  param([int]$ProcessId)

  if ($ProcessId -le 0) {
    return
  }

  try {
    $process = Get-Process -Id $ProcessId -ErrorAction Stop
    Write-Host "Waiting for running Gambit process $ProcessId to exit before installing..."
    $process.WaitForExit()
  } catch {
  }
}

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
} catch {
}

if ($Help) {
  Show-Usage
  return
}

$resolvedInstallDir = Resolve-InstallDir
$requestedVersion = Resolve-RequestedVersion

Wait-ForProcessExit $WaitForPid

try {
  if ($Binary) {
    if (-not (Test-Path -LiteralPath $Binary -PathType Leaf)) {
      throw "Binary not found: $Binary"
    }

    Install-Binary -Source $Binary -DestinationDirectory $resolvedInstallDir | Out-Null
    Add-ToUserPath $resolvedInstallDir
    Write-Host ''
    Write-Host "Run $App with: $App"
    return
  }

  $platform = Get-Platform
  $binaryName = "$App-$platform.exe"
  $releaseBase = "https://github.com/$Repo/releases"

  if ((-not $requestedVersion) -or $requestedVersion -eq 'stable' -or $requestedVersion -eq 'latest') {
    $manifestUrl = "$releaseBase/latest/download/manifest.json"
    $binaryUrl = "$releaseBase/latest/download/$binaryName"
    $versionLabel = 'latest'
  } else {
    $normalizedVersion = $requestedVersion.TrimStart('v')
    if ($normalizedVersion -notmatch '^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9._-]+)?$') {
      throw 'Version must look like 1.2.3, v1.2.3, or latest.'
    }
    $manifestUrl = "$releaseBase/download/v$normalizedVersion/manifest.json"
    $binaryUrl = "$releaseBase/download/v$normalizedVersion/$binaryName"
    $versionLabel = "v$normalizedVersion"
  }

  Write-Host "Installing $App ($versionLabel, $platform)"

  $manifestJson = Invoke-DownloadText $manifestUrl
  $manifest = $manifestJson | ConvertFrom-Json
  $specificVersion = $manifest.version
  if ($specificVersion) {
    # The very release that the manifest describes: `latest` can become another one meanwhile.
    $binaryUrl = "$releaseBase/download/v$specificVersion/$binaryName"
  }
  $platformEntry = Get-ManifestPlatform -Manifest $manifest -Platform $platform
  $checksum = if ($platformEntry) { [string]$platformEntry.checksum } else { '' }

  if ((-not $checksum) -or ($checksum -notmatch '^[a-fA-F0-9]{64}$')) {
    throw "$platform is not available in the release manifest. See: $releaseBase"
  }

  $tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) "gambit-install-$PID-$([guid]::NewGuid().ToString('N'))"
  New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null

  try {
    $downloadPath = Join-Path $tmpDir $binaryName
    Write-Host "Downloading $App $specificVersion ..."
    # Half the size. Releases up to 0.24.0 do not have it.
    if (Test-UrlExists "$binaryUrl.gz") {
      Invoke-DownloadFile -Url "$binaryUrl.gz" -Output "$downloadPath.gz"
      Expand-GzipFile -Source "$downloadPath.gz" -Destination $downloadPath
    } else {
      Invoke-DownloadFile -Url $binaryUrl -Output $downloadPath
    }

    $actualChecksum = (Get-FileHash -LiteralPath $downloadPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualChecksum -ne $checksum.ToLowerInvariant()) {
      throw "Checksum verification failed. Expected $checksum, got $actualChecksum."
    }

    Install-Binary -Source $downloadPath -DestinationDirectory $resolvedInstallDir | Out-Null
    Add-ToUserPath $resolvedInstallDir
  } finally {
    Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
  }

  Write-Host ''
  if ($specificVersion) {
    Write-Host "Gambit $specificVersion is installed."
  } else {
    Write-Host 'Gambit is installed.'
  }
  Write-Host "Run it with: $App"
} finally {
  if ($CleanupPath) {
    Remove-Item -LiteralPath $CleanupPath -Recurse -Force -ErrorAction SilentlyContinue
  }
}
