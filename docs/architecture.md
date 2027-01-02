# Architecture

How Gambit is put together. Guides for parts of it: [`acp.md`](acp.md), [`hooks.md`](hooks.md),
[`mcp.md`](mcp.md). What is missing, and why packages were or were not used, is in
[`blood-project-plan.md`](blood-project-plan.md).

## Overview

```mermaid
flowchart TD
  APP["gambit.app<br/>reads the arguments"]
  TUI["gambit.tui<br/>terminal UI"]
  CLI["gambit.cli<br/>gambit -p, gambit trace"]
  ACP["gambit.acp<br/>gambit acp"]
  UPD["gambit.update<br/>install, update"]
  LAUNCH["gambit.launch<br/>startup, commands, start of a turn"]
  AGENT["gambit.agent<br/>turn loop and board"]
  TOOLS["gambit.tools, web, mcp, script"]
  GUARD["gambit.permissions, hooks"]
  MODELS["gambit.providers, accounts"]
  KEYS["gambit.secrets"]
  PATHS["gambit.paths<br/>where a path leads"]
  SAVED["gambit.session, usage, changes, memory, trace"]

  APP --> TUI
  APP --> CLI
  APP --> ACP
  APP --> UPD
  TUI --> LAUNCH
  TUI --> UPD
  CLI --> LAUNCH
  ACP --> LAUNCH
  LAUNCH --> AGENT
  AGENT --> TOOLS
  AGENT --> GUARD
  AGENT --> MODELS
  LAUNCH --> SAVED
  TOOLS --> KEYS
  MODELS --> KEYS
  SAVED --> KEYS
  TOOLS --> PATHS
  GUARD --> PATHS
  KEYS --> PATHS
```

The three front ends share everything below `gambit.launch`. Each implements the service `Frontend`
of `gambit.agent`: showing events, answering whether a call may run, asking the user, and saying
whether to stop. `Model` is the other service of the turn loop, so tests run whole turns without a
network.

## Packages

| Package | Job | Built on |
|---|---|---|
| `gambit.host` | What the environment says: the home folder, and which `bash` | `gambit.paths` |
| `gambit.paths` | Path rules of the host, project root. Reads no environment. `locate` gives each file its one name, or refuses it, before rules and tools look at it | `std.path` |
| `gambit.files` | Text files people edit too, with a YAML header | `yaml` |
| `gambit.config` | `.env`, environment and `~/.gambit` settings | `config` |
| `gambit.secrets` | Which keys there are, a mark in the place of each in what the model and the disk get, and the key back in files | `regex`, `std.hot` |
| `gambit.providers` | Models of all providers behind one request and one answer: chat completions, OpenAI's responses, Anthropic's messages, Ollama's chat, Bedrock's Converse | `http`, `crypto`, `s3.sigv4`, `schedule`, `std.Json` |
| `gambit.accounts` | Keys and logins, ChatGPT sign-in, lists of models with windows and prices | `http` |
| `gambit.tools` | What the model can do. One struct per tool gives parser and JSON Schema | `walk`, `regex`, `diff`, `std.JsonSchema` |
| `gambit.web` | Loading web pages as text, and searching the web | `http`, `html`, `std.url` |
| `gambit.lsp` | Client for language servers: errors in changed files, and the tool `lsp` | `gambit.pipes` |
| `gambit.pipes` | Programs that are spoken to over their standard input and output | `std.sys` |
| `gambit.mcp` | Client for MCP servers, with signing in: the connections of all agents, on top of Blood's client | `mcp.client`, `mcp.tasks`, `mcp.oauth`, `jsonrpc`, `http` |
| `gambit.memory` | Saved memories, and how the model is told | |
| `gambit.script` | Scripts of the model that call tools | `lua` |
| `gambit.skills` | Installed and built-in skills and their instructions | `html` |
| `gambit.pack` | Puts the built-in skills, the page of `gambit trace` and the schemas of the tools into the source. Only for working on Gambit | |
| `gambit.prompt` | System prompt: built-in text, workspace, project docs, environment. The built-in text is put together from what the run has (`lean.blood`), and in `gambit -p` without what needs someone at the screen | |
| `gambit.mentions` | `@file` in a message: suggesting and attaching | `walk`, `fuzzy` |
| `gambit.permissions` | Modes, rules, trust, reading shell commands | `walk` globs |
| `gambit.guardian` | Auto-review: a model that judges a call before the user is asked | |
| `gambit.sandbox` | The OS sandbox for the model's commands: policy, bubblewrap and seatbelt invocations, what this machine can enforce | `std.sys` |
| `gambit.compaction` | Summarizing older messages | |
| `gambit.roles` | Kinds of agents, custom agent files, git worktrees for agents | |
| `gambit.hooks` | Commands from `hooks.json` and plugins that hear of certain events, and what their answers mean | `regex` |
| `gambit.plugins` | Reading plugins, and calling their functions | `lua`, through `gambit.script` |
| `gambit.teams` | Who is in a team, its tasks, and who gets what next | |
| `gambit.loops` | Prompts that come again: times as people write them, and what each step changes | |
| `gambit.review` | What a review looks at, what its agents are told, what becomes of their findings, and what changed in a repository since the last turn | `gambit.pipes`, the `git` program, and `gh` for pull requests when it is there |
| `gambit.agent` | The turn loop, behind the `Frontend` and `Model` services, and the board: agents and commands running beside it, each in a task of its own | `std.tasks`, `std.sync` |
| `gambit.session` | Saved conversations, and searching what was said in them | `std.Uuid`, `fuzzy` |
| `gambit.bell` | Waking a task that waits, any number of times. `std.sync.WaitFlag` works only once | `std.sync` |
| `gambit.acp` | `gambit acp`: conversations inside of editors | `jsonrpc` |
| `gambit.image_ready` | An image in a form and size that models take | `image` |
| `gambit.pictures` | Images of the user: files, dropped paths, and small versions to show | `gambit.image_ready`, `image` |
| `gambit.bring` | `/import`: what Claude Code has, and what becomes of it here | |
| `gambit.commands` | Commands and templates people write as files, and filling them in | |
| `gambit.changes` | What Gambit's tools changed in files: noted on disk, listed as diffs, undone and redone | `diff`, `std.compress` |
| `gambit.usage` | What requests cost, by conversation and day, and the limit on it | |
| `gambit.trace` | Requests to models as they were sent, when the user wants them recorded, and the page that shows them | |
| `gambit.launch` | Startup, the start of a turn and commands shared by both front ends | |
| `gambit.markdown` | Markdown and code as styled lines | `md`, `syntax`, `mermaid`, `ui.tokens` |
| `gambit.app` | `gambit`, the one program: opens the UI, runs `-p`, or updates | |
| `gambit.update` | `gambit update`, and the update offered in the terminal UI | `http`, `semver`, `cli` derive |
| `gambit.cli` | `gambit -p` and `gambit trace` | `cli` derive |
| `gambit.tui` | Terminal UI | `tui`, `fuzzy`, `diff`, `git` |
| `gambit.tune` | Has clang make the program small and still fast. Only for building Gambit | |

## The program that is released

`blood build` makes every function as fast as it can be, or with `--opt z` every one as small as it can
be. The first takes a third more room, and with the second a search takes twice as long. So `make build`
and the releases go through `gambit.tune`. Blood takes it for clang, and it hands the code on to clang
with a wish for each function. `blood/tune/functions.txt` names the few where the time goes, which stay
fast, and those that run at the start. These are put next to each other, so that the system loads 1 MB
of code for the first screen and not 9. All others are made small. The program does the same either way,
and a plain `blood build gambit.app.main` works as ever.

The helper takes the clang on `PATH`, and on Windows also one that LLVM or Visual Studio has installed
elsewhere, as Blood does. If it finds none, or you want another one, set `GAMBIT_CLANG` to its path.

A list that is out of date only costs speed: a function it does not name is small. Make it again after
larger changes, best before a release. `llvm-profdata` has to be as new as the clang that Blood uses.

```sh
blood build gambit.tune.main --release -o out/tune-clang
export GAMBIT_DATA_HOME=/tmp/throwaway
BLOOD_CC=$PWD/out/tune-clang blood build gambit.app.main --release --pgo generate=/tmp/runs -o out/counting
LLVM_PROFILE_FILE=/tmp/runs/first-%p.profraw out/counting    # in a new folder: only quit
LLVM_PROFILE_FILE=/tmp/runs/start-%p.profraw out/counting    # in a trusted folder: only quit
LLVM_PROFILE_FILE=/tmp/runs/search-%p.profraw out/counting   # and so on, a name for each kind of work
out/tune-clang record /tmp/runs
```

Give each kind of work a run of its own: a long answer while it comes in, scrolling, opening a long
conversation, searches in many files, edits, scripts, images, many agents, a provider over TLS.

## A turn

1. `gambit.launch` turns what was typed into the start of a turn: a command, a skill, `@` mentions.
   Hooks may hold it back. The model is told the time, the mode, what runs in the background and what
   changed in the repository since its last turn (`blood/launch/begin.blood`). That is saved with the
   message and not put into the system prompt, where it would cost the provider's cache.
   For the same reason the system prompt and the list of tools are settled with the first request and
   kept. A new server, skill, memory or goal is told at the end (`blood/agent/start.blood`).
   What they have follows from the window of the model, and so does the length of results
   (`blood/agent/compose.blood`). A server of the user's own is asked for its window before that. The start is
   made anew when the window has become too small for it, or is no longer small.
2. `gambit.agent.run_turn` asks the model, runs the tools it calls, and goes on until it answers
   without calling any, or 200 steps are over. Between two steps it reads new messages of the user and
   reports of agents, checks the spending limit, and summarizes older messages when the window is 85%
   full, or from `compactAt` on (`gambit.compaction`). While the provider still has the conversation in its
   cache, the request for the summary begins like the last one, so that most of it is read from there.
   When the model turns a request down as too long, it summarizes too and asks again
   (`blood/agent/retreat.blood`).
   With `--max-minutes` the model is told a few times how much is left. On Linux the environment in the
   system prompt has the processors and the memory it may use, also in a container
   (`blood/prompt/capacity.blood`). That is read once and shared by agents.
3. Every event is shown and saved at once, so nothing is lost when Gambit is closed.

## A tool call

There is one way from the model to a tool, also for scripts, workflows, `useTool` and agents:

First the list of the run: an agent, `--agent` or `--allowed-tools` leaves it only some tools, and a call of any other
is refused, whatever the model was offered (`blood/agent/given.blood`). No hook, rule or answer of the user lifts that.
Then its path is written in full (`blood/tools/spelling.blood`), so that all who follow mean the same file.
For a call that reads, it is also looked up where that file really is. What is allowed later is about this place, and the
tool opens no other (`read_place` in `blood/tools/files.blood`).
Then `PreToolUse` hooks and plugins, then `allowed-tools` and the limits of the agent, then permission rules (deny, ask,
allow), then the permission mode. Where these leave the decision to the user, auto-review (`gambit.guardian`) may
answer first when it is on, and otherwise the user is asked. Then the tool runs, commands in the sandbox
(`gambit.sandbox`) when that is on. Then `PostToolUse` hooks and plugins, which can replace the result.

- Calls of one step that wait for programs or the network begin together and are finished in their order
  (`blood/agent/together.blood`). What changes files or git, and all that is quick, runs in its turn.
- Edits of the same file wait for each other (`Drafts`), so agents that work side by side lose
  nothing. What was just written is remembered instead of read again.
- What tools change is noted in `gambit.changes`, for the change viewer and for undo.
- Tools of large MCP servers, and those that most tasks do not need, are only named in a request.
  `findTools` and `useTool` load and call them. Gambit's own come in groups, each with its instructions
  (`blood/agent/subsystems.blood`).
- Keys are replaced by marks in every result before hooks, the model or the disk get it. The file tools put
  them back, and a command or server never gets a mark (`gambit.secrets`).

## The board: agents and other work beside a conversation

`Board` (`blood/agent/board.blood`) has every agent, background command, team, workflow and loop of a
conversation. A dispatcher starts them, each in a task of its own.

- **Requests** to models go over connections that stay open, each in a small task apart from the agent
  that asks. A task that has sent one takes the next, and only without one is the dispatcher called. The
  agent sleeps until its answer is complete (`gambit.bell`) and holds no thread meanwhile, so 1,000
  agents in a workflow need little memory. Instructions, tools and settings they share are kept once.
- **Requests that get stuck** are sent a second time (`blood/agent/wire.blood`). The first answer counts, and
  what the provider has billed for the other copy is added to the costs.
- **Limits:** 50 agents in one `runAgents`, 1,000 in one `runForEach`, 1,000 in a workflow, 64 of one of them at work at the same time. A team
  has no limit; how many of it work at the same time follows from the threads there can be. 5 levels
  of agents that start agents.
- **Tools of an agent** are those of its kind (`gambit.roles`), cut down to what its starter has.
  `explorer` never gets tools of MCP servers.
- **Messages.** A working agent reads them between two steps. A finished one goes on with all it knew,
  also after a restart, because its conversation is saved.
- **Reports.** The result of background work goes to the agent that started it while that one works,
  and otherwise to the conversation, exactly once. An idle conversation in the terminal UI starts a
  turn for it.
- **Commands of agents** share the processors: at most as many run at once as there are threads
  (`Board.take_core`), and one that takes longer than 10 minutes gives its place to others. Those that an
  agent starts in the background do not count, because they may be servers. After 2 minutes, or what the
  model asked for, every command goes on in the background by itself.
- **Long output** (`blood/agent/output.blood`) goes to a file in the folder of the conversation, and the
  model gets the beginning and the end. All commands of one step share a limit.
- **The end of a run.** `gambit -p` and agents get no reports after their last answer. If a command they
  waited for still runs then, `lost_work` tells the model once, before the Stop hooks. When it has
  nothing to add, its answer stays as it was, and the question is not kept.
- **Waiting.** When the user writes while a tool waits for an agent or a command, the wait ends and the
  work goes on in the background.
- **Worktrees.** With `isolation: "worktree"` an agent works in a git worktree in
  `~/.gambit/worktrees/`, made from the last commit.
- **Side conversations** (`/side`) run on the board, too, with a copy of what the main conversation
  knows. Only tools that read work there, and nothing of them is saved.
- **Commands in a terminal** (`blood/tools/tty.blood`) take text from `writeStdin` through the board, which
  also remembers the line that is being typed, for the rules.

### Teams, workflows, loops and reviews

- **Teams** (`gambit.teams`): the list of tasks and who gets what next. Members are ordinary
  background agents. A `TaskCompleted` hook can refuse a finished task.
- **Workflows** and **scripts** (`gambit.script`): Lua without files, programs or network. Calls leave
  it as requests that the agent answers like calls of the model.
- **Loops** (`gambit.loops`): when a prompt comes again. A run is a message like a typed one, and
  starts only when the conversation is idle.
- **Reviews** (`gambit.review`): the target is found with `git` before a model is asked. Fresh
  `reviewer` agents look for problems, others try to refute them, and only what holds up is reported.
  Git errors and failed reviewers make a review incomplete, never empty.

## Files

`~/.gambit/` (or `GAMBIT_DATA_HOME`) has everything Gambit keeps; the
[Configuration](configuration.md#files) lists it. Conversations are JSON lines that are only added to.
Version 0.25 and earlier wrote the same files, so their conversations can be continued.

## Safety

- A package can only do what its `caps` allow, and what the packages it uses are granted.
- Until a folder is trusted, its hooks, plugins and allow rules do not count.
- Permission rules are guard rails, not a sandbox: a script can do what a rule forbids typing. The optional [sandbox](sandbox.md) confines the commands of the model; `!` commands, hooks, plugins, MCP servers and language servers run outside it.
- Blood's TLS and cryptography have not been audited, and they carry the keys of providers.
