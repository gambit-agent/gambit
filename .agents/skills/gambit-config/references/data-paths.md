# Data Paths and Scopes

Verified against `src/session/user-data-paths.ts`, `src/session/session-paths.ts`, `src/session/conversation-paths.ts`, `src/memory/memory-paths.ts`, `src/permissions/*`, `src/hooks/*`, `src/agents/*`, `src/lib/*`, `src/session/migrate-project-data.ts`, `src/config.ts`.

## User data home

`getUserGambitDirectory()` resolves to:

1. `GAMBIT_DATA_HOME` if set and non-empty (trimmed, resolved to an absolute path; a relative value resolves against the current directory), otherwise
2. `path.join(homedir(), '.gambit')` - `~/.gambit` (`%USERPROFILE%\.gambit` on Windows).

Everything user-level is **flat under this one directory**, not namespaced per workspace. Creating, moving, or deleting config files with a script should compute the path from `GAMBIT_DATA_HOME` when set instead of hard-coding `~/.gambit`.

## User-level layout (default `~/.gambit/`, or `$GAMBIT_DATA_HOME/`)

```
config.json                 global user settings (see references/config-json.md)
model-selection.json        last chosen model/effort/provider slug
mcp-servers.json            MCP server definitions
permission-rules.json       user permission rules (everywhere + per-project)
trusted-folders.json        trusted project roots
hooks.json                  user command hooks
plugins/                    user hook plugins (*.js, *.mjs, *.ts)
skills/<name>/SKILL.md      user skills
builtin-skills/<version>/   materialized built-in skills (gambit, gambit-config) for `read`
agents/<name>.md            user custom agents (also stores <runId>/ run dirs)
commands/**/*.md            user slash commands (subfolders = namespaces)
prompts/*.md                user prompt templates
memory/*.md + MEMORY.md     saved memories and generated index
conversations/<id>/         transcripts, usage.jsonl, metadata
plans/<slug>.md             session plan files
tasks/<id>/...              background task state/output/transcripts
permissions/requests.jsonl  permission request queue
usage/YYYY-MM-DD.jsonl      daily usage records (all conversations)
logs/                       runtime warning logs
sessions/, history.json     interactive input history
tool-results/, worktrees/   tool artifacts and delegated-agent worktrees
workboard/                  work-item store (placeholder)
```

`GAMBIT_DATA_HOME` moves **all** of the above, including `config.json`, `model-selection.json`, `memory/`, `skills/`, `commands/`, `prompts/`, `plugins/`, and `builtin-skills/`.

Two compatibility directories stay in the OS home directory and are **not** moved by `GAMBIT_DATA_HOME`: `~/.agents/skills/` (user skills) and `~/.claude/agents/` (user custom agents).

## Workspace and project layout

The workspace root is `WORKSPACE_ROOT` if set, otherwise the current directory (`process.cwd()`). Project customization files are discovered relative to the workspace root:

```
<workspace>/.gambit/agents/*.md        custom agents (project, highest precedence)
<workspace>/.claude/agents/*.md        custom agents (project, Claude-compatible)
<workspace>/.gambit/commands/**/*.md   project slash commands
<workspace>/.gambit/skills/<name>/SKILL.md
<workspace>/.gambit/prompts/*.md       prompt templates (@name)
<workspace>/.gambit/plugins/*.{js,mjs,ts}
<workspace>/.opencode/plugins/*.{js,mjs,ts}
<workspace>/.gambit/hooks.json         project command hooks
<workspace>/.gambit/permissions.json   project-shared permission rules
<workspace>/.agents/skills/<name>/SKILL.md   project skills (cross-client, committed)
```

- The repository's `.gitignore` ignores `.gambit`; `.agents/skills/` is committed and is the right place for project skills that should be shared. `.claude/agents` and `.opencode/plugins` are compatibility paths.
- Project hooks and project plugins load only when the workspace is trusted (`references/permissions-and-trust.md`).
- There is no `.gambit/config.json` and no project `mcp-servers.json`; those are user-level.

## Workspace root vs project root

Two related roots are used:

- **Workspace root** (`workspaceRoot`, env `WORKSPACE_ROOT` or cwd): used for the `hooks.json` project path, custom agent/command/skill/prompt/plugin directories, workspace-relative path matching, and tool work. `Gambit` does not walk up to find these directories.
- **Project root** (`findProjectRoot(root)`): walks up from the workspace root to the nearest ancestor directory containing `.git`; if none is found, the workspace root itself. Used for:
  - `<project root>/.gambit/permissions.json` (project shared rules),
  - the key under `projects` in `permission-rules.json`,
  - the `project` field of memory files,
  - the trust key stored in `trusted-folders.json` (after resolving symlinks with realpath).

When Gambit runs in a repository root these are the same directory. When run from a subdirectory they can differ: for example a hook file is read at `<cwd>/.gambit/hooks.json`, while project permission rules are read at `<git root>/.gambit/permissions.json`. Ask or inspect before writing project files from a subdirectory.

## Legacy project data migration

On startup in a trusted workspace, `migrateProjectGambitData(projectRoot)` moves legacy project-local runtime data from `<projectRoot>/.gambit/` into the user data home if the target does not already exist: `conversations`, `session`, `tasks`, `permissions`, `workboard`, `plans`, `memory`, `memories`, `agents` (only when that folder has no `*.md` agent files), `tool-results`, `sessions`, `history.json`, `model-selection.json`. Existing user-level data is never overwritten. Config/customization files (`config.json`, `skills`, `commands`, `prompts`, `agents/*.md`) stay where they are.

## Which files are shared

- **User machine only:** everything under `~/.gambit` (including `config.json` with credentials and `permission-rules.json`).
- **Shared through the repository:** `.gambit/permissions.json`, `.gambit/hooks.json`, `.gambit/agents/*.md`, `.gambit/commands`, `.gambit/skills`, `.gambit/prompts`, `.agents/skills`, `.claude/agents`, `.gambit/plugins`, `.opencode/plugins`.
- Treat shared files as code: review changes, keep valid JSON, and do not add `allow` rules or hooks without the user asking.
