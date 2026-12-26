# Hooks

Hooks are commands of yours that Gambit runs at certain points: before a commit,
when an agent finishes, or when Gambit needs you. They can stop something, add a
note for the model, or send it back to work.

They live in `~/.gambit/hooks.json` (or `GAMBIT_DATA_HOME/hooks.json`) for
every project and in `.gambit/hooks.json` for one. A project's hooks only run in a
[trusted folder](../README.md#trusted-folders). `/hooks` lists what is active.
Changes apply after a restart.

The format is that of Claude Code: the `hooks` part of its `settings.json` can be
copied over. Gambit does not read Claude Code's settings by itself. A top-level
`"disableAllHooks": true` turns all hooks in that file off.

## Examples

Run the type check before every commit, and hold the commit back if it fails:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "if": "Bash(git commit:*)", "command": "npm run typecheck >&2 || exit 2" }
        ]
      }
    ]
  }
}
```

Do not finish while tests fail, and say something when Gambit is waiting
(macOS; the second entry is for Windows):

```json
{
  "hooks": {
    "Stop": [
      { "hooks": [{ "type": "command", "command": "npm test >&2 || exit 2" }] }
    ],
    "Notification": [
      { "hooks": [{ "type": "command", "async": true, "command": "say 'Gambit needs you'" }] },
      { "hooks": [{ "type": "command", "async": true, "shell": "powershell", "command": "[console]::beep(880, 300)" }] }
    ]
  }
}
```

Format each file after a change:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [{ "type": "command", "command": "jq -r '.tool_input.file_path // empty' | xargs -r npx prettier --write >/dev/null" }]
      }
    ]
  }
}
```

## Events

| Event | When | `matcher` is compared with | Can |
|---|---|---|---|
| `SessionStart` | Before the first message of a conversation | `startup`, `resume` or `clear` | Add context |
| `UserPromptSubmit` | You send a message, also while Gambit works | | Hold it back, add context |
| `PreToolUse` | Before a tool call, ahead of permission prompts | The tool | Block, ask, allow, change the arguments, add context |
| `PostToolUse` | After a call that worked | The tool | Add context |
| `PostToolUseFailure` | After a call that failed. Not for refused calls | The tool | Add context |
| `Notification` | Gambit waits for you | `permission_prompt` or `question` | Nothing |
| `Stop` | The reply is finished. Not after an interruption or an error | | Send it back to work |
| `SubagentStart` | An agent starts | The agent's name | Add context |
| `SubagentStop` | An agent is finished, or a member of a team has nothing to do | The agent's name | Send it back to work |
| `TaskCompleted` | A task of a team is completed, by its member or by the conversation for it | | Refuse it, with what is missing |

Hooks for tools also run for the calls of agents and workflows. After a Stop hook
has sent the model back 8 times for one message, Gambit finishes anyway.

## Settings of a hook

| Field | |
|---|---|
| `command` | Runs with `bash`, in the project folder. On Windows this is Git Bash. |
| `shell` | `powershell` runs it there instead. |
| `args` | A list. Starts `command` directly with these arguments, without a shell. |
| `if` | Only for the three tool events: a [permission rule](../README.md#permission-rules) the call has to fit. `Bash(git commit:*)` also finds the command inside a chain. |
| `timeout` | Seconds. 600 by default, 30 for `SessionStart`, `UserPromptSubmit` and `Notification`. |
| `async` | `true` does not wait for it. It cannot change anything then. |
| `onFailure` | `block` counts a crash or timeout as a no, on events that can refuse the request. By default, and on events that cannot block, Gambit warns you and goes on. |

A `matcher` made of names, such as `Edit|Write`, has to fit exactly; `mcp__github`
covers the whole server. With other characters it is a regular expression. Tools
go by their names in Gambit and in Claude Code. Without a matcher a hook always
runs. All hooks for something run at the same time.

## What a hook gets and gives

It gets JSON on its standard input:

```json
{
  "session_id": "…",
  "transcript_path": "…",
  "cwd": "/path/to/project",
  "permission_mode": "default",
  "hook_event_name": "PreToolUse",
  "tool_name": "Bash",
  "gambit_tool": "bash",
  "tool_input": { "command": "git commit -m x" },
  "tool_use_id": "…"
}
```

`permission_mode` uses Claude Code's names for Gambit's modes: `default` for
Normal, `plan` for Plan, `acceptEdits` for Accept-edits and `bypassPermissions`
for Auto-accept.

Depending on the event there are also `tool_response`, `error`, `prompt`,
`hidden_context`, `source`, `message` and `notification_type`,
`last_assistant_message`, `stop_hook_active` and `background_tasks`, and for
`TaskCompleted` `task_id`, `task_subject`, `task_description`,
`teammate_name` and `team_name`. In an agent there are `agent_id` and
`agent_type`. File tools have their path as `path` and as `file_path`.
`GAMBIT_PROJECT_DIR` and `CLAUDE_PROJECT_DIR` are the project folder.

With `UserPromptSubmit`, `hidden_context` is text sent to the model without
being shown as the user's message: the instruction and mentioned files of
`/team`, the skill content of `/skill`, or the note about agents a message
mentions. It is absent when there is none. A message typed while Gambit works is
checked as it will be sent, with mentioned files expanded and any hidden text
in `hidden_context`.

It answers with its exit code:

- **0** goes on. For `SessionStart` and `UserPromptSubmit`, what it prints is
  added to the message.
- **2** says no, and what it prints to standard error is the reason. After a
  call, that text is added to the result.
- **Anything else** is a failure: Gambit shows a warning and goes on.

For more, it can print a JSON object instead:

```json
{
  "hookSpecificOutput": {
    "permissionDecision": "ask",
    "permissionDecisionReason": "This touches production.",
    "updatedInput": { "command": "deploy --dry-run" },
    "additionalContext": "Deploys are frozen on Fridays."
  }
}
```

- `permissionDecision` is `allow`, `ask` or `deny`. When hooks disagree, the
  strictest wins. `allow` skips a permission prompt, but not your own rules, Plan
  mode, or questions meant for you.
- `{ "decision": "block", "reason": "…" }` is the same as exit code 2.
- `{ "continue": false }` lets a reply end even if another Stop hook wants more,
  and holds back a message. It has no effect on other events.
- `systemMessage` is shown to you.

## Not supported

Other events of Claude Code, hooks of the types `http`, `prompt`, `agent` and
`mcp_tool`, hooks in agent files, and replacing a tool's output. Gambit names
what it leaves out when it starts.

[Plugins](../README.md#plugins) can do more, in JavaScript. Their `event` hook
hears about all events above except those for tools, which have their own hooks.
