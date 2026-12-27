---
name: gambit
description: "Answers questions about Gambit CLI itself: what it is, how to use its CLI and interactive TUI, and what its flags, slash commands, keyboard shortcuts, built-in tools, agents, teams, workflows, permission modes, hooks, MCP support, memory, skills, config files, and ACP mode do. Use when a user asks how Gambit works, how to do something in Gambit, or what a Gambit command, flag, feature, config key, or environment variable does."
license: MIT
---

# Gambit CLI

Gambit is an interactive terminal coding agent built with Bun, TypeScript, and OpenTUI. It runs as a TUI, as headless `-p` runs, and as an ACP agent for editors. This skill answers questions about Gambit itself. It ships with the Gambit version you are running. When a detail is not in the reference files, check `gambit --help` or `/help` in the TUI, and say plainly what you could not confirm.

## How to Answer

1. Load the matching reference file from the index below before answering details.
2. Use exact names: `/command`, CLI flag, tool id, config key, env var, file path.
3. Prefer the shortest actionable answer: the command to type, the file to edit, or the flag to pass.
4. State limits plainly: permission rules are guard rails, teams and background jobs live with the process, some pickers are TUI-only.
5. Do not invent flags or commands. When unsure, read the matching reference file, check `gambit --help` or `/help` in the TUI, and say so openly when the answer is not covered.

## Quick Facts

| Thing | Value |
|---|---|
| Binary | `gambit`; `gambit --help`, `gambit --version` |
| Modes | interactive TUI (default), headless `-p <prompt>`, `gambit acp`, `gambit install`, `gambit update` |
| Built-in agents | `default`, `explorer`, `reviewer`, `worker` (custom agents are markdown files) |
| Permission modes | `Normal`, `Plan`, `Auto-accept`, `Accept-edits` (headless flag spells it `acceptEdits`) |
| Interactive default mode | `Auto-accept` in a trusted folder, `Normal` otherwise |
| User data | `~/.gambit` (override with `GAMBIT_DATA_HOME`); config at `~/.gambit/config.json` |
| Project customization | `.gambit/` (agents, commands, prompts, skills, plugins, `hooks.json`, `permissions.json`) and `.agents/skills/`, `.claude/agents/`, `.opencode/plugins/` |
| Memory | typed markdown files in `~/.gambit/memory/` plus generated `MEMORY.md` |
| Undo | `Esc Esc` takes back the last message and Gambit's file edits; `/redo` restores right after |
| Context | auto-compaction at 85% of the model context window; `/compact [focus]` now |
| Slash commands | `/name [args]`; typing `/` opens fuzzy completion, Tab accepts |

## Reference Index

| File | Read when the user asks about |
|---|---|
| `references/cli-and-tui.md` | CLI flags, `install`/`update`, headless mode and output formats, environment variables, provider/model setup, composer prefixes, built-in slash commands, keyboard shortcuts, undo/redo, context, costs, compaction, sessions, sidebar, changes |
| `references/tools-and-agents.md` | Built-in tool ids and behavior, tool aliases, on-demand tools, Plan mode tools, background tasks, delegation (`spawnAgent`, `runAgents`, `sendMessage`), custom agents and `--agent`, `@agent` mentions, teams, workflows, `/swarm`, worktree isolation |
| `references/permissions-and-hooks.md` | Permission modes and what each allows, permission rules (syntax, sources, `/permissions`), trusted folders, hooks (`hooks.json` events, settings, stdin/stdout contract), plugins |
| `references/extensibility.md` | MCP servers and management tools, typed memory, Agent Skills, custom slash commands, prompt templates, project docs and `system.prompt.md`, `config.json` keys, `~/.gambit` runtime data layout |
| `references/acp.md` | `gambit acp`, editor integration (Zed), ACP session config options, advertised slash commands, protocol surface and limitations |

Files referenced by this skill are relative to the `gambit` skill directory. Read them on demand with the `read` tool using the full absolute path (the activation output prints the skill directory).

## Common Corrections

- Built-in slash commands use `/` (for example `/model`, `/resume`, `/themes`, `/connect`, `/diff`, `/sidebar`, `/mcp`). There is no `:` command prefix.
- `/model [query]`, `/resume [query]`, `/themes`, `/connect [provider]`, `/diff`, `/sidebar`, `/mcp`, and `/help` are interactive TUI commands. Outside the TUI, the picker commands report that they are TUI-only; ACP handles `/help`, `/model`, `/clear`, and `/reset` itself and returns guidance for `/connect`, `/resume`, `/themes`, `/mcp`, and `/fork`.
- Interactive mode cycles `Auto-accept -> Normal -> Plan -> Auto-accept` with `Shift+Tab` (or `Alt+M`). `Accept-edits` is only reached with headless `--permission-mode acceptEdits` (calls that would ask are denied); it is not in the interactive cycle.
- Permission rules are checked before the mode, in order `deny`, `ask`, `allow`; `allow` rules never widen Plan mode. Rules are guard rails, not a sandbox.
- A project's hooks, plugins, and repository `allow` rules only count in a trusted folder. With `-p`, pass `--trust` to load them for that run.
- `Esc Esc` with an empty composer rewinds the conversation; with a draft in the composer it clears the draft (saving it to history).
- A skill's `allowed-tools` limits the rest of the turn and delegated agents, but always allows read-only/finish tools such as `activateSkill`, `askUserQuestion`, plan mode tools, and task inspection tools.
