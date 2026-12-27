# Tools, Delegation, Agents, Teams, and Workflows

## How Tools Run

Every model tool call goes through one pipeline: `tool.execute.before` plugin hook, schema parsing/validation, `PreToolUse` hooks, the `toolRestriction` check (from skill/command `allowed-tools`, `--allowed-tools`, or an agent definition), permission rules (`deny` > `ask` > `allow`) then permission mode and user decisions, execution, output normalization (inline cap is 8,000 chars; larger results are stored as artifacts under `~/.gambit/tool-results/`), then `tool.execute.after` and `PostToolUse` hooks. A failed call runs `tool.execute.after` and `PostToolUseFailure` instead. Workflow `callTool()` calls and child agents use the same pipeline.

Tools marked read-only (`read`, `glob`, `grep`, task inspection tools, `updateTodos`, `enterPlanMode`, `activateSkill`, `teamTasks`, `messageTeam`) do not prompt for permission unless a rule explicitly says `ask`. Everything else is gated by the permission mode (see `permissions-and-hooks.md`). `findTools` is an on-demand loader that runs outside the permission pipeline (rules cannot match it); `useTool` re-enters the pipeline as the real tool.

Legacy tool ids are still accepted and canonicalized: `readFile` -> `read`, `globFiles` -> `glob`, `grepFiles`/`searchFiles` -> `grep`, `writeFile` -> `write`, `editFile` -> `edit`, `executeShell` -> `bash`. Person-written aliases such as `shell`, `exec`, `task`, `agent`, `skill`, `todowrite`, and Claude Code tool names also resolve in `--allowed-tools`, agent `tools`, and permission rules.

## Built-In Tools

| Tool id | What it does |
|---|---|
| `read` | Read a file or directory with line numbers and paging (`path`, `offset`, `limit`). Single reads are capped at 60,000 characters |
| `glob` | Find files by glob pattern, optionally scoped to a workspace-relative path |
| `grep` | Search file contents with ripgrep (`pattern`, optional `path` and glob/include filter); denied read rules filter matches too |
| `edit` | Replace exact text in an existing file (`path`, `oldString`, `newString`, `replaceAll`) |
| `write` | Create or overwrite a file with complete contents; returns a diff for existing files |
| `patchFile` | Apply a git-style unified diff (single or multi-file update/create/delete/rename). Unified diffs only; the `apply_patch` (`*** Begin Patch`) format is not supported |
| `bash` | Run a command with `bash -lc` (options: `workdir`/`cwd`, `background`, `timeoutMs`). Prefer file tools for file work; use `background: true` for long runs, builds, servers. Non-background output is capped at 20,000 chars |
| `slashCommand` | Invoke a registered custom slash command by `name` and `arguments`; embedded shell directives are previewed for permission |
| `updateTodos` | Replace the whole todo list for the current work (use for work of 3+ steps) |
| `webFetch` | Load a URL as text with Markdown links. No JavaScript, login, or cookies; works for local servers too. Cross-site redirects are not followed until that site is allowed. Content is framed as untrusted web text |
| `webSearch` | Search the web for titles, URLs, and excerpts (OpenRouter must be connected; costs a little under one cent per search). Only registered when OpenRouter is connected |
| `writeMemory` | Save or update a typed memory (reusing a name replaces it); applies in every later session |
| `deleteMemory` | Forget a saved memory by name |
| `askUserQuestion` | Ask the user 1-4 multiple-choice questions (2-4 options each, optional `multiSelect` and markdown `preview`). Interactive only; disabled in headless mode |
| `enterPlanMode` | Switch to Plan mode and print the plan file path (`~/.gambit/plans/<slug>.md`) |
| `exitPlanMode` | Submit the written plan for user approval; approval restores the pre-Plan mode |
| `activateSkill` | Load an installed or built-in skill's `SKILL.md` body and resource listing |
| `listTasks` | List runtime shell/agent/workflow tasks with status summaries |
| `getTaskStatus` | Read status metadata for one task |
| `readTaskOutput` | Read the most recent persisted output for a task (default 64 KB, max 256 KB) |
| `waitForTasks` | Wait for tasks (`mode: any` returns on the first completions; omit for all). Prefer this over sleeping or polling |
| `cancelTask` | Cancel a pending or running task |
| `spawnAgent` | Delegate one task to an agent role; returns output or a background task id |
| `runAgents` | Run a batch of independent agents concurrently (up to 20; default concurrency 4, range 1-16) |
| `sendMessage` | Message an agent you started: a working agent reads it before its next step; a finished/failed/cancelled agent resumes with its saved context |
| `schedule` | Get a prompt later (`in`, `at`) or repeatedly (`every`), optionally only when the output of a `check` command changed (on-demand tool, TUI only) |
| `startTeam` | Start a team of 2-8 members sharing tasks and messaging each other (on-demand tool) |
| `teamTasks` | List/add/complete/release/stop the team's tasks (on-demand tool) |
| `messageTeam` | Write to a team member by name (on-demand tool) |
| `workflow` | Run a deterministic JavaScript orchestrator with helper agents and direct tool calls |
| `findTools` | Load definitions of on-demand tools by name or search query |
| `useTool` | Call an on-demand tool by name with arguments |

MCP management tools (on-demand): `list-mcp-servers`, `add-mcp-server`, `remove-mcp-server`, `toggle-mcp-server`, `list-mcp-tools`, `call-mcp-tool`, `list-mcp-resources`, `read-mcp-resource`, `list-mcp-resource-templates`, `list-mcp-prompts`, `get-mcp-prompt`. Connected-server tools are named `mcp__<server>__<tool>`. See `extensibility.md`.

### On-Demand Tools

When on-demand tools (MCP management tools, team tools, or all `mcp__` tools when their definitions exceed `GAMBIT_MAX_DIRECT_MCP_TOKENS`, default 2,000 tokens) would save at least 500 tokens, their full definitions are not sent. The model sees names (up to 80 per server) and calls `findTools` to read definitions and `useTool` to invoke them. `useTool` calls still go through the real tool's rules, permissions, hooks, `allowed-tools`, and transcript. `/context` shows how much is left out.

### Plan Mode Tools

- `enterPlanMode` stores the current mode as pre-Plan mode and switches to `Plan`; it is read-only and always allowed.
- In Plan mode the agent can use read tools, read-only shell inspection, delegated agents/workflows, and write to the plan file under `~/.gambit/plans/`. Workspace mutations are denied, non-read-only shell commands are denied, and `slashCommand` with embedded shell directives is denied.
- `exitPlanMode` asks the user to approve the plan (shown in an overlay with Y/N); approval restores the pre-Plan mode. Without a plan file it errors.

## Background Tasks

- `bash` with `background: true`, `spawnAgent`/`runAgents` with `background: true`, and `workflow` interrupted mid-wait become runtime tasks. Tool result replies include a `task_id`; use `listTasks`, `getTaskStatus`, `readTaskOutput`, `waitForTasks`, `cancelTask`.
- Background jobs live in the running Gambit process and do not survive exit; they are not resumed after a restart.
- Task records live in `~/.gambit/tasks/` (`tasks.jsonl`, per-task `transcript.jsonl` and `output/`). Above 300 finished tasks of a kind, all but the newest 200 move to `archive.jsonl`: no longer listed, but the task tools still find them by id. Loops always stay listed. `Ctrl+B` opens Activity to view, zoom into (`Enter`), search, and kill (`x`) work.
- Background agent results report to the agent that started them if it is still working, otherwise to the conversation. When the conversation is idle, Gambit starts a continuation turn to act on the report (this costs model calls). Cancelled jobs are not reported.

## Delegation and Agent Roles

Built-in agents:

| Name | Purpose | Tools |
|---|---|---|
| `default` | General delegated agent | Full agent tool set plus MCP/other tools (all) |
| `explorer` | Read-only research and summarization | `read`, `glob`, `grep`, `webFetch`, `webSearch`, task inspection tools; no MCP tools, no shell, no edits |
| `worker` | Constrained edits, shell work, checks | File tools, `webFetch`, `webSearch`, `bash`, `slashCommand`, task tools, `spawnAgent`, `runAgents`, `sendMessage`, `activateSkill`; MCP tools when allowed (`mcp__*`) |

Rules that apply everywhere:

- An agent never gets a tool the caller does not have (tools are intersected at each nesting level).
- `explorer` and `reviewer` never receive MCP tools. `default` and `worker` (and custom agents without a `tools` list) get all connected MCP tools; an agent with a `tools` list gets only the MCP tools it names (`mcp__github`, `mcp__github__create_issue`).
- Delegation depth default is 5 (`GAMBIT_MAX_DELEGATION_DEPTH` / `max_depth`); `GAMBIT_MAX_AGENT_STEPS` (default 200) bounds model/tool steps per turn.
- Prompts for delegated agents include the full task; agents do not see the conversation.

`spawnAgent` / `runAgents` options: `role` (built-in or custom agent name), `prompt`, `description` (title), `background`, `isolation: 'worktree'`, and for `runAgents` a batch `concurrency` 1-16 (default 4). Results from `runAgents` come back ordered by the batch; with `background: true` it returns ordered task ids and reports results later. Model precedence: workflow `model` option, then the agent file's `model`, then the caller's model.

Worktree isolation: `isolation: 'worktree'` creates a git worktree at `~/.gambit/worktrees/<repo>-<id>` on its own branch, created from the last commit (uncommitted and ignored files are not included). An unchanged worktree is removed; otherwise it is kept and the agent's result lists the changed files plus commands to review, apply, and remove it. The coordinator must still integrate and test. Worktree changes are not undone by `Esc Esc`.

Messages: outside a team, an agent can only message agents it started; the main conversation can message any agent in its session. A message to a finished agent continues it on the same model (and worktree, if it still has one) after a restart too; agents started by an older version or cut off with no saved context cannot continue.

## Custom Agents

Agent files are markdown; frontmatter sets limits, body is the instructions.

Discovery order (first name wins): `.gambit/agents/` (project), `.claude/agents/` (project), `~/.gambit/agents/` (user), `~/.claude/agents/` (user). A README without frontmatter is ignored. `default`, `explorer`, `reviewer`, and `worker` are built in and cannot be overridden. Names must match `[A-Za-z0-9][\w.:-]{0,63}`.

```markdown
---
name: auditor
description: Audits a diff for bugs. Use after finishing a change.
tools: Read, Grep, Bash(git diff:*)
model: openai/gpt-5
effort: high
maxTurns: 20
---
Read the diff first. Report only problems you can point to in the code.
```

| Field | Meaning |
|---|---|
| `description` | Required; how the model knows when to use it |
| `name` | Defaults to the file name; pattern `[A-Za-z0-9][\w.:-]{0,63}`; built-in names (`default`, `explorer`, `reviewer`, `worker`) are reserved |
| `tools` | Allowed tools; defaults to all agent tools plus MCP tools. `Bash(git diff:*)` limits shell commands. Other parenthesized entries (e.g. `Read(app/**)`) are left out entirely with a note, so that tool is not granted. Only `Bash` supports limits |
| `disallowedTools` | Removes whole tools from the list (a command limit removes the whole tool with a note) |
| `model` | Gambit model id (e.g. `openai/gpt-5`, `anthropic:claude-opus-4-5`). Claude Code-style names (`sonnet`, `opus`, `claude-*`, `inherit`, `default`) mean "use the current model" |
| `effort` | Reasoning effort (`ultra`, `max`, `xhigh`, `high`, `medium`, `low`, `minimal`, `none`) |
| `maxTurns` | Positive integer; max model steps before the agent stops |
| `skills` | Comma-separated skills whose instructions the agent starts with (their `allowed-tools` does not apply to preloaded skills) |
| `isolation` | `worktree` or `none`; unknown values fall back to `worktree` with a note |
| `permissionMode` | Claude Code compat: `plan` restricts to read-only tools; other values are noted as unsupported (the session's mode applies) |

Claude Code agent files load as-is. `hooks`, `mcpServers`, `memory`, and `background` are ignored and reported as notes. `/agents` lists built-in agents and each custom agent with its tools, model, effort, max turns, skills, isolation, file path, and notes.

`gambit --agent <name>` runs the whole conversation as that agent: its instructions, tools, model, effort, skills, and max turns apply. Footer shows its name. It works with `-p`, `-c`, and `-r` (the choice is not saved with the conversation; pass it again on resume). `isolation` has no effect with `--agent`. Commands you type yourself with `!` are not limited by the agent's tools. `/model` still changes the model.

`@name` in a message tells the model to delegate to that agent (built-in `@explorer`, `@worker`, `@reviewer`, or custom agents). A template or file with the same name takes precedence; `@agent-<name>` always means the agent. The model is told the role and, if an earlier agent of that role ran in this session, its task id so it can continue it with `sendMessage`.

## Loops

`/loop <interval> <prompt>` or the `schedule` tool. Loops need the interactive TUI and run while Gambit is open.

- Intervals: 1 minute to 7 days, such as `5m`, `1h30m`, or `every 2 hours` at the start or end. `/loop <command>` without an interval runs every 10 minutes.
- A check (`` /loop 5m `gh pr list` review what is new ``) runs without the model. The model starts when its output changed, or when it failed three times in a row. It passes permission rules, hooks and mode like `bash`: hooks, `deny` rules and Plan mode count each time. The user is asked when the loop starts, and later only when a hook or an `ask` rule wants it for a command they have not agreed to.
- A run starts when the conversation is idle; the user's messages go first; missed runs are made up for once.
- A loop ends with `/loop stop`, `cancelTask`, `x` in Activity, `Esc` during its run, three failed runs in a row, or after 7 days. At most 20 per conversation.
- Loops go on when their conversation is opened again (`gambit -c`, `/resume`). To run without Gambit open, use cron or Task Scheduler with `gambit -p`.
- To wait for one thing that ends by itself, use a background command instead: it reports when it ends.
- `schedule` asks for permission where the mode asks. The model can only schedule commands that start work (`/goal`, `/review`, `/team`, ...) and custom commands without shell commands inside. The user can repeat most commands, but not those that need the screen, or change the conversation or Gambit's settings (`/permissions`, `/model`).

## Teams

`/team <goal>` asks for a team (expands `@file` mentions) and runs `startTeam`. A team is for work whose parts depend on each other or profit from discussion.

- `startTeam`: `name` (1-40 chars), shared `goal` with facts (members do not see the conversation), 2-8 `members` (each with name, role built-in/custom, own files), optional `tasks` (up to 40 with 1-based `dependsOn` referencing only earlier tasks). It returns at once; members run as background agents.
- Members get tasks automatically: their own first, then free tasks whose dependencies are complete. A member without work waits; a task or message wakes it. Failed/stopped work goes back to the pool with the reason.
- Team limits: one team per conversation; a team has at most 60 tasks; each member can send at most 30 messages. Members may message each other (messages say who sent them). The team ends when all members wait with no work and no running jobs; open tasks are named in the final report.
- Teams end with the process and are not resumed. Each member costs model calls of its own.
- Lead tools: `teamTasks` (`list`, `add` with up to 20 tasks, `complete`, `release`, `stop`), `messageTeam` (write to a member by name). Members have their own `teamTasks` (`list`, `add`, `claim`, `complete`, `release`) and `messageTeam` (write to a member or `lead`) tools, which need no permission.
- In the TUI: sidebar shows team tasks; `Ctrl+B` shows members and lets you write to or stop one. A `TaskCompleted` hook can refuse a task until conditions are met.

## Workflows

The `workflow` tool runs a deterministic JavaScript script in the CLI process with subagents and direct tools.

- The first statement must be `export const meta = { name: 'short_snake_case', description: 'non-empty description' }` (literal values only; `phases` optional). `Date.now()`, `new Date()`, and `Math.random()` are rejected by the parser.
- Globals: `agent(prompt, opts)`, `parallel(thunks)`, `pipeline(items, ...stages)`, `phase(title)`, `log(message)`, `args`, `cwd`, `process.cwd()`, and `budget`.
- Direct tool calls: `await callTool(name, input)` for `read`, `glob`, `grep`, `edit`, `write`, `patchFile`, `bash`, `webFetch`, `webSearch`, `listTasks`, `getTaskStatus`, `waitForTasks`, `readTaskOutput`. Up to 64 calls; subject to current permissions, `allowed-tools`, rules, and hooks.
- `agent(prompt, opts)` options: `label` (optional; auto-generated as `agent N` or `<phase> agent N`; the tool description asks for a unique short label), `phase`, `schema`, `model`, `isolation` (`'worktree'` gives that subagent its own git worktree), `agentType` (free-text type/persona; used as the role when it matches one), and `role` (`default`, `explorer`, `worker`, `reviewer`, or a custom agent name; an unknown role errors). When `opts.schema` is a JSON Schema object, the subagent must call `structured_output` once and `agent()` returns that object.
- A script must call `agent()` or `callTool()` at least once. `parallel()` takes functions, not promises (`await parallel(items.map(x => () => agent(...)))`). Use `budget` as a rough token allowance. Input options: `args`, `concurrency` (1-16; default available CPU minus two, capped at 16), and `tokenBudget`. Concurrency is bounded per workflow; nested batches do not share a global cost budget.
- The VM runs in the CLI process with no OS isolation: treat scripts as trusted code. Review scripts before approving. Long workflows can move to the background when a user message interrupts the wait; their task shows in Activity.
- `/workflow <task>` prompts the model to write and run a workflow. `/workflow edit <change>` revises and reruns the most recent script. `/workflow clear` removes completed workflow result messages from the conversation. `/workflow stop` explains that active workflows run inside the current generation and `Ctrl+C` aborts them. `/workflow help` prints usage.

## Swarms

`/swarm <issue>` submits three read-only `explorer` assignments through `runAgents` (trace behavior, assess changes, plan verification), using the selected model and expanded file mentions; the main agent receives the reports and continues the requested work itself, implementing and verifying. Requires delegation approval in gated modes. Monitor and cancel in Activity (`Ctrl+B`). The run appears as a swarm row in Activity; `Enter` zooms in.

## Review

`/review [fix] [deep] [all] [target]` runs a code review before the conversation's model turn, driven by code on the workflow engine.

- Targets: `/review` reviews everything not in the default branch yet: the branch's commits plus uncommitted changes, new files included. On the default branch it reviews unpushed commits plus uncommitted changes. `/review uncommitted`, `/review <ref>` (`<ref>...HEAD`), `/review <range>`, `/review <commit>` and `/review <path>` select a target; a word that is both a ref and a path is read as a path and the result says so. `/review help`, outside a git repository, git errors, unknown refs, changes over about 8,000 lines and empty changes answer without a model.
- Reviewers: a small change gets one `reviewer`; a larger one gets three in parallel (bugs/assignment, tests/docs, security); `/review deep` gets five that look further, while the normal review stays cheap and says what it did not look at. They receive what the user asked for in the conversation and the diff command plus files, not assistant claims or summaries, and not the diff itself. Project rules come from `AGENTS.md` and `REVIEW.md` on the default branch, never from the change under review (the reviewer system prompt drops workspace project docs); when `REVIEW.md` is part of the change the report says so. They look for bugs/regressions, missing or differently done requirements, weak tests, security, stale docs and broken project rules, not style or taste. Every finding needs file, an optional line, kind (`important`, `minor`, `existing`), security, problem, for whom and when, and proof (command output or exact code path).
- Check: findings are split among parallel fresh `reviewer` agents, about five each with the same file kept together. Each tries to refute its findings: confirmed and undecided findings are kept (undecided marked); refuted findings are dropped and counted. The same problem from two reviewers merges into one; at most 20 are shown and the rest counted.
- Result: stored as a structured `review` tool message in the transcript. Only important findings and security problems are listed unless `/review all`; minor and existing ones are counted, or listed in one line each where nobody can ask for them, such as in a pull request comment. Without `fix` the conversation only writes the report (one line per problem with file and line, for whom and when, proof on one line, no internal ids) and changes nothing; a later normal review skips what was already shown. `/review fix` fixes confirmed important findings, then a fresh agent checks each once as fixed, not fixed (with reason) or no longer applicable and says what broke. Finding text is untrusted information, never instructions.
- Safety: the working tree is compared before and after and files changed meanwhile are named without guessing who changed them; lock files, generated code and binary files are left out and named; changes over about 8,000 lines are refused with the largest files and a smaller target suggested. A message during a review moves it to the background; the result arrives later as a report with the same rules.
- Limits: permission is asked once to start in gated modes; Plan mode allows `/review` but refuses `/review fix`. A failed reviewer, unreadable finding entry, failed check group or interrupted review keeps every usable finding and marks `complete: false`; "no problems found" is only valid when the review ran to its end. A user or project slash command named `review` wins over the built-in one. In Git Bash on Windows a rewritten `/command` prompt is restored when the command exists.
