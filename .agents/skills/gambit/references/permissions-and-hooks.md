# Permissions, trust and hooks

The skill `gambit-config` has the file formats.

## Modes

| Mode | What runs without asking |
|---|---|
| Auto-accept | Everything, except what a rule asks about, or looking outside of the workspace while commands are limited |
| Normal | Reading and searching in the workspace, following up on background work, skills, the todo list, scripts (their calls ask) |
| Accept-edits | The same, and changes of files, commands that only read, and agents. Other commands ask |
| Plan | Reading (not `viewImage` outside of the workspace), commands that only read, agents, and writing the plan file. Other commands and changes of files are denied; the rest asks |

- `read`, `grep` and `glob` also reach files outside of the workspace: Auto-accept and Plan open them without asking while commands are free, Normal and Accept-edits ask. `allow` rules do not spare that question. Free in every mode are the rest of a trusted repository, installed skills and saved memories. An agent without `bash`, such as `explorer`, and a run whose `--allowed-tools` lacks `Bash` cannot read elsewhere at all. A search there ends after 30 seconds, leaves out files over 50 MB, and never looks at `/proc`, `/sys` or `/dev`.
- Commands that only read are known programs called by their bare name or from `/usr/bin` or `/bin` (`cat`, not `./cat`), alone, chained or in pipes. Not counted: a pattern or variable that could become an option (`sort *`; write `sort -- *.txt`), `$(...)`, `${X:-y}`, and git commands that connect, such as `git remote show`. In Plan and Accept-edits they run with git settings such as `safe.bareRepository=explicit`, so git refuses a bare repository there, and a relative `RIPGREP_CONFIG_PATH` is ignored.
- At the start: Auto-accept in a trusted folder, otherwise Normal. `gambit -p` starts in Auto-accept, an editor in Normal.
- `Shift+Tab` goes Auto-accept, Normal, Plan. `/mode <mode>` takes any of them. The mode is not saved.
- With `-p` nobody can answer, so what would be asked is denied.
- Agents are bound by the same mode and rules as the conversation.
- **Plan mode:** the model looks around, writes a plan into `~/.gambit/plans/` and asks for approval with `exitPlanMode`. Approval brings the earlier mode back. With `-p` there is no approval: the model writes the plan file and ends with its answer.

## Rules

Rules come before the mode: `deny`, then `ask`, then `allow`.

- `deny` always wins, also in Auto-accept.
- `ask` asks in every mode; where nobody can answer, that is a no.
- `allow` skips the question, but never widens Plan mode.
- Changes to `.gambit/permissions.json`, `.gambit/hooks.json` and `.gambit/plugins/` are always asked about.

| Rule | Covers |
|---|---|
| `Bash(git push:*)` | `git push` with anything after it |
| `Edit(docs/**)` | Changes of files in `docs`, whichever tool makes them |
| `Read(.env)` | Reading that file, and with `deny` and `ask` also commands that name it. Searches leave it out, with `ask` as well as `deny`, and say how many an `ask` rule kept back |
| `Agent(worker)` | Starting that kind of agent |
| `WebFetch(*.python.org)`, `WebFetch(localhost:3000)` | Pages of those sites |
| `mcp__github`, `mcp__github__create_issue` | A server, or one of its tools |
| `plugin__jira`, `plugin__jira__find` | A plugin, or one of its tools |

Yours are in `~/.gambit/permission-rules.json`, for all projects or one. A repository can share some in `.gambit/permissions.json`; its `allow` rules count only when the folder is trusted. `/permissions` lists all that apply. `/permissions deny Bash(git push:*)` adds one for this project, with `everywhere` at the end for all; `allow` and `ask` work the same, and `/permissions remove <rule>` takes one away. `A` in a permission question adds an `allow` rule. Changes apply to the next call, also while Gambit works.

`deny` and `ask` rules for files also hold when a call names the file through a link, as `~/x` or in other capitals, and with `**/` at the start also outside of the project. `allow` covers no more than it says.

A `deny` or `ask` rule such as `Read(.env)` stops every command that names the file, whatever it does with it: `cat .env`, but also `git add .env` or a commit message with `.env` in it. Not stopped are commands that go through a folder (`grep -r`, `rg`, `tar c .`) or do not write out the name (`cat .e*`).

Rules are guard rails, not a sandbox (there is one, see below): `Read(.env)` does not stop a script that reads the file. Known keys are hidden in what it prints, see below. They do not limit what the user types after `!`.

## Auto-review

Off unless turned on with `/auto-review on` (`autoReview` in `config.json`). Where a call would ask the user, a model judges it first: allow, ask or deny, with a reason. So it does nothing in Auto-accept, where nothing asks. It never comes before a rule, a hook or Plan mode, does not judge text typed with `writeStdin`, and asks the user when it is unsure, fails or takes longer than 30 seconds. `/approve` allows the call it denied last once. `autoReviewModel` names another model. Its cost is shown in `/cost`.

## Hidden keys

Always on, there is no setting. Where a result, a file or a message would show a key that Gambit knows, the model gets `[hidden: NAME]`. The user is told once for each key in a conversation. Hooks, plugins, saved conversations, exports and memories get marks as well.

- Known are keys in the environment, in `.env` files of the project and its folders (not samples such as `.env.example`), in Gambit's own settings and those of its MCP servers, in the login of `codex` and in `~/.aws`, and those an editor gives to its servers.
- `edit`, `write` and `patchFile` put the key back in the place of its mark when the file has exactly one key of that name. Otherwise nothing is written.
- No file tool shows or changes `config.json`, `mcp-servers.json` and the saved sign-ins of MCP servers in `~/.gambit`, a file given with `--mcp-config`, the login of `codex`, or `credentials` and `config` in `~/.aws`. Searches leave them out.
- Commands and calls of MCP servers or plugins with a mark in them do not run. Use the variable or the file of the key. To write such a text without meaning a key, write exactly `[hidden: EXAMPLE_KEY]`.
- Not hidden: values under 12 characters or made of plain words, keys in other files, and keys that a command has changed, as with `base64`. The copies of files for undo keep their keys. It prevents accidents, and does not stop a program that wants to give a key away.

## Sandbox

Off unless `"sandbox": true` is in `config.json`. Commands the model runs with `bash` then write only in the workspace and temporary folders, and have no network. It needs a restart, and uses bubblewrap (`bwrap`, which has to be installed) on Linux and `sandbox-exec` on macOS (hardly tested). There is none for Windows: while it is on there, each command is refused or has to be allowed to run without it. Commands can still read every file of the user. `{"enabled": true, "network": true, "writable": ["/var/build"]}` opens more. The model can ask to run a command outside of it, which the user has to allow, also in Auto-accept, unless a rule names the command, such as `Bash(npm install:*)`. Adding an MCP server asks in every mode as well, because servers run outside. `/sandbox` shows how it stands. It does not confine what the user types after `!`, hooks, plugins, MCP servers or language servers.

## Trusted folders

Opening a repository for the first time asks. `Y` trusts it and remembers that, `N` or `Esc` goes on without, `Ctrl+C` leaves. The answer covers the whole repository.

Without trust, Gambit starts in Normal mode and ignores the project's hooks, plugins and `allow` rules, and an `AGENTS.md` or `system.prompt.md` that links to a file outside of the project. `deny` and `ask` rules still count. The file tools then change files only in the folder Gambit was started in, also when it is part of a repository. Reading beyond it goes by the mode, as above. `gambit -p --trust` trusts the folder for one run. Editors follow the stored answer.

On Windows, links in a project that lead to another computer or a device are not followed, trusted or not: following one can give away the user's login. `AGENTS.md`, `system.prompt.md`, hooks and plugins behind one are not used, with a warning. Skills, agents, commands, templates, `.env` and files named with `@` are left out without one. With `.gambit/permissions.json` behind one, Gambit asks about every call. To use such a file, copy it into the project. A project that is itself on another computer works.

## Hooks

Hooks are commands that run at certain moments. They are in `~/.gambit/hooks.json` for all projects and in `.gambit/hooks.json` of a trusted repository. The format is that of Claude Code's settings. `/hooks` shows which are active and what is wrong with others. Changes apply after a restart.

| Event | When | Can |
|---|---|---|
| `SessionStart` | Before the first message | Add context |
| `UserPromptSubmit` | A message is sent | Hold it back, add context |
| `PreToolUse` | Before a tool call | Block, ask, allow, change the arguments, add context |
| `PostToolUse`, `PostToolUseFailure` | After a call | Replace the result, add context |
| `PreModel` | Before a request to the model | Stop it, choose another model or effort, add context |
| `PostModel` | After it, with tokens and cost | Nothing |
| `PreCompact`, `PostCompact` | Around a summary of older messages | Hold it back or say what it has to keep; add context |
| `Notification` | Gambit waits for the user | Nothing |
| `Stop` | An answer is finished | Send the model back to work |
| `StopFailure` | A turn ends without an answer | Nothing |
| `SubagentStart` | An agent starts | Stop it, add context |
| `SubagentStop` | An agent is finished | Send it back to work, replace its answer |
| `SubagentStopFailure` | An agent ends without an answer | Nothing |
| `TaskCompleted` | A team member completes a task | Refuse it |
| `PreConnect` | Before a connection to an MCP server | Refuse it, give it variables or headers |
| `PostConnect` | It is connected, its tools change, or it failed | Hide tools |
| `SessionEnd` | Gambit closes, or another conversation is opened | Nothing |

Exit code 0 goes on, 2 says no and gives the reason on stderr, anything else is a failure that is reported and passed over. Several hooks for one event run one after the other. Plugins hear of the same events. Known keys are marks such as `[hidden: NAME]` in what they get.
