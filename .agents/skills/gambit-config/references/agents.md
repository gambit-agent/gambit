# Own agents

If an agent needs a command that moved to the background, let it use `waitForTasks` before it answers. Each wait lasts 2 minutes by default and at most 10 minutes.

A Markdown file directly in one of these folders. The first with a name wins:

1. `.gambit/agents/` in the workspace
2. `.claude/agents/` in the workspace
3. `~/.gambit/agents/`
4. `~/.claude/agents/`

```markdown
---
name: auditor
description: Looks for bugs in a change. Use after finishing one.
tools: Read, Grep, Bash(git diff:*)
model: anthropic:claude-sonnet-5-6
effort: high
maxTurns: 20
---
Read the diff first. Report only problems you can point to in the code.
```

| Field | Meaning |
|---|---|
| `description` | Needed: when to use the agent. Without it, or without a header, the file is ignored |
| `name` | The file name unless set. Letters, digits, `_`, `.`, `:` and `-`, 64 at most. `default`, `explorer`, `reviewer` and `worker` are taken |
| `tools` | The only tools it has. Without it: all tools for agents and all MCP servers |
| `disallowedTools` | Tools to take away again |
| `model` | A model id of Gambit. `inherit`, `sonnet`, `opus`, `haiku` and ids that start with `claude-` keep the model of whoever starts the agent |
| `effort` | `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` or `ultra` |
| `maxTurns` | Most model steps, up to the usual 200 |
| `skills` | Skills whose instructions it starts with. Their `allowed-tools` does not count here |
| `isolation` | `worktree` gives it a git worktree of its own; `none` does not |
| `permissionMode` | `plan` leaves only reading tools. Others have no effect: the mode of the session applies |

`hooks`, `mcpServers`, `memory` and `background` from Claude Code have no effect. `/agents` shows a note for everything that cannot be honoured.

## Tools

- Names of Gambit or Claude Code: `read`, `viewImage`, `glob`, `grep`, `lsp`, `edit`, `write`, `patchFile`, `bash`, `writeStdin`, `webFetch`, `webSearch`, `slashCommand`, `activateSkill`, `writeMemory`, `spawnAgent`, `runAgents`, `sendMessage`, `askUserQuestion`, `readTaskOutput`, `listTasks`, `getTaskStatus`, `waitForTasks`, `cancelTask`, `runScript`.
- `Edit` and `Write` include `patchFile`; `Agent` stands for all three tools that start and reach agents.
- Only `Bash` can be limited: `Bash(git diff:*)`. Any other entry with parentheses is left out, so the agent does not get that tool.
- `mcp__github` stands for a whole server, `mcp__github__create_issue` for one tool. Plugins go the same way: `plugin__jira`, `plugin__jira__find`.
- Whoever has `bash` or can start agents also gets the tools to follow up on background work.
- An agent never gets a tool its starter does not have. For a read-only helper, leave out `edit`, `write`, `patchFile` and `bash`.

Changes apply when an agent is started the next time.
