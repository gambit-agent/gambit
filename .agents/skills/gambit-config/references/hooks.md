# Hooks and Plugins

## Files and loading

- User hooks: `$GAMBIT_DATA_HOME/hooks.json` (default `~/.gambit/hooks.json`).
- Project hooks: `<workspace root>/.gambit/hooks.json`. Loaded only when the workspace is trusted.
- User hooks load first, then project hooks. If the exact same hook is in both files, it runs once (deduplicated by its parsed definition).
- Loaded once at **startup**; changes apply after a restart. `/hooks` lists active command hooks and plugins, plus any file that failed to load.
- Invalid entries (unknown event, malformed matcher, bad handler) are skipped with a warning while other valid hooks in the file still load. Invalid JSON disables that whole file. Missing `hooks` object -> nothing loaded. `"disableAllHooks": true` disables every hook in that file.
- The format follows Claude Code's settings so hooks can be shared.

## Schema

```json
{
  "disableAllHooks": false,
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|Edit",
        "hooks": [
          {
            "type": "command",
            "command": "npm test",
            "args": ["--", "--runInBand"],
            "timeout": 60,
            "shell": "bash",
            "async": false,
            "onFailure": "block",
            "if": "Bash(git commit:*)"
          }
        ]
      }
    ]
  }
}
```

- `hooks` (required object): keys must be one of the 10 event names below; each value is a list of matcher groups.
- Matcher group: `{ "matcher"?: string, "hooks": [handler, ...] }`. `matcher` is optional; absent or `"*"` matches everything.
- Handler fields:
  - `type` (optional): only `"command"` is supported; any other value rejects the handler.
  - `command` (required): non-empty command/executable. `${GAMBIT_PROJECT_DIR}` and `${CLAUDE_PROJECT_DIR}` are substituted in `command` and `args` when invoked directly.
  - `args` (optional list of strings): when present, Gambit spawns `command` with `args` directly (no shell). Without `args`, `command` runs through `bash -c` (or PowerShell when `shell` is `"powershell"`).
  - `shell` (optional): `"bash"` (default) or `"powershell"` (`pwsh` if available, otherwise `powershell -NoProfile -NonInteractive -Command`).
  - `timeout` (optional): seconds, must be `> 0`. Defaults: **30 s** for `SessionStart`, `UserPromptSubmit`, `Notification`; **600 s** for all other events. Timed-out hooks are killed (process tree) and count as failures.
  - `async` (optional boolean): `true` runs the hook without waiting. Its output and exit code are ignored; it cannot block, ask, allow, rewrite input, or add context.
  - `onFailure` (optional): `"block"` makes a failure (non-0/2 exit, timeout, spawn error) block instead of being passed over. Only events that can block are affected; for the others it is still passed over.
  - `if` (optional): a permission-rule condition (same syntax as `references/permissions-and-trust.md`, for example `Bash(git commit:*)` or `Edit(app/**)`). Only valid on tool events (`PreToolUse`, `PostToolUse`, `PostToolUseFailure`).
- Matching for tool events: `matcher` is either a word list separated by `|` or `,` (for example `Bash|Edit` or `Bash,Read`, matched against Gambit tool ids, aliases, and Claude Code names) or a regular expression; `*`/absent matches all. MCP tools match `mcp__server__tool` (and `call-mcp-tool` also matches that namespaced id).
- Matching for non-tool events: a word list or regex matched against the event's **subject** (see the table). Word lists match by name; anything else is treated as a regex.

## Events

| Event | When it runs | Matcher subject | Can block? | Default timeout |
|---|---|---|---|---|
| `SessionStart` | Before the first prompt of a conversation; `source` is `startup` (new), `resume` (conversation already has messages), or `clear` (after `/clear`). | `startup` / `resume` / `clear` | No (reason becomes context) | 30 s |
| `UserPromptSubmit` | Each user prompt submitted, and steering messages sent mid-turn. | none (omit matcher or use `*`) | Yes (message held back) | 30 s |
| `PreToolUse` | Before each tool call, after input validation, before permission evaluation. | tool name/id | Yes (block, ask, allow, rewrite input) | 600 s |
| `PostToolUse` | After a tool call succeeds. | tool name/id | No (reason becomes context on the result) | 600 s |
| `PostToolUseFailure` | After a tool call fails. | tool name/id | No (reason becomes context on the error) | 600 s |
| `Notification` | When Gambit starts waiting for the user: `permission_prompt` or `question`. | `permission_prompt` / `question` | No (reason becomes context) | 30 s |
| `Stop` | When a model turn finishes. | none | Yes (sends work back to the model) | 600 s |
| `SubagentStart` | When a delegated agent starts (not when resumed). | agent id/role (e.g. `explorer` or custom name) | No (reason becomes context) | 600 s |
| `SubagentStop` | When a delegated agent finishes a round and has nothing queued. | agent id/role | Yes (sends more work to the agent) | 600 s |
| `TaskCompleted` | When a team task is marked complete. | none | Yes (task is not completed) | 600 s |

Event data passed to the hook on stdin (besides the common fields):

- `SessionStart`: `source`
- `UserPromptSubmit`: `prompt`; `hidden_context` when hidden text goes to the model too (the instruction and mentioned files of `/team`, the skill content of `/skill`, or the note about agents the message mentions). A message sent while Gambit works is checked as it will be sent: mentioned files are expanded into `prompt`, and any hidden note is in `hidden_context`.
- `PreToolUse` / `PostToolUse` / `PostToolUseFailure`: `tool_use_id`, `tool_name` (Claude Code name), `gambit_tool` (Gambit tool id), `tool_input`; `PostToolUse` adds `tool_response`; `PostToolUseFailure` adds `error`
- `Notification`: `notification_type`, `title`, `message`
- `Stop`: `stop_hook_active`, `last_assistant_message`, `background_tasks` (array of `{id, type, description}`)
- `SubagentStart`: no extra data; `agent_id`, `agent_type` identify the agent being started
- `SubagentStop`: `stop_hook_active`, `last_assistant_message`
- `TaskCompleted`: `task_id`, `task_subject`, `task_description`, `teammate_name`, `team_name`

How blocking events behave:

- `UserPromptSubmit` block: the message is rejected; Gambit shows "A hook held this message back: <reason>".
- `PreToolUse` block: the tool call is stopped with "A hook of the user stopped this call: <reason>".
- `Stop` / `SubagentStop` block (or context): the reason/context is sent back to the model as unfinished work and it keeps working. Gambit stops sending back after 8 consecutive times. `continue: false` ends the loop regardless.
- `TaskCompleted` block: completing the task throws "A hook of the user says that task #<id> is not finished: <reason>".

## Input on stdin and environment

The hook receives one JSON object on stdin:

```json
{
  "session_id": "...",
  "transcript_path": "...",
  "permission_mode": "default",
  "cwd": "/path/to/workspace",
  "hook_event_name": "PreToolUse",
  "agent_id": "...",
  "agent_type": "worker",
  "tool_name": "Edit",
  "gambit_tool": "edit",
  "tool_input": { "path": "app/a.ts", "file_path": "app/a.ts", "oldString": "x", "new_string": "y" }
}
```

- Common fields always present: `session_id`, `transcript_path`, `permission_mode`, `cwd`, `hook_event_name`; `agent_id`/`agent_type` on `SubagentStart`/`SubagentStop` (identifying the agent being started/stopped) and on other events only when raised from inside a delegated agent; tool fields on tool events.
- `permission_mode` uses Claude Code names: `default` (Normal), `plan`, `acceptEdits` (Accept-edits), `bypassPermissions` (Auto-accept).
- `tool_input` also includes Claude Code argument aliases when applicable: `path` -> `file_path`, `oldString` -> `old_string`, `newString` -> `new_string`. If a `PreToolUse` hook rewrites input using either name, Gambit maps it back.
- `tool_name` uses Claude Code names: `bash` -> `Bash`, `read` -> `Read`, `edit`/`patchFile` -> `Edit`, `write` -> `Write`, `glob` -> `Glob`, `grep` -> `Grep`, `webFetch` -> `WebFetch`, `webSearch` -> `WebSearch`, `spawnAgent`/`runAgents`/`startTeam` -> `Agent`, `activateSkill` -> `Skill`, `updateTodos` -> `TodoWrite`; other tools keep their id.
- Environment: the hook inherits the process environment plus `GAMBIT_PROJECT_DIR` and `CLAUDE_PROJECT_DIR` (both the project/workspace directory). On Windows the Git Bash directory is added to `PATH`.

## Exit codes and output

A hook's stdout is treated as JSON only when it starts with `{`; otherwise it is plain text. Exit code handling:

| Exit | Meaning |
|---|---|
| `0` | Success. For `SessionStart` and `UserPromptSubmit`, plain non-JSON stdout becomes context for the model. JSON output is interpreted. |
| `2` | "No" / block. For blocking events it blocks with the reason (stderr, or JSON `reason`/`stopReason`); for events that cannot block, the reason becomes a context note. On `PreToolUse` exit 2 overrides a JSON allow. For every event except `PreToolUse`, exit 2 with no stdout and stderr matching `No such file` / `can't open` is treated as a missing script and handled as a failure instead (passed over, or blocked with `onFailure: "block"` on a blocking event). |
| other non-zero, timeout, spawn error | Failure: warning issued and the hook is passed over. With `onFailure: "block"` on a blocking event, it blocks with the failure message (exit code and first stderr line, or timeout duration). |

A stdout JSON object is also interpreted on a non-0/2 exit, as long as the hook did not time out and was not detected as a missing script.

Recognized JSON fields:

```json
{
  "hookSpecificOutput": {
    "additionalContext": "note for the model",
    "updatedInput": { "path": "app/b.ts" },
    "permissionDecision": "allow",
    "permissionDecisionReason": "safe edit"
  },
  "additionalContext": "also accepted at top level",
  "decision": "block",
  "reason": "why it was blocked",
  "continue": false,
  "systemMessage": "shown to the user as a warning"
}
```

- `additionalContext` (top-level) or `hookSpecificOutput.additionalContext`: adds a context note for the model (wrapped in `<hook_context>`).
- `hookSpecificOutput.updatedInput` (`PreToolUse`): replaces the tool input; it is validated again against the tool's schema.
- `hookSpecificOutput.permissionDecision` (`PreToolUse`): `"allow"`, `"ask"`, or `"deny"`. `permissionDecisionReason` (or `reason`) explains it. `deny` blocks. `ask` forces a permission prompt even when a user `allow` rule matches. `allow` permits only when no user rule decided; user `deny`/`ask` rules win over a hook's `allow`.
- `decision: "block"` + `reason`: blocks blocking events; for non-blocking events the reason becomes a context note.
- `continue: false`: blocks `UserPromptSubmit`; for `Stop` / `SubagentStop` ends the send-back loop (`isFinal`).
- `systemMessage`: shown to the user as a warning.
- `stopReason`: fallback reason text.
- Note text is clipped to 10,000 characters; stdout/stderr are read up to 100,000 characters.

## Plugins (programmatic hooks)

- Directories: `$GAMBIT_DATA_HOME/plugins` (default `~/.gambit/plugins`), project `.gambit/plugins` and `.opencode/plugins`. Files with extension `.js`, `.mjs`, `.ts`. Project plugins load only in a trusted workspace.
- Export shape: `export default` (or named `Plugin`/`plugin`) a function that receives `{ directory, workspaceRoot, project: { directory }, $ }` and returns (or is) a hooks object, or export the hooks object directly.
- Hook keys: `event` (all hook events plus plugin events such as `command.executed`), `command.execute.before` (can rewrite command content), `command.execute.after` (observation), `tool.execute.before` (runs before validation/permission; throw to block), `tool.execute.after` (can adjust `output`/`summary`/`metadata`).
- Loaded at startup; a broken plugin is reported and its hooks are inactive; `/hooks` lists loaded plugins and failures.
