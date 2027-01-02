# Hooks

`~/.gambit/hooks.json` for all projects, and `.gambit/hooks.json` in the top folder of a trusted repository. The format is that of Claude Code's settings. The same hook in both files runs once. Changes apply after a restart; `/hooks` shows what is active and what is wrong with the rest.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          { "type": "command", "if": "Bash(git commit:*)", "command": "npm test >&2 || exit 2", "timeout": 120 }
        ]
      }
    ]
  }
}
```

`"disableAllHooks": true` beside `hooks` turns off the hooks of that file.

| Field of a hook | Meaning |
|---|---|
| `command` | Needed. Runs in `bash`, on Windows the one of Git |
| `args` | A list: the command is then started directly, without a shell |
| `shell` | `bash` or `powershell` |
| `if` | Only for tool events: a permission rule the call has to fit. `Read(...)` fits only file tools here, not commands |
| `timeout` | Seconds. Otherwise 600, 30 for `SessionStart`, `UserPromptSubmit`, `PreModel`, `PreConnect`, `PostConnect` and `Notification`, and 10 for `PostModel`, `StopFailure`, `SubagentStopFailure` and `SessionEnd` |
| `async` | `true`: nobody waits for it, so it can change nothing |
| `onFailure` | `"block"`: a failure counts as a no |
| `type` | Only `"command"` |

`matcher` says which tools, agents or kinds of event the hooks are for. Nothing or `*` means all. Names separated by `|` or commas match exactly (`Edit|Write`, `mcp__github`), with names of Gambit or Claude Code. Anything else is a regular expression.

## Events

| Event | `matcher` is compared with | A no means |
|---|---|---|
| `SessionStart` | `startup`, `resume` or `clear` | A note for the model |
| `UserPromptSubmit` | | The message is held back |
| `PreToolUse` | The tool | The call does not run |
| `PostToolUse`, `PostToolUseFailure` | The tool | A note for the model |
| `Notification` | `permission_prompt` or `question` | A note |
| `Stop` | | The model goes on, 8 times at most |
| `StopFailure` | `error`, see below | Nothing |
| `SubagentStart` | The agent | The agent does not start |
| `SubagentStop` | The agent | The agent goes on |
| `SubagentStopFailure` | The agent | Nothing |
| `PreModel` | The model | The request is not sent, and the turn ends |
| `PostModel` | The model | Nothing |
| `PreCompact` | `manual` or `auto` | The conversation is not summarized |
| `PostCompact` | `manual` or `auto` | A note for the model |
| `TaskCompleted` | | The team's task stays open |
| `PreConnect` | The MCP server | There is no connection |
| `PostConnect` | The MCP server | Nothing |
| `SessionEnd` | `clear`, `resume`, `prompt_input_exit` or `other` | Nothing |

`StopFailure` and `SubagentStopFailure` hear of a turn or an agent without an answer. `error` is `rate_limit`, `server_error`, `authentication_failed`, `billing_error`, `invalid_request`, `model_not_found`, `limit`, `blocked`, `interrupted` or `unknown`; `error_details` says more.

## What a hook gets

JSON on standard input: `session_id`, `transcript_path`, `cwd`, `permission_mode` (`default`, `plan`, `acceptEdits` or `bypassPermissions`), `hook_event_name`, inside an agent `agent_id` and `agent_type`, and for tools `tool_name` (as in Claude Code), `gambit_tool` and `tool_input` (paths also as `file_path`, and in full where the model wrote `~/x` or, on Windows, `/c/x`; edits also as `old_string` and `new_string`). Events add what they are about, such as `prompt`, `tool_response`, `error`, `source` or `last_assistant_message`; `PreModel` has `purpose` (`step`, `summary` or `recap`), `model`, `effort`, `context_tokens` and `turn_cost_usd`, and `PostModel` has `usage` with tokens and `cost_usd`; `PreConnect` and `PostConnect` have `server`, `transport` and `command` or `url`, and `PostConnect` also `tools` or `error`. `GAMBIT_PROJECT_DIR` and `CLAUDE_PROJECT_DIR` hold the folder. Keys that Gambit knows are marks such as `[hidden: NAME]`; a hook that needs a key reads it from its variable or file.

## What it answers

| Exit code | Meaning |
|---|---|
| 0 | Go on. For `SessionStart` and `UserPromptSubmit`, what it prints is a note for the model, for `PreCompact` one for the summary |
| 2 | No. The reason is on stderr |
| Anything else, or out of time | A failure: reported and passed over, unless `onFailure` is `"block"` |

Or JSON on standard output:

- `{"decision": "block", "reason": "..."}` is a no.
- `hookSpecificOutput.permissionDecision`: `allow`, `ask` or `deny`, with `permissionDecisionReason` (`PreToolUse`). `allow` never comes before the user's own rules or Plan mode.
- `hookSpecificOutput.updatedInput`: other arguments for the call (`PreToolUse`).
- `hookSpecificOutput.updatedToolOutput`: a text instead of a tool's result, or of an agent's answer (`PostToolUse`, `PostToolUseFailure`, `SubagentStop`).
- `hookSpecificOutput.updatedModel`, `updatedEffort`: another model, or how hard it thinks (`PreModel`).
- `hookSpecificOutput.env`, `headers`: variables for the program of an MCP server, or headers for one on the network (`PreConnect`), such as a fresh token. `hiddenTools`: a list of tools nobody gets to see or call (`PostConnect`).
- `additionalContext`, also in `hookSpecificOutput`: a note for the model.
- `{"continue": false}`: `Stop` and `SubagentStop` finish whatever other hooks want; `UserPromptSubmit` holds the message back.
- `systemMessage`: a warning for the user.

Hooks for one event run one after the other. They run for agents as well. Other events and kinds of hooks of Claude Code are not supported.

To try a hook, pipe a sample into its command: `echo '{"tool_name":"Bash","tool_input":{"command":"ls"}}' | <command>; echo $?`.
