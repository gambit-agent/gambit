---
name: gambit-config
description: "Changes, explains or repairs Gambit's own setup: model, models for reviewers and other agents, theme, spending limit, sidebar, permission rules, trusted folders, hooks, MCP servers, own agents, slash commands, prompt templates, skills, memory, and provider keys. Use when the user wants to inspect or change any of these. Has file locations, formats, defaults, and how to edit safely."
license: MIT
---

# Gambit's settings

User files are in `$GAMBIT_DATA_HOME` when that is set, otherwise in `~/.gambit` (`%USERPROFILE%\.gambit` on Windows). Below, `~/.gambit` means that folder. There is no `config.json` per project.

## Rules

1. **Read before you write.** Change only what was asked for, and keep everything else in the file, unknown entries included.
2. **Prefer what Gambit offers** (see the table): it writes the right file and applies at once.
3. **Never show secrets.** That means `providers` in `config.json`, `auth` and `env` of MCP servers, and `.env`. Say `(set)` instead. Do not put keys into commands. Let the user type them into `/connect`. Keys that Gambit knows are shown to you as `[hidden: NAME]`; never write such a mark into a file with a script.
4. **Check JSON after editing.** A broken `config.json` counts as empty. A broken rules file makes Gambit ask about every call.
5. **Do not loosen permissions, trust or hooks unless the user asked for exactly that.** Files in the repository are shared with everyone who works on it.
6. **Say what you changed**, whether Gambit has to be restarted, and how to check it.

## Where things are

| What | File | Applies | Easier way |
|---|---|---|---|
| Every setting in one dialog | `config.json` | See the rows below | `/settings`, `/settings <name> <value>` |
| Models for reviewers, explorers, workers and other agents | `config.json`, `agentModels` | With the next message | `/settings reviewer <model> <effort>` |
| Theme, sidebar | `~/.gambit/config.json` | After a restart | `/themes`, `/sidebar` |
| Spending limit for all conversations | `config.json`, `spendingLimit` | At once | `/cost limit <amount> everywhere` |
| Model for summaries, when to summarize, keeping Claude's cache | `config.json` | With the next message | `/settings` |
| Window of a model | `config.json`, `models` | With the next message | `/context` shows which one counts |
| Thinking, next steps, sandbox, images | `config.json` | After a restart | `/settings` |
| Notifications | `config.json`, `notifications` | At once with the command, otherwise after a restart | `/settings notifications desktop\|bell\|off` |
| Recording requests | `config.json`, `trace` | With the next message | `/settings trace on\|off`, or `GAMBIT_TRACE=1` for one run |
| Auto-review | `config.json`, `autoReview` | At once with the command | `/auto-review on\|off` |
| Provider keys | `config.json`, `providers` | At once | `/connect [provider]` |
| Model, how hard it thinks, host | `~/.gambit/model-selection.json` | After a restart | `/model` |
| Permission rules | `~/.gambit/permission-rules.json`, `.gambit/permissions.json` | With the next call | `/permissions allow\|ask\|deny <rule> [everywhere]`, `/permissions remove <rule>` |
| Trusted folders | `~/.gambit/trusted-folders.json` | After a restart | The question when a folder is opened |
| Hooks | `~/.gambit/hooks.json`, `.gambit/hooks.json` | After a restart | `/hooks` shows them |
| Plugins | `~/.gambit/plugins/*.lua`, `.gambit/plugins/*.lua` | After a restart | `/plugins` shows them |
| MCP servers | `~/.gambit/mcp-servers.json` | With the next message | The tools `add-mcp-server`, `remove-mcp-server`, `toggle-mcp-server` |
| Language servers | `~/.gambit/lsp-servers.json`: `{"servers": {"php": {"command": "intelephense", "args": ["--stdio"], "extensions": [".php"], "rootFiles": ["composer.json"]}, "rust": {"enabled": false}}}` | After a restart | `/lsp` shows them |
| Own agents | `.gambit/agents/`, `~/.gambit/agents/` | With the next use | `/agents` shows them |
| Slash commands, templates | `.gambit/commands/`, `.gambit/prompts/`, and the same in `~/.gambit/` | With the next use | |
| All of this from Claude Code | | | `/import` |
| Skills | `.agents/skills/`, `.gambit/skills/`, `~/.gambit/skills/` | With the next use | |
| Memories | `~/.gambit/memory/` | With the next message | `# <note>`, `/memory forget <name>` |

The permission mode is not saved; a session starts in Auto-accept when the folder is trusted, otherwise in Normal.

## How to edit

1. Find out whether `GAMBIT_DATA_HOME` is set, and whether the file belongs to the user or to the repository.
2. Read the file and the matching reference. A missing file means defaults; create it with only what is needed.
3. Copy a user file aside before a larger change.
4. Make the smallest edit, then parse the file to see that it is still valid.
5. While Gambit runs it can write the same file, for example after `/themes` or `/connect`. Use the command where there is one.

Files in `~/.gambit` are outside the workspace, where `edit` and `write` do not reach, and those with keys, such as `config.json` and `mcp-servers.json`, are not shown by `read` either. Use `bash` with a small script that reads, changes and writes the JSON.

## References

| File | Content |
|---|---|
| `references/config-json.md` | `config.json`, providers, `model-selection.json`, environment variables |
| `references/data-paths.md` | Every file and folder, and which folder counts as the project |
| `references/permissions-and-trust.md` | Rules in detail, modes, trust |
| `references/hooks.md` | Format, events, what a hook gets and answers |
| `references/mcp.md` | Servers, keys, tools |
| `references/agents.md` | Own agents |
| `references/commands-and-skills.md` | Slash commands, templates, skills |
| `references/memory.md` | Memory files |
