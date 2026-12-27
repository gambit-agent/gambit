# Custom Agents

## Locations and precedence

Agent files are `*.md` files directly inside these directories, in precedence order (earlier wins when the id repeats):

1. `<workspace>/.gambit/agents/` - project
2. `<workspace>/.claude/agents/` - project (Claude Code compatibility)
3. `$GAMBIT_DATA_HOME/agents/` (default `~/.gambit/agents/`) - user
4. `~/.claude/agents/` - user (always `homedir()/.claude/agents`, not moved by `GAMBIT_DATA_HOME`)

- Only direct `*.md` children are scanned, and a file without frontmatter is ignored (so a README next to agents is harmless). `~/.gambit/agents/` also holds per-run subdirectories (`<runId>/transcript.jsonl`, `output.md`, `messages.json`, `agent.json`); those are not agent definitions.
- The scan is cached for 5 seconds; `/agents` and resolving an agent by name re-scan fresh.
- Built-in agents: `default`, `explorer`, `reviewer`, `worker`. A custom file cannot use one of those names.
- `/agents` lists built-ins and custom agents with scope, tools/limits, file path, and notes about ignored settings. `--agent <name>` starts the conversation as that agent (its instructions, tools, model). Agents are also delegated to by name in messages and via the agent tools.

## File format

YAML-like frontmatter between `---` lines (keys parsed at top level; block scalars `|`/`>` and block lists are supported), followed by the agent's instructions as the markdown body.

```markdown
---
name: auditor
description: Reviews changes for bugs, regressions, and missing tests. Use after code edits.
tools: read, grep, glob, bash
disallowedTools: edit, write, patchFile
model: anthropic:claude-sonnet-4-5
effort: high
maxTurns: 25
skills: project-conventions
---
You are a careful reviewer. Find real defects and missing tests.
Do not modify files.
```

### Frontmatter fields

| Field | Required | Behavior |
|---|---|---|
| `name` | No | Defaults to the file name without `.md`. Must match `^[A-Za-z0-9][\w.:-]{0,63}$` and not be `default`, `explorer`, `reviewer`, or `worker`. Invalid names skip the file with a warning. |
| `description` | **Yes** | How the model knows when to use the agent. Literal `\n` and whitespace collapse to spaces. Missing description skips the file. |
| `tools` | No | Comma/space-separated list (or `[a, b]`), default `*` (all agent tools). Names are Gambit tool ids or Claude Code/alias names (`Read`, `Grep`, `Glob`, `Bash`, `Edit`, `Write`, `WebFetch`, `WebSearch`, `Agent`, `Skill`, ...). MCP entries such as `mcp__server__tool` or `mcp__server__*` are allowed. Only `Bash(...)` supports a command limit, for example `Bash(git diff:*)`; a limit on any other tool is dropped with a note. A tool name not available to agents (`Team` tools, for example) is noted and ignored. |
| `disallowedTools` | No | Comma/space-separated list of tools to remove completely. A limit is ignored with a note (a whole tool is removed, not part of it). |
| `permissionMode` | No | `plan` restricts the agent to read-only agent tools; `default` is accepted; any other value is ignored with a note (the session's mode applies). |
| `model` | No | Model id for the agent (for example `openai:gpt-5.6`, `anthropic:claude-sonnet-4-5`, `lmstudio:...`, or an OpenRouter id). Short Claude names (`inherit`, `default`, `sonnet`, `opus`, `haiku`, `fable`, `opusplan`) and any `claude-*` id are ignored, so the agent inherits the delegating conversation's model. |
| `effort` | No | Reasoning effort. Must match `^[a-z][a-z0-9_-]{0,31}$` (known values: `ultra`, `max`, `xhigh`, `high`, `medium`, `low`, `minimal`, `none`); invalid values are ignored with a note. |
| `maxTurns` | No | Positive whole number (`1`-`999999`); model steps before the agent is stopped. |
| `skills` | No | Comma-separated (or `[a, b]`) skill names whose instructions the agent starts with. Their `allowed-tools` does not apply - the agent's own definition decides its tools. |
| `isolation` | No | `worktree` runs the agent in its own git worktree; `none` or absent runs in the shared workspace. Any other value falls back to `worktree` with a note. |

Settings that are recognized as unsupported and have no effect (a note is shown by `/agents`): `hooks`, `mcpServers`, `memory`, `background`.

### Tool availability

Agent tool ids: `read`, `glob`, `grep`, `edit`, `write`, `patchFile`, `webFetch`, `webSearch`, `bash`, `slashCommand`, `readTaskOutput`, `listTasks`, `getTaskStatus`, `waitForTasks`, `cancelTask`, `spawnAgent`, `runAgents`, `sendMessage`, `workflow`, `writeMemory`, `activateSkill`, `askUserQuestion`.

- Read-only agent tools (used by `explorer` and `permissionMode: plan`): `read`, `glob`, `grep`, `webFetch`, `webSearch`, `readTaskOutput`, `listTasks`, `getTaskStatus`, `waitForTasks`.
- Reviewer tools (`reviewer`): `read`, `glob`, `grep`, `bash`, `webFetch`, `webSearch`, task tools. No file-editing tools, slash commands or MCP tools; temporary files belong outside the repository.
- When `bash`, `spawnAgent`, or `runAgents` are available, the task tools (`readTaskOutput`, `listTasks`, `getTaskStatus`, `waitForTasks`, `cancelTask`) are added automatically so background work can be followed up.
- Built-ins: `default` has all agent tools plus everything else; `explorer` is read-only; `reviewer` reads and runs commands to prove findings without editing files; `worker` has file edit/write/bash/web/delegation/skill tools (no `workflow` or `writeMemory`) plus MCP tools (`mcp__*`).
- Unknown or unsupported entries never grant extra access; they remove or omit the tool and add a note.

### Notes on edits

- Editing an agent markdown file takes effect on the next fresh scan (within about 5 seconds, or immediately for `/agents` and name resolution). A conversation started with `--agent` resolves its agent at startup; restart to pick up a changed definition for that session.
- Keep `name` and the file name aligned; the id shown by `/agents` is the frontmatter name (or file basename).
- If an agent's `tools` list inadvertently includes `write`/`edit`/`patchFile`, it can modify the workspace; do not add write tools when the user asked for a read-only helper.
