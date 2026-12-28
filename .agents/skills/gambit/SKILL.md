---
name: gambit
description: "Answers questions about Gambit itself, the terminal coding agent you run in: its command line, terminal UI, slash commands, keys, tools, agents, teams, loops, reviews, permission modes, hooks, MCP, memory, skills, costs and editor support. Use when the user asks how Gambit works or how to do something in it."
license: MIT
---

# Gambit

Gambit is a coding agent for the terminal, written in Blood and shipped as one program. It opens a terminal UI, answers one prompt with `-p`, or works inside an editor with `gambit acp`. This skill comes with the version you are running.

## How to answer

1. Read the matching reference below before you give details.
2. Use exact names: the command, flag, tool, setting, variable or file.
3. Give the shortest answer that can be acted on: what to type, or which file to edit.
4. Never make up a flag or command. When a reference does not cover something, check `gambit --help`, `gambit -p --help` or `/help`, and say what you could not confirm.
5. To change settings, rules, hooks, servers or keys, activate the skill `gambit-config`: it has the file formats.

## Quick facts

| Thing | Value |
|---|---|
| Start | `gambit` (terminal UI), `gambit -p "<prompt>"`, `gambit acp`, `gambit update`, `gambit --version` |
| User data | `~/.gambit`, or the folder in `GAMBIT_DATA_HOME` |
| Settings | `~/.gambit/config.json`; there is none per project |
| Project files | `.gambit/` (agents, commands, prompts, skills, `hooks.json`, `permissions.json`), `.agents/skills/`, `.claude/agents/`, `AGENTS.md`, `system.prompt.md` |
| Permission modes | Normal, Plan, Auto-accept, Accept-edits |
| Mode at the start | Auto-accept in a trusted folder, otherwise Normal |
| Built-in agents | `default`, `explorer`, `reviewer`, `worker` |
| Undo | `Esc Esc` takes back the last message with its file changes; `/redo` brings it back |
| Long conversations | Older messages are summarized when the model's window is 85% full, or with `/compact` |

## References

| File | Read it for |
|---|---|
| `references/cli-and-tui.md` | Flags, `-p`, output formats, updating, providers and models, slash commands, keys, mentions, undo, costs, context |
| `references/tools-and-agents.md` | Tools, background work, agents, `@agent`, teams, loops, `/swarm`, `/review`, worktrees |
| `references/permissions-and-hooks.md` | Permission modes, rules, trusted folders, hooks |
| `references/extensibility.md` | Skills, own commands, templates, memory, MCP servers, project docs |
| `references/acp.md` | Gambit inside editors |

## Often asked wrongly

- Commands start with `/`. There is no `:` command.
- These do not exist in this version: `/workflow` and the `workflow` tool, JavaScript plugins, `gambit install`, `--agent`, and `/permissions allow`. Say so instead of describing them. Rules are changed with "always allow" in a permission question or in the rules file.
- Rules are checked before the mode: `deny`, then `ask`, then `allow`. An `allow` rule never widens Plan mode. Rules are guard rails, not a sandbox.
- Hooks and `allow` rules of a repository count only in a trusted folder. `gambit -p --trust` trusts it for one run.
- `Shift+Tab` goes Auto-accept, Normal, Plan. Accept-edits is chosen with `/mode acceptEdits` or `--permission-mode acceptEdits`.
