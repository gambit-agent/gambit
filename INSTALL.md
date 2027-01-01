# Install Gambit

Gambit publishes self-contained binaries for Windows, Linux, and macOS on GitHub Releases.

Windows PowerShell:

```powershell
irm https://raw.githubusercontent.com/gambit-agent/gambit/main/install.ps1 | iex
```

Linux, macOS, and WSL:

```bash
curl -fsSL https://raw.githubusercontent.com/gambit-agent/gambit/main/install | bash
```

The installer downloads the matching binary for your platform, verifies it against the release `manifest.json`, installs it to the user-local bin directory, and adds that directory to PATH when possible.

On x64, the processor needs AVX2: Intel Haswell (2013), AMD Zen (2017) or newer. Some later Pentium, Celeron and Atom models do not have it. Gambit does not start on a processor without it.

## Package managers

Homebrew, on macOS 15 or later and on Linux. The package is `gambit-agent`, because `gambit` is another program there, with tools for game theory:

```bash
brew install gambit-agent/tap/gambit-agent
```

Scoop, on Windows:

```powershell
scoop bucket add gambit https://github.com/gambit-agent/scoop-bucket
scoop install gambit/gambit
```

The command is `gambit` in both. New releases get there within some hours. A package manager also makes the updates:

| Installed with | Update | Remove |
|---|---|---|
| Homebrew | `brew upgrade gambit-agent` | `brew uninstall gambit-agent` |
| Scoop | `scoop update gambit`, with Gambit closed | `scoop uninstall gambit` |

If you used the installer before, delete its program first, so that the shell does not find the old one: `~/.local/bin/gambit`, or `%USERPROFILE%\.local\bin\gambit.exe` on Windows. Your conversations and settings in `~/.gambit` stay.

## Options

```bash
# Bash: latest stable release
curl -fsSL https://raw.githubusercontent.com/gambit-agent/gambit/main/install | bash

# Bash: specific release
curl -fsSL https://raw.githubusercontent.com/gambit-agent/gambit/main/install | bash -s -- --version 0.34.2

# Bash: custom install directory
curl -fsSL https://raw.githubusercontent.com/gambit-agent/gambit/main/install | bash -s -- --install-dir "$HOME/bin"

# Bash: a program you built or downloaded
./install --binary ./out/gambit

# Bash: custom install directory
GAMBIT_BIN_DIR="$HOME/bin" ./install

# Bash: do not edit shell startup files
./install --no-modify-path
```

```powershell
# PowerShell: specific release
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/gambit-agent/gambit/main/install.ps1))) -Version 0.34.2

# PowerShell: a program you built or downloaded
.\install.ps1 -Binary .\out\gambit.exe

# PowerShell: custom install directory
$env:GAMBIT_BIN_DIR = "$HOME\bin"; .\install.ps1

# PowerShell: do not update the user PATH
.\install.ps1 -NoModifyPath
```

## Environment

- `GAMBIT_REPO` — `owner/repo` to download from (default: `gambit-agent/gambit`).
- `GAMBIT_BIN_DIR` — install directory (default: `~/.local/bin` on Unix, `$HOME\.local\bin` on Windows; `XDG_BIN_HOME` is used on Unix when set).
- `VERSION` — release version when no positional version or `--version`/`-Version` is passed.

## Update

Gambit looks for a newer release when you open it, and says so in the top right corner for a few seconds, or until you type. **Ctrl+N** installs it while you work on, also after the notice went away, and the next start uses it. **Esc** skips that release, and you hear of the next one. `"updateCheck": false` in [`config.json`](docs/configuration.md#settings) turns this off.

![The notice about a new release in the top right corner](docs/images/update.png)

Or update from the shell:

```bash
gambit update
```

To install a specific release, run:

```bash
gambit update 0.25.0
```

When Homebrew, Scoop or the package manager of your system installed Gambit, `gambit update` changes nothing. It says whether there is a new release and [how to get it](#package-managers). Version 0.27.0 does not know this yet, so do not use `gambit update` with it there.

`gambit update` accepts `[latest|VERSION]`, `--version VERSION`, `--install-dir PATH` and `--no-modify-path`. `latest` and `stable` both resolve to the latest GitHub release. Without a version, a pre-release such as `0.28.0-blood.1` is updated to the next pre-release until there is a full release that is newer.

It shows its progress, verifies the SHA256 and replaces the binary where it is, also while Gambit is open. When the connection drops, it goes on where it was. On WSL it updates the Linux binary inside WSL.

Supported release targets:

- `linux-x64`
- `linux-x64-musl`
- `linux-arm64`
- `linux-arm64-musl`
- `darwin-x64`
- `darwin-arm64`
- `windows-x64`

## Install From Source

This needs [Blood](https://github.com/anomalyco/blood) 0.0.30 and the Clang it asks for: 16 or newer on Linux x64 and Windows, 18 on Linux arm64, and on a Mac Apple Clang 17 (`clang --version`).

```bash
git clone https://github.com/gambit-agent/gambit.git
cd gambit
./setup.sh          # Linux and macOS
```

```powershell
.\setup.ps1         # Windows; setup.bat does the same
```

The scripts build `out/gambit` and run `gambit install`, which copies it to `GAMBIT_BIN_DIR`, `XDG_BIN_HOME` or `~/.local/bin`. They pass their arguments on, such as `--install-dir PATH` or `--no-modify-path`. On Linux and macOS the folder is added to PATH in the settings of your shell; on Windows Gambit says what to do.

To build without installing: `make build`, or `blood build gambit.app.main --release -o out/gambit`.

## Verify

```bash
gambit --version
gambit --help
```
