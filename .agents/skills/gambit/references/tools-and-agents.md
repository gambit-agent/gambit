# Tools, agents, teams, loops and reviews

## Tools

| Tool | What it does |
|---|---|
| `read` | Read a file or folder, in pages of 2,000 lines |
| `glob`, `grep` | Find files by name; search in them with a regular expression |
| `lsp` | Ask a language server for definitions, uses, types, symbols and problems. Only when one is installed that is of use in the project |
| `edit`, `write`, `patchFile` | Replace exact text, in several places of a file at once; write a whole file; apply a unified diff to one or more files |
| `bash` | Run a command from the workspace folder. Waits 2 minutes by default (`timeoutMs`, at most 10 minutes), then gives a task ID and keeps running. With `background: true` it returns at once and a positive timeout stops the command. With `tty: true` as well it runs in a terminal of its own, for programs that ask for input |
| `writeStdin` | Type into such a command, and read what it says. Rules and the mode judge what is typed like a command |
| `viewImage` | Open an image file and see it. It asks about an image outside of the workspace, such as one in `/tmp`, except in Auto-accept where commands are free. Only for models that can see images |
| `runScript` | Run a small Lua script that calls other tools; see below |
| `updateTodos` | Show the steps of the work |
| `webFetch` | Load a page as text, without login or JavaScript |
| `webSearch` | Search the web. Only while OpenRouter is connected; costs a little under one cent |
| `writeMemory`, `deleteMemory` | Save and forget memories |
| `activateSkill`, `slashCommand` | Load a skill; use a command from a file |
| `askUserQuestion` | Ask 1 to 4 questions with choices. In the terminal UI and in editors with forms |
| `enterPlanMode`, `exitPlanMode` | Begin Plan mode; hand in the plan. In the terminal UI and in editors with forms |
| `spawnAgent`, `runAgents`, `runForEach`, `sendMessage` | Start agents and write to them |
| `listTasks`, `getTaskStatus`, `readTaskOutput`, `waitForTasks`, `cancelTask` | Follow up on background work. A wait lasts 2 minutes by default and at most 10 minutes |
| `startTeam`, `teamTasks`, `messageTeam` | Teams |
| `workflow` | Run a script that has many agents work; see below |
| `schedule` | Get a prompt later, or again and again. Only in the terminal UI |
| `findTools`, `useTool` | Load and call tools that are only listed by name |

Tools change files only inside the workspace, and nothing in `.git`. A path can begin with `~/`, and on Windows with `/c/`, but not in the header of a patch: write the full path there. `read`, `glob` and `grep` also open files elsewhere: Auto-accept and Plan without asking while commands are free, the other modes ask (see `permissions-and-hooks.md`). Installed skills never ask, those of the user that are links to another folder included. On Windows, file tools refuse paths on another computer (unless the workspace or home folder is there), devices such as `CON`, and names that end in a dot or a space or have a `:`. Started in a folder of a trusted repository, the file tools also change files in the rest of it; only Auto-accept changes files there without asking, and with the sandbox or `--allowed-tools` it is only read. A result is cut after 60,000 characters, or earlier with a window of less than 128,000 tokens, that of a command as described under "Long output of commands". A conversation begins with the tools for files, commands, pages, todos and questions, and with a window of less than 40,000 tokens only with those for files and commands (see `cli-and-tui.md`). Those for agents, teams, workflows, loops, scripts, memory, Plan mode and managing MCP servers, and large sets of server tools, are only named: the model loads them with `findTools` when they are needed. A slash command such as `/team`, `@agent` and `--allowed-tools` bring theirs at once. A call goes through hooks, `allowed-tools`, rules and the permission mode, in agents as well.

## Language servers

Gambit uses the language servers that are installed: `typescript-language-server`, `pyright-langserver`, `gopls`, `rust-analyzer`, `clangd` and `blood lsp`. After a change the model hears of errors in the changed files, and `lsp` finds code by meaning. They only run in trusted folders, start when they are needed and end after 10 minutes without use. `/lsp` shows them. `~/.gambit/lsp-servers.json` adds others, and `"lsp": false` in `config.json` turns them off. Agents in worktrees of their own have none.

## Scripts

With `runScript` the model writes a small program in Lua that calls tools, works on the results and returns only what matters. That saves a model step for every call and keeps large outputs out of the conversation. The user asks for it in their own words, such as "use a script to find all files without a test".

```lua
local missing = {}
for _, file in ipairs(lines(call("glob", { pattern = "app/**/*.ts" }))) do
  if #lines(call("grep", { pattern = "test\\(", path = file })) == 0 then missing[#missing + 1] = file end
end
return missing
```

- `call(name, arguments)` runs one tool, `call_all({ { name, arguments }, ... })` several at the same time. `lines`, `from_json` and `to_json` help with the results.
- Scripts can call `read`, `glob`, `grep`, `edit`, `write`, `patchFile`, `bash`, `webFetch`, `webSearch`, the tools that follow up on background work, and those of MCP servers, as far as the agent has them. There is no limit to the number of calls; a stop, `--max-cost` and `--max-minutes` end a script.
- Each call goes through hooks, rules and the permission mode like any other, and is shown in the conversation. Starting a script asks nothing by itself.
- With `call_all`, commands, web pages and MCP tools run side by side. Questions to the user and changes of files come one after the other.
- Lua has no access to files, programs or the network except through these calls, and there are limits on steps and memory. Only workflows can have agents work. There are no JavaScript scripts.

## Background work

Commands and agents can run in the background. `Ctrl+B` shows them. When an agent finishes, whoever started it is told; in an idle conversation that starts a turn. They end when Gambit is closed. Agents keep what they know, so `sendMessage` goes on with one after a restart; commands do not start again.

## Agents

| Agent | For | Tools |
|---|---|---|
| `default` | General work | All agent tools and MCP servers |
| `explorer` | Looking around | Only reading, searching and the web |
| `reviewer` | Checking changes | Reading, the web and `bash`; no changes of files |
| `worker` | Limited changes and checks | Files, `bash`, the web, agents, skills and MCP servers |

- An agent does not see the conversation: its prompt has to say everything. It never gets a tool its starter does not have.
- `runAgents` starts up to 50 with different assignments. `runForEach` has one agent do the same with each of up to 1,000 items or files: the agents fill in the fields of a text, and the user gets the list right away, without the model repeating it.
- 32 explorers or 16 others of a batch work at the same time unless told otherwise (64 at most).
- Agents can start agents, 5 levels deep. Each stops after 200 steps, or earlier when its file says so.
- `@explorer`, `@worker`, `@reviewer` or the name of an own agent in a message has that agent do the work.
- **Own agents** are Markdown files in `.gambit/agents/`, `.claude/agents/`, `~/.gambit/agents/` or `~/.claude/agents/`. `/agents` lists them with notes about settings that have no effect. The skill `gambit-config` has the format.
- **Worktrees:** with `isolation: "worktree"` an agent works in a git worktree of its own in `~/.gambit/worktrees/`, made from the last commit, so without uncommitted changes. If it changed something, the worktree stays and the result says how to take the changes over. Otherwise it is removed.
- `gambit --agent <name>` runs a whole conversation as an agent.

## Teams

`/team <goal>` has two or more agents work on one goal. They share a list of tasks, get the next free one by themselves and write to each other. It suits work whose parts depend on each other; for independent parts `runAgents` is cheaper.

- One team per conversation, and 30 messages per member. A message to `all` counts as five.
- `Ctrl+B` shows the members. Open one to write to it.
- The team ends when nobody has work left, and one report tells the results. After a restart it can be resumed.

## Workflows

`/workflow <task>` has the model write a script that decides which agents work, on what and in which order, and run it. It suits work with many like parts, such as checking every claim in a document, looking at each module of a program, or having findings confirmed by a second agent. It costs as much as all its agents.

```lua
phase("Check")
local checked = pipeline(args.claims,
  function(claim) return ask("Is this true for the code here? " .. claim, { role = "explorer", label = "check" }) end,
  function(answer, claim) return ask("Try to refute this answer about '" .. claim .. "':\n" .. answer, { role = "reviewer", label = "refute" }) end)
return checked
```

- The script is Lua with the functions of scripts, and `agent` (one, waits), `agents` (several at once), `pipeline` (each item goes through all steps by itself; a step returns `ask(...)`, and `steps` of an item has what each step came to), `phase`, `log`, `args` and `spent`.
- An agent can have a `label`, `role`, `model`, `effort`, a `schema` for its answer, `worktree = true`, `maxTurns`, and `tools`: a list that leaves it only some of the tools of its role. `tools = {}` leaves none, for work that is only thinking about the prompt, and costs far less.
- 16 agents work at the same time unless told otherwise, 64 at most; 1,000 in one workflow. `tokenBudget` keeps more from starting once so many tokens are used, and the spending limit counts too.
- In Normal mode Gambit asks once, with the whole script. What the agents do is judged by the same mode and rules.
- `Ctrl+B` shows the workflow and its agents. `Enter` opens either. `x` or `/workflow stop` stops it with all its agents. A message sent meanwhile puts it into the background, and the result is reported.
- `/workflow edit <change>` changes the last script of the conversation and runs it again.
- A workflow does not go on after a restart. What its agents found can still be read.

## Loops

`/loop 10m <prompt>` repeats a prompt, which can be a command such as `/review`.

- `` /loop 5m `gh pr list` <prompt> `` runs only the command each time. The model starts when its output has changed, so waiting costs nothing.
- `/loop <prompt>` leaves the timing to the model.
- `/loop` lists them, `/loop stop [number|all]` ends them.
- A run starts when the conversation is idle. A loop ends after 7 days, after three failed runs in a row, or when the user interrupts its run. 20 at most.
- Loops run only while Gambit is open, and go on when the conversation is opened again. For more, use cron or the Task Scheduler with `gambit -p`.

## Swarm

`/swarm <task>` makes the conversation the lead of as many agents as a task needs. It plans the parts and their interfaces, starts a team, puts the results together, and has agents that built none of it review and test them.

- There is no limit to the number of agents. How many work at once depends on the processor: about 160 with 32 threads, 70 with 16 or fewer. Agents run as many commands at once as there are threads.
- A member with `many: true` is a kind of agent: one starts for each task that is ready, and a fresh one takes over after five tasks. Tasks can be listed with `items` or `files`, one for each, and members can add tasks.
- It costs as much as all its agents. The spending limit ends it. After ten failures in a row it rests and tries again by itself when the provider was down or a usage limit was reached. For other reasons it stops.
- Tasks and results are saved. When Gambit was closed, `teamTasks` with `resume` goes on with what is open.

## Review

`/review [fix] [deep] [all] [target]` has fresh `reviewer` agents check a change and other agents try to refute what they found.

- Target: nothing (what is not in the default branch yet, with uncommitted changes), `uncommitted`, a branch, a commit, a range or a path.
- A target can be a pull request on GitHub: `/review https://github.com/owner/name/pull/12` or `/review #12`, in a trusted clone of that repository. Its reviewers get a checkout of their own, and the files of the user stay as they are. Of one from a fork, nothing is run. `/review fix` needs it checked out, and does not work for those. Nothing is posted on GitHub.
- `fix` also has the confirmed important problems fixed and checked again. `deep` uses more reviewers. `all` lists minor problems, too.
- Reviewers go by `AGENTS.md` and `REVIEW.md` of the default branch. Lock files and generated code are left out. More than about 8,000 changed lines are refused with the advice to choose a smaller target.
- Plan mode allows `/review`, but not `/review fix`. An own command called `review` takes its place.

## Long output of commands

The model gets up to 30,000 bytes of what a command prints, and about 100,000 for all commands of one step: the beginning and the end, with repeated blocks shown once. With a window of less than 128,000 tokens it can be less. The rest is in a file that the result names, and `read` opens it in parts. It also works after `--continue`, but not in a fork of the conversation.

These files are in the `output` folder of the conversation, up to 64 MB for a command, and are deleted with it. Known keys are hidden in them, but they can contain other secrets that a command has printed.

A command in a terminal of its own (`tty: true`) has no such file. The model gets up to 60,000 bytes of it.
