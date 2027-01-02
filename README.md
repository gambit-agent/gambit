# Gambit CLI

> An agent harness for the terminal, written in Blood. [Guides](https://gambit-docs.vercel.app)

<img width="1760" alt="Gambit in a terminal: the start screen, a question and its answer, the model list and /context" src="docs/images/demo.webp" />

[![Blood](https://img.shields.io/badge/Blood-0.0.30-8a0303?labelColor=14151a)](https://github.com/anomalyco/blood)
[![License](https://img.shields.io/github/license/gambit-agent/gambit?labelColor=14151a)](LICENSE)
[![Release](https://img.shields.io/github/v/release/gambit-agent/gambit?labelColor=14151a)](https://github.com/gambit-agent/gambit/releases/latest)
![Linux, macOS and Windows](https://img.shields.io/badge/runs%20on-Linux%20%7C%20macOS%20%7C%20Windows-14151a?labelColor=14151a)

Gambit reads and edits your code, runs commands, and hands work to other agents, with the model you choose. It is one program of less than 20 MB.

- **Any model.** OpenRouter, OpenAI, Anthropic, ChatGPT Plus/Pro, Z.AI Coding Plan, Amazon Bedrock, any OpenAI-compatible server you name, or your own computer with LM Studio or Ollama.
- **Many agents.** Start one on the side, a team that shares a list of tasks, or one for each of up to 1,000 files. You can go on talking to Gambit meanwhile.
- **You decide what it may do.** From asking about everything to asking about nothing, with rules for single commands and files. A second model can judge the doubtful calls first, and on Linux a sandbox can confine commands to your project.
- **Undo that includes files.** `Esc Esc` takes back your last message and what Gambit changed because of it.
- **Reviews that check themselves.** In `/review`, fresh agents look for problems, and others try to refute what they found.
- **Costs in view.** See what every conversation, agent and model has cost, and set a limit.
- **Yours to shape.** Agents, commands and skills are Markdown files. Plugins are Lua, and hooks, rules and MCP servers are JSON. `/import` brings what you have from Claude Code.
- **Not only a terminal UI.** Use it in scripts with `gambit -p`, in editors over ACP, or on pull requests in GitHub Actions.

## Swarms

```
/swarm poke holes in the security of this application
```

The agent you talk to becomes the lead. It plans the job, decides how the parts fit together, and starts as many specialists as it needs. They share a list of tasks, write to each other, and call in more agents for what they find. Agents that built none of it check the result.

On a small invoice app this took 23 agents, 18 minutes and $0.64, and ended in a report with 16 findings, after others had tried to refute them. There is no limit to the number of agents: your computer decides how many work at the same time. A swarm costs as much as all its agents, so set a limit first, for example `/cost limit 5`. [How swarms work](docs/agents.md#swarms).

## Install

Linux, macOS and WSL:

```bash
curl -fsSL https://raw.githubusercontent.com/gambit-agent/gambit/main/install | bash
```

Windows PowerShell:

```powershell
irm https://raw.githubusercontent.com/gambit-agent/gambit/main/install.ps1 | iex
```

Homebrew, on macOS and Linux:

```bash
brew install gambit-agent/tap/gambit-agent
```

Scoop, on Windows:

```powershell
scoop bucket add gambit https://github.com/gambit-agent/scoop-bucket
scoop install gambit/gambit
```

The first two get the program for your system (x64 or arm64; on Windows x64, on macOS from version 15), check its SHA256 and put it in `~/.local/bin`. [INSTALL.md](INSTALL.md) has the other options, updating, and building from source. On Windows, Gambit runs commands in Git Bash, so [Git](https://git-scm.com/downloads/win) has to be installed. On x64, the processor needs AVX2, which most have since about 2015.

## Start

```bash
cd your-project
gambit
```

1. `/connect` adds a provider. Keys in variables such as `OPENROUTER_API_KEY` work, too.
2. `/model` picks a model.
3. Say what you want done. `@` mentions a file or an agent, `!` runs a command yourself, and `/` lists all commands.

| Try | To |
|---|---|
| `Shift+Tab` | Change how much Gambit may do without asking. Plan mode only looks around and hands you a plan |
| `Esc`, `Esc Esc` | Stop; undo the last message with its file changes |
| `/review` | Have your changes checked before you commit |
| `/goal make all tests pass` | Keep working until it is done |
| `/swarm`, `/team`, `/workflow` | Have several agents work |
| `/loop 10m check the build` | Repeat something |
| `/side what does this function do?` | Ask beside the conversation, while Gambit works on |
| `/recap`, `/export` | See where things stand; write the conversation to a file |
| `Ctrl+G`, `Ctrl+B` | See what changed, and what is running |
| `gambit -c`, `gambit -r` | Go on with the last conversation, or pick one |

Without the terminal UI:

```bash
gambit -p "Find out why the build fails and fix it" --max-cost 0.50
gambit -p "Write a commit message for what is staged" --permission-mode Plan
```

## What Gambit may do

**In a folder you trust, Gambit starts in Auto mode: it edits files and runs commands without asking.** It asks whether you trust a folder when you first open it. If you say no, it starts in Normal mode and asks first. `gambit -p` also runs in Auto unless you pass `--permission-mode`.

Rules allow, ask about or forbid single commands, files, sites and tools in every mode, such as `/permissions deny Bash(git push:*) everywhere`. They are guard rails: a script can still do what a rule forbids typing. More in [Permissions](docs/permissions.md).

Keys that Gambit knows, such as those in your `.env` files, are [hidden from the model](docs/permissions.md#hidden-keys).

Two more things are off until you turn them on:

- [Auto-review](docs/permissions.md#auto-review) is for the modes that ask. A model looks at each call first, so that only the doubtful ones reach you: `/auto-review on`.
- [The sandbox](docs/sandbox.md) lets commands write only in your project and in temporary folders, and keeps them off the network: `"sandbox": true` in `~/.gambit/config.json`. It is for Linux and WSL, hardly tested on macOS, and there is none for Windows.

For code you do not trust, use a container or a separate account.

## Guides

| Guide | About |
|---|---|
| [Using Gambit](docs/guide.md) | Commands, keys, side conversations, undo, loops, memory, costs, images, tools |
| [Permissions](docs/permissions.md) | Modes, rules, auto-review, hidden keys, trusted folders |
| [Sandbox](docs/sandbox.md) | Confining what commands can do |
| [Agents, teams and workflows](docs/agents.md) | Everything with more than one agent, and agents of your own |
| [Reviewing changes](docs/review.md) | `/review`, and what its findings mean |
| [Agent Skills](docs/skills.md) | Instructions the model loads when it needs them |
| [Hooks](docs/hooks.md) | Your own commands before and after what Gambit does |
| [Plugins](docs/plugins.md) | Tools, commands and reactions of your own, in Lua |
| [MCP](docs/mcp.md) | Connecting servers with more tools, and signing in to them |
| [Language servers](docs/lsp.md) | Errors after a change, and finding code by meaning |
| [Scripts and CI](docs/headless.md) | `gambit -p` and its options |
| [Reviewing pull requests](docs/pull-request-reviews.md) | The GitHub Actions workflow |
| [Editors](docs/acp.md) | `gambit acp` for Zed, T3 Code and others |
| [Moving from Claude Code](docs/import.md) | What `/import` brings along |
| [Themes](docs/themes.md) | All 14, with a picture of each |
| [Configuration](docs/configuration.md) | Providers, models, settings, variables, where files are |

You can also ask Gambit. It knows its own manual: "how do I stop you from pushing?"

## Good to know

- Version 0.27 is a rewrite of the TypeScript version, 0.25. `gambit update` brings you from there to here. Conversations, settings, rules and memories in `~/.gambit` go on working. Plugins and workflow scripts in JavaScript do not: both are Lua now. The [changelog](CHANGELOG.md) lists everything.
- Blood is a young language, and nobody has audited its encryption code, which protects your API keys on their way to the provider.
- New and little tried: the sandbox on macOS, Ollama, Amazon Bedrock and [custom providers](docs/configuration.md#custom-provider), and [sharp images](docs/guide.md#images). Tell us [how they work for you](https://github.com/gambit-agent/gambit/issues).

## Development

You need [Blood](https://github.com/anomalyco/blood) 0.0.30.

```bash
blood run gambit.app.main          # run from source
blood test gambit.review           # tests of one package
make check                         # types, lint and all tests
make build                         # out/gambit
```

[Architecture](docs/architecture.md) describes the packages and how a turn runs. [CONTRIBUTING.md](CONTRIBUTING.md) says what a pull request needs and how a release is made.

## License

[MIT](LICENSE)
