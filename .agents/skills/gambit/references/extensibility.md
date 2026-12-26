# Extensibility: Skills, Commands, Memory, MCP, Config, and Data Layout

Verified against `src/lib/skills.ts`, `src/lib/slash-command/`, `src/lib/promptTemplates.ts`, `src/memory/`, `src/lib/mcp-config.ts`, `src/tools/mcp.ts`, `src/session/user-config.ts`, `src/session/user-data-paths.ts`, `src/lib/projectDocs.ts`, `src/lib/prompt.ts`.

## Where Things Live

User-level (`~/.gambit`, or `$GAMBIT_DATA_HOME`):

| Path | Holds |
|---|---|
| `config.json` | User settings and provider credentials |
| `memory/*.md`, `memory/MEMORY.md` | Typed memories and generated index |
| `hooks.json` | Command hooks for all projects |
| `permission-rules.json` | Your permission rules (`everywhere` and per-project) |
| `trusted-folders.json` | Remembered trusted project roots |
| `mcp-servers.json` | MCP server configuration |
| `model-selection.json` | Selected model, reasoning effort, provider slug |
| `skills/`, `commands/`, `prompts/`, `plugins/`, `agents/` | User-scope skills, slash commands, prompt templates, plugins, custom agents (agent runs are also stored under `agents/<run-id>/`) |
| `conversations/<id>/` | Conversation transcripts (`transcript.jsonl`) and metadata |
| `tasks/` | Task runtime (`tasks.jsonl`, per-task transcripts and output) |
| `plans/` | Plan-mode files (`<slug>.md`) |
| `worktrees/` | Kept agent git worktrees (`<repo>-<id>`) |
| `builtin-skills/<version>/` | Materialized built-in skill files (`gambit`, `gambit-config`) for the `read` tool; older versions are removed |
| `tool-results/`, `usage/`, `permissions/`, `sessions/`, `history.json`, `logs/` | Tool result artifacts, daily usage records, permission request queue, composer histories, logs |

Project-level (`.gambit/` in the workspace, plus cross-client directories):

| Path | Holds |
|---|---|
| `.gambit/agents/*.md`, `.claude/agents/*.md` | Project custom agents |
| `.gambit/skills/`, `.agents/skills/` | Project Agent Skills |
| `.gambit/commands/*.md` | Project slash commands |
| `.gambit/prompts/*.md` | Project prompt templates |
| `.gambit/plugins/`, `.opencode/plugins/` | Project plugins (only in a trusted folder) |
| `.gambit/hooks.json` | Project command hooks (only in a trusted folder) |
| `.gambit/permissions.json` | Repository-shared permission rules (`allow`, `ask`, `deny`) |
| `AGENTS.md` (and fallbacks) | Project doc injected into the system prompt |

Runtime state (conversations, tasks, memory, plans, worktrees) is user-level under `~/.gambit`; project `.gambit/` is customization only.

## Agent Skills

Discovery (precedence order; project shadows user, and both shadow built-in):

1. `./.gambit/skills/<name>/SKILL.md`
2. `./.agents/skills/<name>/SKILL.md` (cross-client convention)
3. `~/.gambit/skills/<name>/SKILL.md`
4. `~/.agents/skills/<name>/SKILL.md`
5. Built-in skills `gambit` and `gambit-config`, embedded in Gambit and available in every folder (also in the compiled binary). Their files are materialized under `$GAMBIT_DATA_HOME/builtin-skills/<version>/` (default `~/.gambit`) so references can be read; copies from older versions are deleted.

Each skill is a directory containing `SKILL.md` with YAML frontmatter and a markdown body; supporting files (references, scripts, assets) live in the directory and are listed on activation.

Frontmatter fields:

| Field | Meaning |
|---|---|
| `name` | Should match the directory name; defaults to it. A mismatch warns and uses the frontmatter name |
| `description` | Required (skipped with a warning when missing); listed in the catalog and tells the model when to use the skill |
| `license`, `compatibility` | Optional metadata; `compatibility` is shown on activation |
| `allowed-tools` | Comma/space-separated tool rules (same syntax as commands/permission rules) limiting the rest of the turn and its delegated agents. `activateSkill`, `askUserQuestion`, plan-mode tools, and task inspection tools are always allowed; an activated skill without a list lifts earlier skill/command layers |

Progressive disclosure:

1. The `activateSkill` tool description lists installed skills as `name (project|user|builtin) - description`, capped by `SKILL_CATALOG_CHAR_BUDGET` (default 8,000 chars; overflow shows `… (N more skills)`). The built-in skills are always installed, so `activateSkill` is always registered. `/help` and slash-command completions show the same `[project]`, `[user]` or `[builtin]` label.
2. `activateSkill({ name })` returns the `SKILL.md` body wrapped in `<skill_content>`, the skill directory path, and a `<skill_resources>` list (excluding `SKILL.md`, hidden files, `.git`, and `node_modules`; up to 100 files and depth 4).
3. The model reads referenced files on demand with `read` using paths relative to the skill directory.

Other entry points:

- `/skill <name> [prompt]` activates the skill and starts a turn with the skill content as hidden context and its `allowed-tools` as the turn limit.
- Custom agents can preload skills with `skills: name1, name2`; their instructions are included when the agent is built (and `allowed-tools` is ignored for preloaded skills).
- `--allowed-tools` on a headless run restricts tools for that run; `--agent` tools and command/skill `allowed-tools` further intersect it.

## Custom Slash Commands

Markdown files in `.gambit/commands/` (project) and `~/.gambit/commands/` (user). Subdirectories create namespaces: `.gambit/commands/frontend/context.md` is `/frontend/context`. A project command shadows a user command with the same plain name.

Frontmatter:

| Field | Meaning |
|---|---|
| `description` | Shown in help/completions; defaults to the first non-empty body line |
| `argument-hint` | Hint text (e.g. `[path]`) |
| `allowed-tools` | Limits the rest of the turn and delegated agents |
| `model` | Shown as `Preferred model · <id>` in the expanded prompt |
| `disable-model-invocation` | `true` makes it user-only (the model's `slashCommand` tool refuses to run it) |

Body substitution and shell directives:

- `$ARGUMENTS` becomes the full argument text; `$1`, `$2`, ... become quoted/whitespace-separated positional arguments. Substitution is literal (one pass).
- A line starting with `!` runs as a shell directive; inline `` !`command` `` also works. Shell directives run before the prompt is sent, and their output is inserted into the expanded command.
- Shell directives are extracted and shown in the permission prompt before running; directive-free commands need no extra permission. Plan mode denies commands with shell directives.
- On expansion, plugin `command.execute.before`/`command.execute.after` hooks run, and the expanded content becomes a normal model turn (it can also be invoked by the model through the `slashCommand` tool).

## Prompt Templates

Markdown files in `.gambit/prompts/*.md` (project) and `~/.gambit/prompts/*.md` (user); project templates shadow user templates with the same name. Optional frontmatter `description` is shown by `/help`.

Invoke with `@name arguments`. Placeholders: `{{ARGUMENTS}}` or `{{arguments}}` for the full argument string, `{{1}}`, `{{2}}`, ... for positional arguments, and `{{name}}` for `key=value` named arguments (case-insensitive key). Substitution is a single pass.

## Typed Memory

- Stored as one markdown file per memory in `~/.gambit/memory/`, with frontmatter `name`, `description`, `type`, `updated`, and optional `project`; `MEMORY.md` is a generated index. Files can be edited or written by hand; missing fields are derived (type defaults to `feedback`).
- Types: `user` (who the user is) and `feedback` (how they want work done) apply in every project; `project` (goals, constraints, decisions) and `reference` (where to find things) apply only in the git repository (project root) where saved. Names are unique per project.
- Create/update/delete: the model uses `writeMemory` / `deleteMemory`; the user can use `# <note>` (saved as a `feedback` memory named from its first ~6 words) or `/memory` to list and `/memory forget <name>` to remove.
- Prompt behavior: every turn lists saved memories that apply (`## Saved memories`) within a 16,000-character budget. `user` and `feedback` memories are included in full while they fit; `project`/`reference` entries are one line each, marked `(more in file)` when longer so the model can read the file. `user`/`feedback` are treated as standing instructions. Changes apply on the next turn.
- For rules everyone on a repository should follow, use `AGENTS.md` instead of memory.

## MCP (Model Context Protocol)

Gambit is an MCP **client** (no server mode).

- Config: `~/.gambit/mcp-servers.json` (respects `GAMBIT_DATA_HOME`). Headless `--mcp-config <path>` points at a different file.
- Shape: `{ "servers": { "<name>": { "name", "type": "stdio" | "streamable-http", "command", "args", "cwd", "url", "env", "auth", "enabled" } } }`. `auth` supports `bearerToken`, `apiKey` + `headerName` (default `X-API-Key` when `headerName` is absent), and `customHeaders`. Unknown fields are preserved.
- Transports: `stdio` (spawns `command` with `args`, `cwd`, `env`; process lifetime follows the session) and `streamable-http` (`url` plus static auth headers). HTTP+SSE is not supported.
- Protocol: implements MCP revision 2026-07-28 on the MCP client SDK with automatic fallback to the legacy initialize handshake; supports the Tasks extension (Beta), list-change subscriptions, structured content validation against `outputSchema`, annotations (display only, never bypassing permissions), and cancellation via abort signal. Does not declare elicitation, sampling, or roots client capabilities.
- Discovered tools are named `mcp__<server>__<tool>`. Management tools: `list-mcp-servers`, `add-mcp-server`, `remove-mcp-server`, `toggle-mcp-server`, `list-mcp-tools`, `call-mcp-tool`, `list-mcp-resources`, `read-mcp-resource`, `list-mcp-resource-templates`, `list-mcp-prompts`, `get-mcp-prompt`. The `/mcp` overlay in the TUI lists configured servers (read-only); manage them with the tools above or edit the file.
- On-demand loading: management tools and team tools are always on-demand. All `mcp__` tools also load on demand when their definitions exceed `GAMBIT_MAX_DIRECT_MCP_TOKENS` (default 2,000 tokens; `0` = always on demand). The model sees tool names and uses `findTools` / `useTool`; `/context` shows what is left out.
- Agents: `default`, `worker`, and custom agents without a `tools` list get all connected MCP tools; an agent with a `tools` list gets only named MCP tools (`mcp__github`, `mcp__github__create_issue`); `disallowedTools` removes them; `explorer` never gets MCP tools. Adding/removing/toggling servers and reading resources/prompts are conversation-only. A worktree agent's MCP servers still see the original folder.
- Permission rules and hooks see the real tool (`mcp__github__create_issue`) and the server's annotations never suppress a permission check.

## Project Docs and System Prompt

- `AGENTS.md` is discovered from the git root down to the workspace directory (other fallback filenames only when `PROJECT_DOC_FALLBACK_FILENAMES` lists them; AGENTS.md is always tried first). Its contents are appended to the system prompt up to `PROJECT_DOC_MAX_BYTES` (default 64,000).
- A workspace `system.prompt.md` appends instructions to the built-in prompt by default; frontmatter `mode: replace` replaces the built-in prompt entirely.
- Headless `--system-prompt` replaces the prompt; `--append-system-prompt` and `--append-system-prompt-file` append to it (and disable the "next steps" prompt fragment when a replacement is used).
- The workspace environment context (cwd, platform, git status snapshot) and the memory policy prompt are added automatically.

## `config.json` and Credentials

See the quick-view table in `cli-and-tui.md` for all keys and defaults. Provider credentials are stored under `providers.<providerId>` as `{ apiKey, baseURL }` (plus OAuth fields `accessToken`, `refreshToken`, `expiresAt`, `accountId` for ChatGPT). Environment variables (`OPENROUTER_API_KEY`, etc.) are fallbacks: a credential saved via `/connect` wins, and env is used when nothing is stored for that provider. The config file is written with mode 0600; a legacy `openRouterApiKey` key is dropped on save.
