# Security policy

## Reporting a vulnerability
Please do not open a public issue. Use [private vulnerability reporting](https://github.com/gambit-agent/Gambit/security/advisories/new) and include your Gambit version, your system, and steps to reproduce. Leave out real API keys.

## Supported versions
Fixes go into the latest release. Run `gambit update` to get it.

## Good to know
- Permission rules are guard rails, not a sandbox: a script can do what a rule forbids typing. The optional [sandbox](docs/sandbox.md) limits where commands of the model write and whether they use the network. It is off by default, works on Linux, has hardly been tested on macOS, and does not exist for Windows. Commands in it can still read your files. For code you do not trust, use a container or a separate account.
- A `.env` file in a folder cannot decide where your keys go or where your settings are; see [Configuration](docs/configuration.md#environment-variables).
- Nobody has audited Blood's encryption code, which protects API keys on their way to the provider.
