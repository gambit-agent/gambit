# Permissions, Trusted Folders, Hooks, and Plugins

## Permission Modes

The permission mode is one of `Normal`, `Plan`, `Auto-accept`, or `Accept-edits`.

| Mode | Behavior |
|---|---|
| `Auto-accept` | Allows every tool call (rules still apply). Interactive default in a trusted folder |
| `Normal` | Asks before write/execute tools; read-only tools run freely. Interactive default in an untrusted folder |
| `Plan` | Research mode: read tools, read-only shell inspection, delegation tools (including `/review`, not `/review fix`), workflows, and writing the plan file are allowed; workspace mutations and non-read-only shell commands are denied; `exitPlanMode` asks to approve; other unknown tools ask; `slashCommand` is denied only when it has embedded shell directives |
| `Accept-edits` | File edits (`edit`, `write`, `patchFile`) and delegation tools are allowed; read-only shell commands allowed; other shell commands and everything else ask. Reached with headless `--permission-mode acceptEdits` (mapped to `Accept-edits`) |

- Interactive cycling (`Shift+Tab` or `Alt+M`) goes `Auto-accept -> Normal -> Plan -> Auto-accept`. `Accept-edits` is not part of the cycle.
- Headless `-p` defaults to `Auto-accept`; anything that would ask is denied because nobody answers.
- ACP exposes `Normal`, `Auto-accept`, and `Plan`.
- Read-only tool definitions skip the permission prompt unless a permission rule explicitly says `ask`. Delegation tools (`spawnAgent`, `runAgents`, `sendMessage`, `startTeam`, `workflow`, `review`, and the internal `reviewVerify` fix check) are allowed in Plan and Accept-edits because the child's own tool calls go through the same gate. `/review fix` is refused in Plan mode because fixing changes files.
- `askUserQuestion`, `enterPlanMode`, and `exitPlanMode` are user decisions: rules and hook `allow` do not answer them.

## Permission Rules

Order of evaluation: rules run before the mode, and among rules `deny` beats `ask`, which beats `allow`.

- `deny` always denies (even in Auto-accept and against a hook's `allow`).
- `ask` forces a prompt even where the mode would allow (in Plan mode, a mode denial still wins).
- `allow` skips the prompt unless the mode denies or a rule asks.
- Changing `.gambit/permissions.json` or `.gambit/hooks.json` with file tools always asks first.

Rule storage:

| Source | File | Notes |
|---|---|---|
| Yours, every project ("everywhere") | `~/.gambit/permission-rules.json` -> `everywhere` lists | Managed with `/permissions ... everywhere` |
| Yours, this project ("here") | `~/.gambit/permission-rules.json` -> `projects[<project root>]` lists | Default target for `/permissions` and for `A` on a prompt |
| Repository-shared ("project") | `.gambit/permissions.json` at the git project root, lists `allow`, `ask`, `deny` | Its `allow` rules only count in a trusted folder; `deny`/`ask` always count |

Commands:

```text
/permissions                                     list rules and sources
/permissions allow <rule> [everywhere]           allow in this project (or everywhere)
/permissions ask <rule> [everywhere]
/permissions deny <rule> [everywhere]
/permissions remove <rule>                       remove from your rules
```

Rule forms: `Tool` or `Tool(limit)`.

| Rule | Covers |
|---|---|
| `Bash(git push:*)` | Commands starting with `git push` with any arguments. `Bash(npm test)` matches exactly that command. `git push *` is the same open form |
| `Edit`, `Write`, `PatchFile` | All three file mutation tools (`edit`, `write`, `patchFile`); a path limit such as `Edit(docs/**)` covers all three for matching paths |
| `Read(.env)` | `read`, and files filtered from `grep`/`glob` results |
| `mcp__github`, `mcp__github__create_issue` | An MCP server, or one of its tools |
| `Agent`, `Agent(reviewer)` | Delegation tools (`spawnAgent`, `runAgents`, `startTeam`), or that agent role |
| `WebFetch(docs.python.org)` | Pages on that site; `*.python.org` covers subdomains. Deny/ask cover those subdomains too |
| `WebSearch` | Web searches |

Matching details:

- Allow for `Bash` is strict: it covers one simple command (no pipes, redirects, chaining, or command substitution).
- Deny/ask for `Bash` looks through chains, `$(...)`, `sudo` and other wrappers, and nested shells; command rules also check the embedded shell directives of a slash command.
- Path patterns without a slash match the file name in any folder (like `.gitignore`); with a slash they start at the workspace root (not the git project root; see `WORKSPACE_ROOT`), `~/`, or an absolute path. `**` is supported, and symlinks are resolved to their target.
- Only commands, file tools, agent tools, and `WebFetch` accept a parenthesized limit; other limits are rejected as invalid.
- Invalid rules are reported as warnings and ignored. If a rules file cannot be read, Gambit asks about everything until it is fixed.

Important limits: rules are guard rails, not a sandbox. A script or command can still do what a rule forbids typing (for example `Read(.env)` does not stop `cat .env`). Rules do not constrain what the user types with `!`.

## Trusted Folders

Opening a folder asks whether to trust it (unless it is already recorded in `~/.gambit/trusted-folders.json`).

- `Y` trusts it and remembers the choice (stored under the git project root, resolved with `realpath`; trust covers the whole repository but not a different repository nested inside it).
- `N` or `Esc` continues without trusting; `Ctrl+C` or `Ctrl+D` exits.
- Trusted: the interactive session starts in `Auto-accept`, project plugins and `.gambit/hooks.json` load, legacy project data may migrate, and repository `allow` rules count.
- Untrusted: the session starts in `Normal`, project plugins and hooks are not loaded (a warning names skipped files), and repository `allow` rules are ignored.
- `gambit -p --trust` trusts the folder for that headless run only (without remembering it).
- ACP applies the stored trust answer; project plugins load only in folders trusted in the interactive Gambit.
- Project code that would run at startup: files in `.gambit/plugins/` and `.opencode/plugins/` (`.js`, `.mjs`, `.ts`) and `.gambit/hooks.json`.
- Remove an entry from `~/.gambit/trusted-folders.json` (`{ "folders": [...] }`) to be asked again.

## Hooks (Commands)

Hooks are commands Gambit runs at defined points. They live in `~/.gambit/hooks.json` (all projects) and `.gambit/hooks.json` (project, only in a trusted folder). The format matches Claude Code's `settings.json` `hooks` section; the same hook in both files runs once. `/hooks` lists what is active; changes apply after a restart.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "if": "Bash(git commit:*)", "command": "npm test >&2 || exit 2" }
        ]
      }
    ]
  }
}
```

Events:

| Event | When it runs | `matcher` compared with | Can |
|---|---|---|---|
| `SessionStart` | Before the first message of a conversation | `startup`, `resume`, or `clear` | Add context |
| `UserPromptSubmit` | User sends a message, also while working | — | Hold it back, add context |
| `PreToolUse` | Before a tool call, ahead of permission prompts | Tool name | Block, ask, allow, change arguments, add context |
| `PostToolUse` | After a successful call | Tool name | Add context |
| `PostToolUseFailure` | After a failed call (not refused calls) | Tool name | Add context |
| `Notification` | Gambit needs the user (permission prompt or question) | `permission_prompt` or `question` | Nothing |
| `Stop` | A reply finished (not after interruption or error) | — | Send the model back to work |
| `SubagentStart` | A subagent starts | Agent name | Add context |
| `SubagentStop` | A subagent ends, or a team member has nothing to do | Agent name | Send back to work |
| `TaskCompleted` | A team member completes a task | — | Refuse it with what is missing |

Handler settings (each entry in `hooks[]`):

| Field | Meaning |
|---|---|
| `type` | Must be `command` (the default) |
| `command` | Command to run (default shell: `bash`; on Windows Git Bash) |
| `args` | Argument list; starts `command` directly without a shell |
| `shell` | `bash` (default) or `powershell` (uses `pwsh`, else `powershell`, with `-NoProfile -NonInteractive -Command`) |
| `if` | Tool events only: a permission rule the call must fit, e.g. `Bash(git commit:*)` |
| `timeout` | Seconds; default 600 (30 for `SessionStart`, `UserPromptSubmit`, `Notification`) |
| `async` | `true` does not wait and cannot change the outcome |
| `onFailure` | `block` counts a crash/timeout as a block; default is warn and pass over |

Matchers: absent, empty, or `*` matches everything. A matcher made of names (`Edit|Write`, `mcp__github`) matches exactly; any other text is a regular expression. Tool names accept Gambit ids and Claude Code names. All matching hooks for an event run at the same time. `"disableAllHooks": true` at the top level disables all command hooks.

What a hook receives:

- JSON on stdin with `hook_event_name`, `session_id`, `transcript_path`, `cwd`, `permission_mode`, and event data; for tool events `tool_name` (Claude Code name), `gambit_tool` (Gambit id), `tool_input` (file path also as `file_path`, edit keys also as `old_string`/`new_string`; `tool_use_id`), and after a call `tool_response` or `error`. Other events pass `prompt`, `hidden_context` (text sent to the model without showing it as the message, such as `/team`'s instruction and mentioned files or a skill's content), `source`, `last_assistant_message`, `stop_hook_active`, `background_tasks`, and team/task fields. Subagents add `agent_id` and `agent_type`.
- Environment: `GAMBIT_PROJECT_DIR` and `CLAUDE_PROJECT_DIR` (also substituted in `command` and `args` as `${GAMBIT_PROJECT_DIR}` / `${CLAUDE_PROJECT_DIR}`).

What a hook returns:

- Exit code `0`: continue. For `SessionStart` and `UserPromptSubmit`, plain stdout is added as context for the model.
- Exit code `2`: says no (blocks where blocking is possible; elsewhere its reason becomes context). Stderr is the reason.
- Any other exit code (or timeout): failure; Gambit warns and continues, unless `onFailure: "block"`.
- JSON on stdout can add structured output:
  - `hookSpecificOutput.permissionDecision`: `"allow"`, `"ask"`, or `"deny"` (PreToolUse), plus `permissionDecisionReason`.
  - `hookSpecificOutput.updatedInput`: changes the tool arguments (PreToolUse).
  - `hookSpecificOutput.additionalContext` or `additionalContext`: note for the model.
  - `{ "decision": "block", "reason": "..." }`: same as exit code 2.
  - `{ "continue": false }`: lets Stop/SubagentStop finish even if another hook wants more; holds back a UserPromptSubmit message.
  - `systemMessage`: shown as a warning to the user.

`Stop`/`SubagentStop` hooks that block or add context send the model back to work; after 8 send-backs for one message Gambit stops anyway. `PreToolUse` `allow` cannot override your own rules, Plan mode, or user-decision tools; `ask` is stricter than `allow`.

Hooks for tools also run for child agents and workflow `callTool` calls. Hook notes reach the model wrapped in `<hook_context>`.

Not supported: other Claude Code events, hook types `http`/`prompt`/`agent`/`mcp_tool`, hooks inside agent files, and replacing a tool's output.

## Plugins

Plugins are JavaScript/TypeScript files that export a function returning hooks.

- Directories: `~/.gambit/plugins/`, project `.gambit/plugins/`, and `.opencode/plugins/` (the project directories only load in a trusted folder). Extensions: `.js`, `.mjs`, `.ts`.
- A broken plugin file is skipped with a failure recorded in `/hooks`; other plugins still load.

| Plugin hook | Runs | Can change |
|---|---|---|
| `event({ event })` | On events such as `tool.execute.before`, `tool.execute.after`, `command.executed`, and hook events that are not tool events | Nothing |
| `tool.execute.before({ tool, sessionID, callID }, { args })` | Before validation and permission checks; throwing blocks the call | `output.args` |
| `tool.execute.after({ tool, sessionID, callID, args }, { output, summary, metadata })` | Once per call, including failures (`output` undefined, `metadata: { status: 'failed', error }`) | `output.output`, `output.summary` (successful calls only), `output.metadata` |
| `command.execute.before({ command, sessionID, arguments }, { content })` | After a custom slash command is expanded | `output.content` |
| `command.execute.after({ command, sessionID, arguments }, { content })` | Runs once the command's model turn ended, even on failure/interruption (`content` undefined) | Nothing |
