# Hooks

Hooks are commands of yours that Gambit runs at certain points: before a commit,
when an agent finishes, or when Gambit needs you. They can stop something, add a
note for the model, or send it back to work.

They live in `~/.gambit/hooks.json` (or `GAMBIT_DATA_HOME/hooks.json`) for
every project and in `.gambit/hooks.json` for one. A project's hooks only run in a
[trusted folder](permissions.md#trusted-folders). `/hooks` lists what is active.
Changes apply after a restart.

The format is that of Claude Code. [`/import`](import.md) brings your hooks from there,
or copy the `hooks` part of its `settings.json`. A top-level `"disableAllHooks": true`
turns all hooks in that file off.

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

Here a hook keeps Gambit from pushing. The model reads the reason and tells you:

![A git push that a hook has stopped, with its reason](images/hook.png)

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
| `PreToolUse` | Before a tool call, ahead of permission prompts. Hooks for `Bash` also hear what is typed into a [running program](guide.md#programs-that-ask-for-something): `command` is then the whole line, and `text` what is new | The tool | Block, ask, allow, change the arguments, add context |
| `PostToolUse` | After a call that worked, including a command that ended with an error; its result starts with `exit_code`, except in scripts. For a command that goes on in the background it runs once, when it does, with a task ID instead, and not for what the command prints later | The tool | Replace the result, add context |
| `PostToolUseFailure` | After a call that failed. Not for refused calls | The tool | Replace the result, add context |
| `PreModel` | Before each request to the model | The model | Stop it, choose another model or effort, add context |
| `PostModel` | After each request, also a failed one | The model | Nothing |
| `PreCompact` | Before older messages are summarized | `manual` or `auto` | Hold it back, say what the summary has to keep |
| `PostCompact` | After that | `manual` or `auto` | Add context |
| `Notification` | Gambit waits for you | `permission_prompt` or `question` | Nothing |
| `Stop` | The reply is finished. Not after an interruption or an error | | Send it back to work |
| `StopFailure` | A message ended without a reply: an error, a limit, a hook, or you stopped it | The kind of failure | Nothing |
| `SubagentStart` | An agent starts, also one of a workflow, team or review | The agent's name | Stop it, add context |
| `SubagentStop` | An agent is finished, or a member of a team has nothing to do | The agent's name | Send it back to work, replace its answer |
| `SubagentStopFailure` | An agent ended without an answer | The agent's name | Nothing |
| `TaskCompleted` | A task of a team is completed, by its member or by the conversation for it | | Refuse it, with what is missing |
| `PreConnect` | Before Gambit connects to an MCP server | The server's name | Keep it from connecting, give it variables or headers |
| `PostConnect` | A server is connected, its tools change, or the connection fails or is lost. Not after `PreConnect` refused it | The server's name | Hide tools |
| `SessionEnd` | You close Gambit, or another conversation takes the place of one in which you sent a message | `clear`, `resume`, `prompt_input_exit` or `other` | Nothing |

Hooks for tools also run for the calls of agents, workflows and
[side conversations](guide.md#side-conversations). After a Stop hook
has sent the model back 8 times for one message, Gambit finishes anyway.

- **Replaced results** are what the model reads, what you see and what is saved with
  the conversation. Images of the result are left out. A second hook gets what the
  first one made of a result. Files a command wrote stay as they are.
- **Notes of `PreModel`** stay in the conversation, because taking them out again
  would cost what the provider has cached. Another model has nothing cached yet, so
  switching back and forth makes requests dearer.
- **`Notification`** takes the place of Gambit's own [notification](guide.md#what-you-see): with
  a hook for `permission_prompt`, Gambit does not call you for permissions and plans, and
  with one for `question` not for questions.
- **A held-back automatic compaction** is asked about again with the next request.
  If the conversation gets too long meanwhile, the provider refuses it.
- **Connections** are made once for all agents, and again after a change of the
  configuration or a minute after a failure. One to a server on the network is made
  anew when it is used and older than five minutes, so a token should last at least
  that long. Programs keep the variables they started with. A connection may outlast
  the conversation, so `session_id` and `transcript_path` are empty. A server that
  takes longer than 5 seconds to start, hooks included, has its tools in a later turn.
- **Hidden tools** are not offered, not listed and not called. Resources and prompts
  of the server are not affected.
- **Kinds of failure:** `rate_limit`, `server_error`, `authentication_failed`,
  `billing_error`, `invalid_request`, `model_not_found`, `limit` (steps or money),
  `blocked` (by a hook), `interrupted` (by you) and `unknown`.

## Settings of a hook

| Field | |
|---|---|
| `command` | Runs with `bash`, in the project folder. On Windows this is Git Bash. |
| `shell` | `powershell` runs it there instead. |
| `args` | A list. Starts `command` directly with these arguments, without a shell. |
| `if` | Only for the three tool events: a [permission rule](permissions.md#rules) the call has to fit. `Bash(git commit:*)` also finds the command inside a chain. `Read(.env)` fits only tools for files here, not commands that name the file. |
| `timeout` | Seconds. 600 by default, 30 for `SessionStart`, `UserPromptSubmit`, `PreModel`, `PreConnect`, `PostConnect` and `Notification`, and 10 for `PostModel`, `StopFailure`, `SubagentStopFailure` and `SessionEnd`. |
| `async` | `true` does not wait for it. It cannot change anything then. |
| `onFailure` | `block` counts a crash or timeout as a no, on events that can refuse the request. By default, and on events that cannot block, Gambit warns you and goes on. |

A `matcher` made of names, such as `Edit|Write`, has to fit exactly; `mcp__github`
covers the whole server, also when the model calls it through `call-mcp-tool`. With other characters it is a regular expression. Tools
go by their names in Gambit and in Claude Code. Without a matcher a hook always
runs. Several hooks for one event run one after the other.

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
`teammate_name` and `team_name`. The others:

| Event | Fields |
|---|---|
| `PreModel` | `purpose` (`step`, `summary` or `recap`), `model`, `effort`, `step`, `context_tokens`, `turn_cost_usd` (without agents) |
| `PostModel` | `purpose`, `model`, `duration_ms`, and `usage` (`input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `cost_usd`), `assistant_message` and the number of `tool_calls`, or `error` and `error_details` |
| `PreCompact`, `PostCompact` | `trigger`, and `custom_instructions` or `compact_summary` |
| `SubagentStart` | `description`, `prompt`, `model` |
| `StopFailure`, `SubagentStopFailure` | `error`, `error_details`, `last_assistant_message` |
| `PreConnect`, `PostConnect` | `server`, `transport` (`stdio` or `streamable-http`), `command` or `url`, never keys. `PostConnect` also `tools`, a list of names, or `error` |
| `SessionEnd` | `reason` |

In an agent there are `agent_id` and
`agent_type`. File tools have their path as `path` and as `file_path`. When the model
writes `~/x`, or `/c/x` on Windows, the hook gets the full path, such as `/home/me/x` or
`C:/x`. So does the `workdir` of `bash`. Commands and patches stay as they are.
`GAMBIT_PROJECT_DIR` and `CLAUDE_PROJECT_DIR` are the project folder.

Keys that Gambit knows are [hidden](permissions.md#hidden-keys): a hook gets a mark
such as `[hidden: STRIPE_API_KEY]`. When it gives a mark back in `updatedInput`, the
call has the key again. A hook that needs a key itself reads it from its variable or file.

With `UserPromptSubmit`, `hidden_context` is text sent to the model without
being shown as the user's message: the instruction and mentioned files of
`/team`, the skill content of `/skill`, or the note about agents a message
mentions. It is absent when there is none. A message typed while Gambit works is
checked as it will be sent, with mentioned files expanded and any hidden text
in `hidden_context`.

It answers with its exit code:

- **0** goes on. For `SessionStart` and `UserPromptSubmit`, what it prints is
  added to the message, and for `PreCompact` to the request for the summary.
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
- `hookSpecificOutput.updatedToolOutput` is a text that takes the place of a tool's
  result, or of an agent's answer with `SubagentStop`.
- `hookSpecificOutput.updatedModel` and `updatedEffort` choose another model, as
  `/model` names it, and how hard it thinks (`PreModel`).
- `hookSpecificOutput.env` and `headers` are objects with variables for the program
  of a server and headers for one on the network (`PreConnect`). They come before
  those in `mcp-servers.json` and are not saved.
- `hookSpecificOutput.hiddenTools` is a list of names (`PostConnect`).

## Not supported

Other events of Claude Code, hooks of the types `http`, `prompt`, `agent` and
`mcp_tool`, and hooks in agent files. Gambit names what it leaves out when it
starts. `PreModel`, `PostModel`, `SubagentStopFailure`, `PreConnect` and `PostConnect` are Gambit's own, and
unlike in Claude Code, `SubagentStart` can stop an agent and `StopFailure` also
hears of turns that you or a limit ended.
