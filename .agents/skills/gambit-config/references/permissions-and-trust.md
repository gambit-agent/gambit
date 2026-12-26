# Permission Rules and Trusted Folders

Verified against `src/permissions/permission-rules.ts`, `src/permissions/user-rules.ts`, `src/permissions/permission-engine.ts`, `src/permissions/command-match.ts`, `src/permissions/shell-command-policy.ts`, `src/permissions/workspace-trust.ts`, `src/app/turn-input.ts`, `src/app/headless-runner.ts`, `src/App.tsx`, `src/lib/interactive/session.ts`, `src/tools/tool-restriction.ts`, `src/tools/tool-aliases.ts`.

## Permission layers

1. **Rules files** (user and project) decide before the session mode: order is **deny -> ask -> allow**.
2. **Permission mode** (`Normal`, `Plan`, `Auto-accept`, `Accept-edits`) applies when no rule decides, or to restrict further.

Rules never widen what `Plan` mode denies. A `deny` rule always blocks. An `ask` rule forces the prompt even in `Auto-accept`. An `allow` rule permits unless the mode denies it (for example `Plan` mode). Questions to the user (`exitPlanMode`, `enterPlanMode`, `askUserQuestion`) ignore rules.

## Rule files

### User rules: `$GAMBIT_DATA_HOME/permission-rules.json` (default `~/.gambit/permission-rules.json`)

```json
{
  "everywhere": {
    "allow": ["Bash(git status:*)"],
    "ask": [],
    "deny": ["Read(.env*)", "Bash(git push:*)"]
  },
  "projects": {
    "C:/Users/me/DEV/repo": {
      "allow": ["Edit"],
      "ask": ["Bash(npm publish:*)"],
      "deny": []
    }
  }
}
```

- Top-level `everywhere` = rules for every project; `projects` = per-project rules keyed by the project's absolute root path (the enclosing git repository root, not necessarily the cwd). Path comparison resolves the path and is case-insensitive on Windows.
- Each rule list contains rule strings (`allow`, `ask`, `deny`). Missing/invalid entries are ignored; non-array values are treated as empty.
- `/permissions allow|ask|deny <rule> [everywhere]` writes here: without `everywhere` it writes under `projects[<project root>]` (source `here`); with `everywhere` it writes under `everywhere`. `/permissions remove <rule>` removes the rule from both `here` and `everywhere`. `/permissions` (or `/permissions list`) shows all three sources.
- Unknown keys in the file are preserved by Gambit's writer. An invalid JSON file causes rule loading to fail; the engine then asks for every tool call rather than allowing it (fail closed).

### Project rules: `<project root>/.gambit/permissions.json`

Shared through the repository. Top-level lists only:

```json
{
  "allow": ["Edit(docs/**)"],
  "ask": [],
  "deny": ["Bash(git push:*)", "Read(.env*)"]
}
```

- Read from the **git project root** (`findProjectRoot`), even if Gambit is started in a subdirectory.
- When the workspace is **not trusted**, project `allow` rules do not count; project `deny` and `ask` rules still count.
- Edits made by the agent to `.gambit/permissions.json` or `.gambit/hooks.json` always return `ask` before any `allow` rule is considered. The agent must not quietly loosen its own rules; only change these when the user asked.
- Invalid rules are reported as warnings and have no effect. A broken file (bad JSON/not an object) makes rule loading fail closed to `ask`.

## Rule syntax

A rule is `Tool` or `Tool(limit)`. `Tool(*)` is the same as no limit. Tool names accept Gambit tool ids and common aliases / Claude Code names (`Bash`, `Read`, `Edit`, `Write`, `Glob`, `Grep`, `WebFetch`, `WebSearch`, `Agent`, `Skill`, `TodoWrite`, `Patch`/`patchFile`, etc.; see `resolveToolName`).

Limits in parentheses are valid for: `Bash`, the file tools, `WebFetch`, and the agent tools. Other tools with a limit are reported as invalid and ignored.

Tool groups:

| Rule name | Tools it applies to |
|---|---|
| `Edit`, `Write`, `PatchFile` (or `patch`/`multiedit`) | `edit`, `write`, `patchFile` (editing any one is editing) |
| `Read` | `read`, `grep`, `glob` |
| `Agent` (or `spawnAgent`, `runAgents`, `startTeam`) | `spawnAgent`, `runAgents`, `startTeam` |
| `Bash` | `bash` (also shell directives embedded in slash commands when the rule restricts) |
| `WebFetch` | `webFetch` |
| Any other id (for example `WebSearch`, `writeMemory`, `workflow`, `mcp__server__tool`) | that exact tool |

### Bash limits

- `Bash` - all shell commands.
- `Bash(git push:*)` or `Bash(git push *)` - `git push` with no arguments or any extra arguments. Bare `Bash(git push)` matches only that exact command. `*` inside a pattern acts as a wildcard. Patterns are compared against single command words (extra whitespace normalized).
- For **allow** rules, the command must be one simple command: no chaining (`;`, `&&`, `||`), pipes, redirects, subshells, or command substitution; a compound command does not match. See `isCommandCovered`.
- For **deny/ask** rules, matching looks through command chains, env assignments, wrappers (`sudo`, `env`, `timeout`, `xargs`, `nohup`, ...), and nested shells (`bash -c`, `sh`, `eval`, `ssh`, `powershell`, ...). It can skip options on subcommands (for example `git -C dir push` still matches `Bash(git push:*)`). This is not a sandbox - a script can still do what a rule forbids typing.

Examples: `Bash(git diff:*)`, `Bash(npm test:*)`, `Bash(rm -rf:*)` (deny), `Bash(git push:*)` (ask).

### File limits

- Path globs: `Edit(src/**)`, `Write(docs/**)`, `Read(.env*)`, `Read(secrets/**)`, `Edit(./scripts/*.ts)`.
- A pattern without a slash matches a file or directory name in any folder (like `.gitignore`): `.env*` matches `.env`, `.env.local` anywhere. A pattern containing a slash is anchored to the workspace root. `~/` expands to the home directory; absolute paths are allowed; `**` and `*` globs work.
- For `allow`, every file a call names must match (for `patchFile`, every patch target). For `deny`/`ask`, any matching path triggers.
- A `Read(...)` deny rule also hides matching files from `grep` and `glob` results.

### WebFetch limits

Site names, not URLs: `WebFetch(docs.python.org)`, `WebFetch(*.python.org)`, `WebFetch(localhost:3000)`, optional `domain:` prefix.

- For **allow**: `example.com` matches only that host; `*.example.com` matches subdomains only (not `example.com` itself).
- For **deny/ask**: a pattern also covers subdomains; wildcard patterns also match their own host.

### Agent limits

`Agent(explorer)`, `Agent(worker)`, or a custom agent name. Matched against the agent role (defaults to `default`). For a batched call, `deny`/`ask` triggers if any agent matches; `allow` requires all agents to match.

### MCP tool rules

Use the namespaced id, for example `mcp__github__create_issue`, or a prefix wildcard such as `mcp__github__*`. The generic `call-mcp-tool` call counts as `mcp__<server>__<tool>` too.

Suggestion: rules the "always allow" button would add look like `Bash(npm test:*)`, `Edit`, `Agent`, `WebSearch`, `WebFetch(docs.python.org)`, or `mcp__server__tool`.

## Permission modes (session-only)

Modes are not persisted in `config.json`. Interactive default is `Auto-accept` when the workspace is trusted, otherwise `Normal`. Cycling in the TUI goes `Auto-accept` -> `Normal` -> `Plan` -> `Auto-accept`. Headless defaults to `Auto-accept`; `--permission-mode` accepts `Normal`, `Plan`, `Auto-accept`, `acceptEdits` (mapped to `Accept-edits`). In headless mode, permission requests that would ask are denied automatically. ACP sessions use `Normal` by default, accept `Normal`, `Plan`, or `Auto-accept` as the `permission-mode` session config option, and forward requests that ask to the ACP client.

| Mode | Behavior |
|---|---|
| `Auto-accept` | Allow everything (rules still apply). |
| `Normal` | Read-only tools always allowed (`read`, `glob`, `grep`, `readTaskOutput`, `listTasks`, `getTaskStatus`, `waitForTasks`, `enterPlanMode`); write/execute tools ask. |
| `Accept-edits` | File mutations and delegation tools allowed; read-only bash allowed; other bash and other tools ask. |
| `Plan` | Read-only tools allowed; plan-file writes allowed; delegation tools allowed; `slashCommand` allowed unless it embeds shell directives (deny); bash allowed only for strictly read-only commands, otherwise deny; other file mutations deny; `exitPlanMode` asks; unknown tools ask. |

## Trusted folders

File: `$GAMBIT_DATA_HOME/trusted-folders.json` (default `~/.gambit/trusted-folders.json`).

```json
{
  "folders": ["C:/Users/me/DEV/repo"]
}
```

- Trust key is the **project root** (nearest ancestor with `.git`, else the workspace root) after `realpath`. Trusting a subdirectory records the repository root; the whole repository is covered, but a different repository nested inside it is not.
- Only the `folders` array is read. Gambit's `trustWorkspace()` rewrites the file as `{ "folders": [...] }`, so extra keys there are not preserved if trust is added through the app.
- Effects of trusting:
  - project hooks (`<workspace>/.gambit/hooks.json`) and project plugins (`.gambit/plugins`, `.opencode/plugins`) load;
  - project `allow` rules in `.gambit/permissions.json` count;
  - legacy project data migration runs;
  - interactive sessions start in `Auto-accept` instead of `Normal`.
- Untrusted workspaces start in `Normal`, skip project plugins/hooks and report a warning listing the skipped files, and ignore project `allow` rules (project `deny`/`ask` still apply).
- How to trust: answer `Y` at the interactive startup prompt ("Do you trust this folder?") to remember the choice; `N`/Esc continues restricted. For headless runs, `-p ... --trust` trusts for that run only without writing the file. There is no slash command; editing `trusted-folders.json` by hand works after restart, and the path must be the absolute (real) repository root.
- Trust is read at startup; restart after manual edits.
