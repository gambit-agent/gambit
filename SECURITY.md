# Security policy

## Reporting a vulnerability
Please do not open a public issue. Use [private vulnerability reporting](https://github.com/gambit-agent/Gambit/security/advisories/new) and include your Gambit version, your system, and steps to reproduce. Leave out real API keys.

## Supported versions
Fixes go into the latest release. Run `gambit update` to get it.

## Good to know
- Permission rules are guard rails, not a sandbox. The optional [command sandbox](docs/sandbox.md) confines commands the model starts with `bash` on Linux (bubblewrap) and macOS (`sandbox-exec`); it is off by default, and there is no sandbox on Windows. For code you do not trust, use a container or a separate account.
- Nobody has audited Blood's encryption code, which protects API keys on their way to the provider.
