# Agents, teams and workflows

Gambit can hand work to other agents, one or hundreds of them. Ask for it in your own words, or use the commands below.

| For | Use |
|---|---|
| One task on the side | "have an agent look into ..." or `@explorer`, `@worker`, `@reviewer` |
| Something big, with as many agents as it takes | [`/swarm`](#swarms) |
| Parts that depend on each other | [`/team`](#agent-teams) |
| The same work on up to 1,000 files or other things, or up to 50 different tasks | [a batch](#batches-scripts-and-workflows) |
| Up to 1,000 agents in steps | [`/workflow`](#batches-scripts-and-workflows) |

`Ctrl+B` shows all agents at work. `Enter` there opens the conversation of one, and `x` stops it.

![Three agents at work, and what the first one is doing](images/activity.png)

## Writing to an agent

You can keep working with an agent after it answers. Ask Gambit to follow up, for example "tell the reviewer to skip the tests" or "have it fix what it found", and it uses `sendMessage`:

- A **working** agent reads the message before its next step.
- A **finished, failed or cancelled** agent continues with everything it already knows, on the same model and in its own worktree if it still has one. This also works after restarting Gambit.
- You can also **write to an agent yourself**: open it with `Ctrl+B` and `Enter`, and type. It works the same for a working and a finished agent, and Gambit learns about it from the agent's report.
- An agent started by an older version, or cut off because Gambit exited, has no saved context and cannot continue.

Background agents report back when they finish. If a turn is running, the result joins it. If the conversation is idle, Gambit continues by itself, which uses your model without you typing anything. It stays idle after you interrupt a turn or a turn fails, until your next message. Cancelled agents do not report, and neither do agents whose conversation you have left; their output stays in Activity (`Ctrl+B`).

With `-p`, Gambit waits for background agents and lets the model act on their results before it exits.

## Swarms

`/swarm <task>` makes the agent you talk to the lead of a swarm. Use it for work that is too much for one agent: a feature across the whole stack, a migration, an audit.

```
/swarm build the billing feature: API, page, migrations, tests
/swarm poke holes in the security of this application and write me a report
```

1. **Plan.** The lead looks around, splits the work, and decides the interfaces between the parts before anyone builds.
2. **Work.** It starts specialists, each with its own part, files and context. They share a list of tasks with what depends on what, and write to each other or to everyone.
3. **Grow.** For work in many pieces it describes a kind of agent, and Gambit starts one for each task that is ready. After five tasks a fresh one takes over. Agents add the tasks they discover, so one that maps out a part of the system calls in others to go into depth, and findings bring in agents that try to refute them.
4. **Check.** The lead puts the parts together. Then agents that built none of it review them and run the tests. What they find is fixed and checked again.

**There is no limit to the number of agents.** How many work at the same time depends on the computer: about 160 with 32 processor threads, and 70 with 16 or fewer. The others follow as places become free. Agents run as many commands at once as there are processor threads. With a simulated model, a swarm of 10,000 agents and 50,000 tasks took 159 MB of memory on Linux, with 160 agents at work at once.

**It costs as much as all its agents**, and a large one can run for hours or days. `--max-cost` or a [spending limit](guide.md#costs) ends it when enough is spent.

**It waits when it has to.** When the provider is down or a usage limit is reached, the swarm rests, for a minute at first and up to half an hour later, tries with one agent, and goes on by itself. When ten agents in a row fail for a reason that does not pass, such as a wrong key or your spending limit, it stops and the lead tells you.

**It can go on later.** Tasks and results are saved while it works. If Gambit was closed, open the conversation again and tell it to go on: what is done stays done.

With `gambit -p "/swarm ..."` it runs without the user interface until the work is finished.

## Agent teams

A team is for work whose parts depend on each other: a feature with an API, a page and tests, or three explanations of a bug that have to be held against each other. Its members share a list of tasks, get the next one as soon as it is free, and write to each other. Ask for a team in your own words, or use `/team`:

```
/team add billing: one for the API, one for the page, one who tests both
```

![A team at work. The sidebar shows its tasks, who has which, and who is running](images/team.png)

- The sidebar shows the tasks and who does them. **Ctrl+B** shows the members, and you can write to each one there, or stop it. Its tasks go to the others.
- You can go on working with Gambit meanwhile, and ask it how the team is doing, to add tasks, or to stop it. One report comes at the end. Members only write to the conversation in between when you have to know something.
- Members can be built-in or [custom agents](#custom-agents) and ask for permission like any agent. Give each its own files, or its own git worktree.
- A `TaskCompleted` [hook](hooks.md) can refuse a task until, for example, its tests pass.
- A team costs as much as all its members together. For independent work, plain agents are cheaper. If Gambit was closed, ask it to go on with the team.

## Batches, scripts and workflows

**The same work on many things.** Ask for something about every file of a folder, or every item of a list, and the model uses `runForEach`: one short call, and one agent for each item, up to 1,000. It says once what to do, and what the text for one item looks like, such as `` `{item}` - {purpose} - `{function}` ``. The agents fill in the fields, Gambit puts the texts together in the order of the items, and you get the list as soon as the last agent is done. The model does not check and retype hundreds of answers first. If you asked for more than the list, such as a fix for the worst file, it goes on from there. What has no result is named.

A batch waits for its last agent, and of hundreds of requests a few get stuck at a slow host. When a request shows no sign of an answer for four times as long as others of its batch took, and for 3 seconds at least, Gambit sends it a second time and takes whichever answers first. That is one request in twenty at most, so a provider that is slow or busy does not get twice the work. The provider may charge for the abandoned request too, and that part is not in Gambit's own cost figures.

**Different tasks.** `runAgents` takes up to 50 assignments. Of both tools, 32 explorers or 16 other agents work at the same time unless told otherwise (64 at most). With `background: true` the conversation goes on, and each result is reported. `isolation: "worktree"` gives an agent its own git worktree, made from the last commit, so that parallel edits cannot collide; its result says how to review the changes and bring them over. Otherwise agents share the files, so give each its own.

With `runScript` the model writes a small Lua program that calls tools and returns only what matters. That saves a model turn for every call and keeps large outputs out of the conversation:

```lua
local missing = {}
for _, file in ipairs(lines(call("glob", { pattern = "app/**/*.ts" }))) do
  if #lines(call("grep", { pattern = "test\\(", path = file })) == 0 then missing[#missing + 1] = file end
end
return missing
```

`/workflow <task>`, or asking for one in your own words, has the model write a script that decides which agents work, on what and in which order. It suits work with many like parts, such as checking every claim in a document or going through each module of a program:

```lua
phase("Check")
return pipeline(args.claims,
  function(claim) return ask("Is this true for the code here? " .. claim, { role = "explorer" }) end,
  function(answer, claim) return ask("Try to refute this answer about '" .. claim .. "':\n" .. answer, { role = "reviewer" }) end)
```

- A workflow can have 1,000 agents, 16 at work at the same time unless told otherwise and 64 at most. It costs as much as all of them.
- A script can make any number of tool calls. `call_all` runs 64 of them at the same time and begins the next when one is done. `--max-cost` and `--max-minutes` hold for scripts, too, and you can stop one at any time.
- `maxTurns` stops an agent after so many model turns: `ask(prompt, { maxTurns = 10 })`.
- `tools` leaves an agent only some of the tools of its role: `ask(prompt, { tools = { "Read", "mcp__docs" } })`. With `tools = {}` it has none and is told nothing about the project. Use that to sum up, sort or rewrite what is in the prompt: it costs far less.
- In Normal mode Gambit shows the script and asks once. Everything a script or its agents do goes through your rules, hooks and mode.
- Lua has no access to files, programs or the network except through tools, and there are limits on steps and memory.
- `Ctrl+B` shows a workflow with its agents. `x` or `/workflow stop` stops it, and `/workflow edit <change>` changes the last script and runs it again.

## Custom agents

A custom agent is a markdown file: the frontmatter sets its limits and the body is its instructions. The model delegates to it by name through `spawnAgent`, `runAgents`, `runForEach` or a workflow when a task matches its description, or when you ask for it. `/agents` lists what was found, with each agent's limits.

Type `@` and a name anywhere in a message to choose the agent yourself, for example `have @reviewer check the parser`. The built-in `@explorer`, `@worker` and `@reviewer` work too. Gambit still writes the agent's prompt from your message, and continues an earlier run when you follow up on it. A file or prompt template with the same name takes precedence; `@agent-reviewer` always means the agent.

```markdown
---
name: auditor
description: Audits a diff for bugs. Use after finishing a change.
tools: Read, Grep, Bash(git diff:*)
model: openai/gpt-6-astra
effort: high
maxTurns: 20
---
Read the diff first. Report only problems you can point to in the code.
```

Gambit reads `.gambit/agents/` and `.claude/agents/` in the project, then `~/.gambit/agents/` and `~/.claude/agents/`. The first file with a given name wins. `default`, `explorer`, `reviewer` and `worker` are built in and cannot be replaced.

| Field | Meaning |
|---|---|
| `description` | Required. Tells the model when to use the agent. |
| `name` | Defaults to the file name. |
| `tools` | [Tools](guide.md#built-in-tools) it may use. Defaults to all agent tools and those of MCP servers. A list needs to name MCP tools: `mcp__github` for a whole server, `mcp__github__create_issue` for one tool. An agent never gets a tool the caller does not have. `Bash` includes `writeStdin`. |
| `disallowedTools` | Tools to remove from that list, such as `mcp__github`. |
| `model` | A Gambit model id, such as `openai/gpt-6-astra` or `anthropic:claude-opus-5-6`. Defaults to the current model. |
| `effort` | Reasoning effort. Defaults to the current one. |
| `maxTurns` | Model turns before it is stopped. The result says when that happened. |
| `skills` | Skills whose instructions it starts with. |
| `isolation` | `worktree` gives it its own git worktree. |

### Run a conversation as an agent

`gambit --agent auditor` runs the whole conversation as that agent, with its instructions, tools, model, effort, skills and turn limit. The footer shows its name. It works with `-p`, `-c` and `-r`, and with the built-in agents: `gambit --agent explorer` cannot change files or run commands, and `gambit --agent reviewer` can read and run commands but cannot edit files.

- It is only told about the tools it has, and a call of any other is refused.
- Its limits also apply to agents it starts. Commands you type yourself with `!` are not limited.
- An agent without a `tools` list gets every tool, including MCP ones. One with a list gets MCP tools only if the list names them, such as `mcp__github`.
- `--model` and, with `-p`, `--effort` come before the agent's own. `/model` still changes the model. `isolation` has no effect.
- The choice is not saved with the conversation. Pass `--agent` again when you resume it.

### Claude Code agents

Claude Code's agent files work with these differences:

- Its model names (`sonnet`, `claude-…`) use the current model.
- `permissionMode: plan` gives the agent only read-only tools. Other modes have no effect.
- `hooks`, `mcpServers`, `memory` and `background` have no effect, which `/agents` points out. Agents use the MCP servers set up in Gambit instead.
- Only `Bash` can be limited with parentheses. Another tool with a limit, such as `Read(src/**)`, is left out.
