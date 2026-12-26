---
name: gambit-config
description: Use when the user asks to inspect, explain, change, fix, or reset Gambit's own settings or configuration - model or reasoning effort, spending limit, theme, thinking traces, sidebar, animations, next steps, compaction model, permission rules, hooks, MCP servers, custom agents, slash commands, prompt templates, Agent Skills, memory, trusted folders, or provider credentials and API keys. Includes exact file locations, schemas, defaults, restart requirements, a safe read-modify-write workflow, and secret masking.
license: MIT
compatibility: Gambit CLI settings, data paths, permissions, hooks, MCP servers, agents, commands, and skills.
---

# Gambit Config

Use this skill whenever the user wants to inspect or change how Gambit itself behaves. The locations, keys, defaults, and behavior here ship with the Gambit version you are running. When a detail is not covered, check `gambit --help` or `/help` in the TUI, and say so plainly.

**Data home:** `$GAMBIT_DATA_HOME` when set (resolved to an absolute path), otherwise `~/.gambit` (`%USERPROFILE%\.gambit` on Windows). All user-level config and data live there. There is **no project-level `config.json`**.

## Rules

1. **Read before write.** Read the existing file before changing it. Never overwrite a config file from memory or with a whole-file write; use a targeted edit or a read-modify-write script that preserves unknown keys and unrelated fields.
2. **Prefer built-in UI and slash commands** when they exist (see the map). They apply changes live, write the right file, and keep formats valid:
   - `/permissions [allow|ask|deny <rule> [everywhere]|remove <rule>]` - permission rules
   - `/cost limit <amount> [everywhere]` / `/cost limit off [everywhere]` - spending limit
   - `/connect [provider]` - provider credentials (TUI)
   - `/model` - model picker (TUI); ACP accepts `/model <model-id>`
   - `/themes`, `/sidebar` - theme, sidebar
   - `/memory`, `/memory forget <name>` - memories; `# <note>` saves one
   - `/mcp` - list MCP servers (read-only overlay; change with the MCP tools)
   - `/agents`, `/hooks`, `/skill <name> [prompt]` - inspect agents, hooks, skills
3. **Never print secrets.** Mask API keys, bearer/API tokens, OAuth tokens, custom headers, and secret-looking `env` values (see Secrets).
4. **Back up and validate.** Copy the file aside or show a diff; validate JSON before finishing; do not edit a shared `.gambit/permissions.json` or `.gambit/hooks.json` casually.
5. **Say whether a restart is needed.** Most `config.json` keys are read only at startup; hooks, trust, and provider credentials are startup-only unless changed through the app's own commands.
6. **Respect scope and trust.** Project hooks, project plugins, and project `allow` rules count only in a trusted folder. Project scope means the current workspace: `.gambit/` is Gambit-specific, while `.agents/skills/` is the cross-client convention for skills shared through a repository.

## Quick Map

| Setting | File / location | Timing | Preferred way |
|---|---|---|---|
| Global settings (theme, thinking, sidebar, animations, nextSteps, spending limit, compaction model, max depth, providers) | `$GAMBIT_DATA_HOME/config.json` | Startup; exceptions below | Edit JSON carefully; use slash commands for theme/sidebar/limit/connect |
| Model and reasoning effort | `$GAMBIT_DATA_HOME/model-selection.json` | Next launch (or next session in ACP) | `/model` picker in TUI; `/model <id>` in ACP |
| Provider credentials | `config.json` `providers` | Startup for manual edits; `/connect` applies live | `/connect [provider]`, or env vars |
| Permission rules | `$GAMBIT_DATA_HOME/permission-rules.json`; project `<project root>/.gambit/permissions.json` | Live (re-read per tool call) | `/permissions`; manual edit for project rules |
| Trusted folders | `$GAMBIT_DATA_HOME/trusted-folders.json` | Startup | First-run prompt (Y/N) or `-p --trust` (one run only) |
| Hooks and plugins | `$GAMBIT_DATA_HOME/hooks.json`; `<workspace root>/.gambit/hooks.json`; `.gambit/plugins`, `.opencode/plugins`, `$GAMBIT_DATA_HOME/plugins` | Startup | Edit `hooks.json`; `/hooks` lists them |
| MCP servers | `$GAMBIT_DATA_HOME/mcp-servers.json` | Read on access; cached clients may need restart | `add-mcp-server` / `remove-mcp-server` / `toggle-mcp-server` tools |
| Custom agents | `.gambit/agents/*.md`, `.claude/agents/*.md`, `~/.gambit/agents/*.md`, `~/.claude/agents/*.md` | Rescanned (5s cache; `/agents` refreshes) | Add/edit markdown; `/agents`; `--agent <name>` |
| Slash commands | `<workspace>/.gambit/commands/**/*.md`, `$GAMBIT_DATA_HOME/commands/**/*.md` | Fresh on execute; 5s listing cache | Add/edit markdown; `/help` |
| Prompt templates | `<workspace>/.gambit/prompts/*.md`, `$GAMBIT_DATA_HOME/prompts/*.md` | Live | Add/edit markdown; invoke with `@name` |
| Skills | `.gambit/skills/<name>/SKILL.md`, `.agents/skills/<name>/SKILL.md`, `~/.gambit/skills/`, `~/.agents/skills/`; built-ins `gambit` and `gambit-config` are materialized under `$GAMBIT_DATA_HOME/builtin-skills/<version>/` (project/user same name wins) | Fresh on activation; 5s catalog cache | Add/edit `SKILL.md`; `/skill <name>` |
| Memory | `$GAMBIT_DATA_HOME/memory/*.md` + `MEMORY.md` | Next turn (live) | `/memory`, `/memory forget`, `# note`, `writeMemory` tool |

## Safe Edit Workflow

1. **Resolve the path.** Check whether `GAMBIT_DATA_HOME` is set (for user-level files) and whether the target is a user file, a project file, or a cross-client `.agents/` file. See `references/data-paths.md`.
2. **Choose the live route if one exists.** Slash commands and TUI overlays update both disk and the running process. Manual file edits generally need a restart.
3. **Read the current file.** Use the `read` tool. If it does not exist, confirm the defaults from the relevant reference before creating it. For JSON, check it parses; on invalid JSON `config.json` is treated as empty (all defaults), and invalid `mcp-servers.json` disables every server with a warning.
4. **Back up.** For user config files, copy to `*.bak` (or rely on version control for project files). For project files, check `git status` and remember shared files are committed.
5. **Edit minimally.** Change only the requested key/rule/entry. Prefer a targeted edit; for computed JSON changes, parse, modify the exact key, and serialize with 2-space indentation and a trailing newline (what Gambit writes). Keep unknown keys; do not touch secret values unless asked; do not reorder or reformat unrelated content.
6. **Validate.** Parse the JSON to confirm it is valid. Check enum values (theme id, provider id, hook event name, rule action, MCP transport type) and required fields against the reference. For hooks, confirm the event name, matcher, and handler are valid.
7. **Report.** State the exact file changed, what changed, whether a restart is required, and how to verify (`/hooks`, `/agents`, `/permissions`, `/memory`, `/mcp`, `/cost`, or restart). A restart is the only way a startup-only value reaches the running process.

If Gambit is currently running and could write the same file (for example `config.json` after `/connect`, `/themes`, `/sidebar`, or an "always allow" rule), prefer the slash command or edit after exiting; a concurrent Gambit write could overwrite a manual change.

## Secrets

- Never echo values of `providers.*.apiKey`, `accessToken`, `refreshToken`, MCP `auth.bearerToken` / `auth.apiKey` / `auth.customHeaders`, or `env` entries that look secret. Report `(set)` or a masked tail (for example `sk-...abcd`).
- Do not put keys on shell command lines (they leak into history and process lists). Prefer `/connect` in the TUI, environment variables, or ask the user to type the key themselves.
- Do not commit secrets; keep `.env` out of version control. If a secret was exposed in your output, tell the user to rotate it.

## Restart vs Live

- **Startup only for manual edits:** all `config.json` keys except `compactionModel`; `model-selection.json` (read at launch/session start); `trusted-folders.json`; `hooks.json` files; plugins; provider credentials written by hand; `GAMBIT_*` environment variables.
- **Live through the app:** `/themes` (applies and saves), `/sidebar` (saves), `/cost limit ... everywhere` (saves and updates), `/connect` (saves and primes credentials), `/permissions` (rules are re-read per tool call), memory (next turn), skills/commands/agents (fresh scan on use or within 5s), `compactionModel` (read at each compaction).
- **Session-only (not persisted):** permission mode (Normal / Plan / Auto-accept / Accept-edits) and the TUI thinking-trace toggle. `showThinking` in `config.json` sets the starting value.

## References

Read only what the request needs:

| File | Contents |
|---|---|
| `references/config-json.md` | `config.json` keys/defaults/aliases, providers, env vars, `model-selection.json` |
| `references/data-paths.md` | `GAMBIT_DATA_HOME`, user and project directory layout, project-root rules |
| `references/permissions-and-trust.md` | Rule files, rule syntax, precedence, permission modes, `trusted-folders.json` |
| `references/hooks.md` | `hooks.json` schema, all events/matchers, exit codes/JSON output, plugins |
| `references/mcp.md` | `mcp-servers.json` schema, auth, MCP tools, live behavior |
| `references/agents.md` | Custom agent frontmatter, directories/precedence, built-ins, tool names |
| `references/commands-and-skills.md` | Slash command frontmatter, prompt templates, `SKILL.md` format and discovery |
| `references/memory.md` | Memory file frontmatter/types, `MEMORY.md`, save/forget behavior |
