$ErrorActionPreference = "Stop"

# Builds Gambit from this checkout and installs it. For released programs, use install.ps1.

Set-Location $PSScriptRoot

$blood = if (Get-Command blood -ErrorAction SilentlyContinue) { blood -V } else { "" }
if ("$blood" -notmatch "^blood 0\.0\.27\b") {
  Write-Error "Blood 0.0.27 is required. Install it from https://github.com/anomalyco/blood, then run setup.ps1 again."
  exit 1
}

New-Item -ItemType Directory -Force -Path out | Out-Null
blood build gambit.app.main --release -o out\gambit.exe
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

.\out\gambit.exe install @args
exit $LASTEXITCODE
