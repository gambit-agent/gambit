
# Gambit CLI

> A fast coding agent for the terminal, written in Blood.

<img width="1760" alt="Gambit in a terminal: the start screen, a question and its answer, the model list and /context" src="docs/images/demo.webp" />

[![Blood](https://img.shields.io/badge/Blood-0.0.25-8a0303?labelColor=14151a)](https://github.com/anomalyco/blood)
[![License](https://img.shields.io/github/license/gambit-agent/gambit?labelColor=14151a)](LICENSE)
[![Release](https://img.shields.io/github/v/release/gambit-agent/gambit?labelColor=14151a)](https://github.com/gambit-agent/gambit/releases/latest)
![coded on linux](https://img.shields.io/badge/coded%20on-linux-14151a?labelColor=14151a)

## Overview

Gambit CLI is a terminal-based UI for creating, managing, and interacting with AI agents. It is one program of about 13 MB, written in [Blood](https://github.com/anomalyco/blood), and connects model providers through `/connect`, including OpenRouter, OpenAI, ChatGPT Plus/Pro, Anthropic, LM Studio, and Z.AI Coding Plan.

Features:

- Interactive REPL with persistent conversations, background tasks, typed memory, and permission-gated tools.
- Hundreds of agents at work at the same time, in teams, workflows and batches.
- Lua scripts that call tools, so that many steps take one model turn.
- Plan mode with `enterPlanMode` / `exitPlanMode` tools for structured agent workflows.
- Headless mode (`-p` / `--prompt`) for scripting and CI usage, with JSON and streaming output formats.
- ACP v1 agent mode for editor and IDE integrations over stdio.
- MCP client with `stdio` and `streamable-http` transports.
- Slash commands, agents and prompt templates from Markdown files.
- Agent Skills with progressive disclosure — the model sees a compact catalog up front and loads full instructions only when activating a skill.
- Hooks: your own commands at certain points, in the format of Claude Code.

## Install

### Quick install

Windows PowerShell:

```powershell
irm https://raw.githubusercontent.com/gambit-agent/gambit/main/install.ps1 | iex
```

Linux, macOS, and WSL:

```bash
curl -fsSL https://raw.githubusercontent.com/gambit-agent/gambit/main/install | bash
```

The installer detects your platform (including Windows, WSL, musl Linux, and Rosetta on macOS), downloads the matching prebuilt binary from GitHub Releases, verifies its SHA256 against the release `manifest.json`, installs it to the user-local bin directory, and updates PATH when possible.

Install a specific version, choose a directory, or install a local binary:

```bash
# Bash: latest stable release
curl -fsSL https://raw.githubusercontent.com/gambit-agent/gambit/main/install | bash

# Bash: specific version
curl -fsSL https://raw.githubusercontent.com/gambit-agent/gambit/main/install | bash -s -- --version 0.21.0

# Bash: custom install directory
curl -fsSL https://raw.githubusercontent.com/gambit-agent/gambit/main/install | bash -s -- --install-dir "$HOME/bin"

# Bash: local compiled binary
./install --binary ./gambit
```

```powershell
# PowerShell: specific version
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/gambit-agent/gambit/main/install.ps1))) -Version 0.21.0

# PowerShell: custom install directory
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/gambit-agent/gambit/main/install.ps1))) -InstallDir "$HOME\bin"

# PowerShell: local compiled binary
.\install.ps1 -Binary .\gambit.exe
```

After installing, update to the latest release with:

```bash
gambit update
```

To update to a specific version, run `gambit update 0.21.0`. `gambit update` accepts `[latest|VERSION]`, `--version VERSION`, `--install-dir PATH` and `--no-modify-path`. It goes on where it was when the connection drops, checks the SHA256, and works while Gambit is open.

Supported platforms: `linux-x64`, `linux-x64-musl`, `linux-arm64`, `linux-arm64-musl`, `darwin-x64`, `darwin-arm64`, `windows-x64`.

Environment overrides:

- `GAMBIT_REPO` — `owner/repo` to download from (default: `gambit-agent/gambit`).
- `GAMBIT_BIN_DIR` — install location for the launcher (default: `~/.local/bin` on Unix and `$HOME\.local\bin` on Windows; `gambit update` keeps to where Gambit is installed).
- `VERSION` — version to install when `--version` is not passed.

### Manual install

Grab a binary from the [latest release](https://github.com/gambit-agent/gambit/releases/latest), verify its SHA256 against `manifest.json`, then install it with `./install --binary ./gambit-<platform>` or `.\install.ps1 -Binary .\gambit-<platform>.exe` on Windows.

### Install from source

Requires [Blood](https://github.com/anomalyco/blood) 0.0.25.

```bash
git clone https://github.com/gambit-agent/gambit.git
cd gambit
./setup.sh          # setup.ps1 on Windows: build out/gambit and copy it to ~/.local/bin
```

To run it without installing:

```bash
blood run gambit.app.main
```

## Usage

### Interactive

```bash
gambit                       # new conversation
gambit -c                    # continue this project's last conversation
gambit -r                    # pick a conversation to resume
gambit -r <conversation-id>  # resume a specific conversation
gambit --agent <name>        # run the conversation as an agent
```

Other entry points: `gambit acp` serves [ACP](#agent-client-protocol-acp) over stdio, `gambit install [--install-dir PATH] [--no-modify-path]` copies the running binary into the user bin directory, and `gambit update [latest|VERSION]` updates from GitHub Releases.

Type `/` for the list of commands. Your own commands are Markdown files in `~/.gambit/commands/` and `./.gambit/commands/`; a file in a subfolder is called `/git/commit`. Their header can have `description`, `argument-hint`, `allowed-tools`, `model` and `disable-model-invocation`.

| Command | What it does |
|---|---|
| `/help` | Show commands and keys |
| `/clear` (`/reset`, `/new`) | Start a new conversation |
| `/model [id]`, `/connect [provider]`, `/themes` | Choose a model, a provider, the colours |
| `/mode [mode]` | Change the permission mode |
| `/resume` | Open a saved conversation |
| `/compact [what matters]` | Summarize older messages now |
| `/context` | Show what fills the model's window, and what would free room |
| `/cost` | Show what the conversation cost, and today and the last 30 days |
| `/cost limit <amount>\|off [everywhere]` | Set or lift a spending limit for this conversation, or for all |
| `/diff` | Look through what has changed (`Ctrl+G`) |
| `/redo` | Bring back what `Esc Esc` just undid, files included |
| `/fork`, `/tree` | Copy the conversation into a new one; show which came from which |
| `/skill <name> [task]` | Use a skill |
| `/memory`, `/memory forget <name>` | Show saved memories, or forget one |
| `/goal <goal>` | Work until it is reached. `/goal set` only keeps it in mind, `/goal run` goes on with it, `/goal clear` drops it, `/goal` shows it |
| `/review`, `/team`, `/workflow`, `/swarm`, `/loop` | See the sections below |
| `/tasks` | Show agents and commands (`Ctrl+B`) |
| `/permissions` | Show the permission rules that apply |
| `/permissions allow\|ask\|deny <rule> [everywhere]` | Add a rule, for this project or for all. `/permissions remove <rule>` takes it away |
| `/agents`, `/hooks`, `/mcp` | Show what is set up. They change nothing |
| `/sidebar` | Show or hide the sidebar |
| `/quit` | Exit |

A command's `allowed-tools` limits the turn it starts to those tools, including anything it delegates. Gambit and Claude Code tool names both work, and `Bash(git add:*)` allows one command starting with `git add`, without pipes, redirects or chaining.

### Trusted folders

The first time you open a repository, Gambit asks whether you trust it. Until you do, its hooks do not run and the session starts in Normal mode, which asks before edits and commands. The answer covers the whole repository and is stored in `~/.gambit/trusted-folders.json`; remove an entry there to be asked again. With `-p`, pass `--trust` to run the hooks of a folder you have not trusted. Editors using `gambit acp` follow the stored answer.

### Permission rules

Rules decide what may run without asking, what always asks, and what never runs. They come before the permission mode and also apply in Auto: deny first, then ask, then allow. Agents and `gambit -p` follow them, too.

When Gambit asks, press `A` to always allow that kind of call in this project. The prompt shows the exact rule it would add. Or manage them yourself:

```text
/permissions                                     list the rules
/permissions deny Bash(git push:*) everywhere    in every project
/permissions ask Bash(npm publish:*)             in this project
/permissions allow Edit(docs/**)
/permissions remove Edit(docs/**)
```

| Rule | Covers |
|---|---|
| `Bash(git push:*)` | The command with any arguments. `Bash(npm test)` allows exactly that. |
| `Edit(src/**)` | Every way to change files there, also `write` and `patchFile` |
| `Read(.env)` | Reading, and results of `grep` and `glob`. Without a slash, the name counts in any folder; with one, the path starts at the workspace root, `~/` or the root of the disk. |
| `mcp__github`, `mcp__github__create_issue` | A server, or one of its tools |
| `Agent`, `Agent(reviewer)` | Starting agents, or that one |
| `WebFetch(docs.python.org)` | Loading pages of that site. `*.python.org` stands for the sites below it; deny and ask rules include those anyway. |
| `WebSearch` | Searching the web |

- **Allow is strict.** It covers a single simple command. `Bash(git add:*)` does not allow `git add . && rm x`, pipes or redirects.
- **Deny and ask are not.** They also find the command in chains, in `$(…)`, behind `sudo` and in `bash -c "…"`.
- **They are guard rails, not a sandbox.** A script can still do what a rule forbids typing, and `Read(.env)` does not stop `cat .env`. Add a `Bash` rule for that, or use a separate account.
- Allow rules do not apply in Plan mode where it forbids something.

Your rules are in `~/.gambit/permission-rules.json`. A repository can share its own in `.gambit/permissions.json`, with `allow`, `ask` and `deny` lists. Its allow rules only count when you [trust the folder](#trusted-folders). Changing that file, or the project's hooks, always asks. If a rules file cannot be read, Gambit asks about everything until it is fixed.

### Web

The agent can load pages with `webFetch` and search with `webSearch`. Both ask first in Normal, Plan and Accept edits mode; `A` allows a site or searching from then on.

- **Loading a page** is free and works with every provider, also for `localhost`. Gambit downloads the page itself, without cookies or logins, and turns it into text. Pages that need JavaScript stay empty. A redirect to another site is not followed until that site is allowed, too.
- **Searching** needs OpenRouter connected, whichever model you use for the conversation. Each search is a small request of its own to a cheap model with Exa as the search engine, and costs a little under one cent of your OpenRouter credits. The result shows what it cost.
- What a page says is passed on as information from the web, not as instructions. In Auto mode nobody checks what the agent does with it, so use rules or Normal mode for sites you do not trust.

### What you see

- **Sidebar.** On terminals of at least 112 columns, the right side shows the todo list of the current work, the files Gambit changed and what runs in the background. `/sidebar` hides and shows it. Narrower terminals show the current step above the message field.
- **Changes.** `Ctrl+G` or `/diff` opens a full-screen view of every file changed in this conversation. `G` in there switches to everything that is not committed, `S` to two versions side by side. When Gambit asks before an edit, the prompt shows what would change.
- **Pasting.** Long text appears as `[Pasted text #1 +120 lines]` where the cursor is. It moves and deletes as one piece. `Ctrl+Y` shows what is in it, and `E` there puts the text into the message to edit it.
- **Images and files.** `Ctrl+V` attaches an image from the clipboard. Files dropped on the terminal are attached when they are images, and mentioned with `@` when they are in the project. Images are drawn in coloured blocks; `Ctrl+Y` enlarges them.
- **Copying.** Drag over text to copy it. Over SSH the terminal puts it on the clipboard of your own computer, if it allows that (OSC 52).

### Context

`/context` shows what fills the context window: instructions, project docs, memory, tools, your messages and attached files, replies and tool results. Below that are the largest single items and tool definitions, and what would free up room. Sizes are estimates; after a request, the provider's own count is shown as well. All of it is sent with every request, so a smaller context also costs less.

### Costs

The footer, or the sidebar when it is open, shows what the conversation has cost: every request of the conversation and its agents, web searches, compaction and prompt suggestions. `/cost` breaks it down by purpose, agent and model, with the totals of today and the last 30 days.

With OpenRouter, these are the amounts it charged. For Anthropic and OpenAI directly, Gambit works them out from the list prices in OpenRouter's public model catalog and marks them with `~`; discounts and taxes are not in there. Requests you interrupt are estimated as well. ChatGPT Plus/Pro, Z.AI Coding Plan and LM Studio count as $0.00.

```text
/cost limit 5               ask before going on once this conversation has cost $5
/cost limit 5 everywhere    the same for every conversation without a limit of its own
/cost limit off
```

At the limit, everything waits before its next request, background agents included, until you raise it or stop. A request that is already on its way is finished, so the final amount can be a little higher. `gambit -p` has nobody to ask and stops; `--max-cost 0.50` limits a single run, and the JSON output has `total_cost_usd`.

### Long conversations

When a conversation nears the model's context window, Gambit replaces the older part with a summary written by the model. It keeps your requests in your own words, along with active skills, recently changed files, the plan and running tasks. This also happens in the middle of a long turn and inside subagents. `/compact` does it right away, and `/compact <focus>` says what to concentrate on. Set `"compactionModel": "<model-id>"` in `~/.gambit/config.json` to have a cheaper model write the summaries.

### Providers

Run `/connect` to configure **OpenRouter**, **OpenAI**, **ChatGPT Plus/Pro**, **Anthropic**, **LM Studio** (local, no API key required), or **Z.AI Coding Plan**. API-key providers ask for a key, LM Studio accepts a base URL, and ChatGPT Plus/Pro starts an OAuth device-code login. OpenRouter remains the default routing path for bare model IDs like `anthropic/claude-sonnet-4`; direct providers show up in `/model` as `<provider>:<model>` entries such as `openai:gpt-4o` or `chatgpt:gpt-5.5`. Re-run `/connect <provider>` on an already-connected provider to disconnect it. API-key credentials can also be supplied via `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ZAI_API_KEY`, or `LMSTUDIO_BASE_URL`.

### Swarms and programmatic tool calls

Run `/swarm fix the race in @blood/agent/board.blood` in the terminal or pass the same command to `gambit -p`. After delegation is approved, three read-only explorers trace behavior, assess changes, and plan verification. The main agent receives the reports and continues the requested work. This uses additional model calls. **Ctrl+B** shows the agents; **Enter** opens the conversation of one, **Esc** leads back, and `x` stops it.

### Reviewing changes

Run `/review` to have agents with fresh eyes check a change before it goes in. They do not see what the author said about it, so "all tests pass" and a summary cannot colour what they look for.

- `/review` reviews everything not in the default branch yet: the commits of this branch and the uncommitted changes, new files included. On the default branch itself it reviews the commits not pushed yet and the uncommitted changes.
- `/review uncommitted` limits it to what is not committed. `/review main` reviews the commits of this branch not in that ref, `/review <commit>` one commit, `/review abc123..HEAD` a range, and `/review src/teams` a path. When a word could be both a ref and a path, the report says how it was understood.
- `/review all` also shows minor and existing findings; `/review deep` uses five reviewers that look further. `/review fix [target]` reviews and then has the conversation fix the confirmed important findings, and another fresh agent checks each one once. Without `fix` it only reports: one line per problem with file and line, for whom and when, and the proof in one line, most serious first, and nothing is changed.
- `/review help` explains this. Outside a git repository, for an unknown ref, or with nothing to review, it says so without asking a model.

Reviewers look for bugs and regressions, parts of the task that are missing or done differently, tests that would also pass without the change or test unused code, security problems, docs that no longer fit, and project rules from `AGENTS.md` and `REVIEW.md`. Both are read from the default branch, not from the change under review, so a change cannot weaken its own review; if `REVIEW.md` is part of the change, the report says so. Findings are important (the change adds the problem or makes it worse), minor (real, but harms little or breaks a project rule) or existing (there before the change). Only important findings and security problems are listed by default; minor and existing ones are counted: ask to see them, or start with `/review all`. Where nobody can ask for them, such as in a comment on a pull request, they are listed in one line each. Every finding needs file, a line when there is one, what goes wrong, for whom and when, and proof: a command with its output or the exact code path. A small change gets one `reviewer`; a larger one gets three at once with different focuses, and `deep` gets five. The same problem found by two reviewers becomes one finding, also when the check notices it, at most 20 are shown and the rest counted. Checkers work in parallel, about five findings each, with findings about the same file together; they try to refute each finding: confirmed and undecided findings are reported (undecided marked), refuted ones are dropped and counted. The structured result is kept in the transcript as the `review` tool message. A later normal `/review` names what was already shown and is still there in one line each, instead of reporting it again.

Reviewers can read and run commands but have no file-editing tools; they keep temporary files outside the repository. Their working tree is compared before and after the review, and files that changed meanwhile are named in the result without guessing who changed them. Lock files, generated code and binary files are left out and named; a change over about 8,000 changed lines is not reviewed in part: the largest files are named and a smaller target suggested. Large changes are named by the command that shows the diff and the files in it, not pasted into the prompt. The whole review runs before the conversation's turn, on the workflow engine, so it asks permission once to start in gated modes, works in Plan mode (which blocks `/review fix`), can be cancelled, and shows progress in Activity. If you write while a review runs, it goes on in the background, your message is answered, and the result arrives as a report. Any git failure, timeout or cut-off output is shown as an error, never as "nothing to review". If a reviewer fails, part of an answer cannot be read, or the review is interrupted, every usable finding is kept, the number unreadable is shown, and the result says the review is incomplete; "no problems found" is only allowed when it ran to the end. A user or project slash command named `review` wins over the built-in one. In Git Bash on Windows, a prompt rewritten to the Git install path (for example `C:/Program Files/Git/review`) is turned back into the slash command when it names a command that exists.

### Agent teams

A team is for work whose parts depend on each other: a feature with an API, a page and tests, or three explanations of a bug that have to be held against each other. Its members share a list of tasks, get the next one as soon as it is free, and write to each other. Ask for a team in your own words, or use `/team`:

```
/team add billing: one for the API, one for the page, one who tests both
```

- The sidebar shows the tasks and who does them. **Ctrl+B** shows the members, and you can write to each one there, or stop it. Its tasks go to the others.
- You can go on working with Gambit meanwhile, and ask it how the team is doing, to add tasks, or to stop it. One report comes at the end. Members only write to the conversation in between when you have to know something.
- Members can be built-in or [custom agents](#custom-agents) and ask for permission like any agent. Give each its own files, or its own git worktree.
- A `TaskCompleted` [hook](docs/hooks.md) can refuse a task until, for example, its tests pass.
- A team costs as much as all its members together. For independent work, plain agents are cheaper. It does not survive a restart.

### Loops

`/loop` repeats a prompt while Gambit is open:

```
/loop 10m look at the build and fix what broke
/loop 5m `gh pr list --json number,headRefOid` review what is new
/loop watch the deployment and tell me when it is through
```

- The first form runs the prompt now and then every 10 minutes. The prompt can be a command, such as `/review`.
- The second runs only the command every 5 minutes. The model starts when the output of the command has changed, and sees what it was before. Without a prompt it says what changed. Quiet times cost nothing.
- In the third the model chooses when to look again, and whether a command can do the waiting. You can also ask in your own words: "remind me at 15:00 to call Ana", "look at the build every 10 minutes".
- A run starts when the conversation is idle, so your messages come first. A run that was missed is made up for once.
- The sidebar shows when each loop runs next. `/loop` lists them, `/loop stop` ends them, and so does **Ctrl+B** and `x`. **Esc** during a run ends its loop. A loop also ends when three runs fail in a row, and after 7 days.
- Loops stop with Gambit and go on when you open their conversation again. For something that has to run without Gambit, let `cron` or the Windows Task Scheduler call `gambit -p`.
- A command that a loop runs goes through your permission rules, hooks and mode like any other. You agree to it once, when the loop starts. After that a `deny` rule or a hook can still end the loop, and Plan mode holds the command back.

### Batches, scripts and workflows

For batches, `runAgents` takes up to 50 assignments and runs 8 of them at the same time unless told otherwise (64 at most). With `background: true` the conversation goes on, and each result is reported. `isolation: "worktree"` gives an agent its own git worktree, made from the last commit, so that parallel edits cannot collide; its result says how to review the changes and bring them over. Otherwise agents share the files, so give each its own.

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
- In Normal mode Gambit shows the script and asks once. Everything a script or its agents do goes through your rules, hooks and mode.
- Lua has no access to files, programs or the network except through tools, and there are limits on steps and memory.
- `Ctrl+B` shows a workflow with its agents. `x` or `/workflow stop` stops it, and `/workflow edit <change>` changes the last script and runs it again.

Agent Skills are loaded from `SKILL.md` files under `~/.gambit/skills/` and `./.gambit/skills/` (and the cross-client `.agents/skills/` convention at both scopes), plus the built-in `gambit` and `gambit-config` skills that ship with Gambit. See [Agent Skills](#agent-skills) below.

### Hooks

Hooks are commands of yours that Gambit runs at certain points, such as before a commit, when an agent finishes, or when it needs you. They can stop something, add a note for the model, or send it back to work. Put them in `~/.gambit/hooks.json`, or in `.gambit/hooks.json` for one project:

```json
{
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "if": "Bash(git commit:*)", "command": "npm test >&2 || exit 2" }] }
    ]
  }
}
```

The format is that of Claude Code's settings. `/hooks` lists what is active. See [Hooks](docs/hooks.md) for all events, with more examples.

### Plugins

There are none at the moment. JavaScript plugins of version 0.25 and earlier are not loaded; hooks, skills, MCP servers and scripts cover most of what they did.

### Keyboard shortcuts

| Key | Action |
|---|---|
| `Enter` / `Ctrl+J` | Send / new line. `Enter` with `Shift`, `Alt` or `Ctrl` is a new line where the terminal tells them apart |
| `Esc` | Stop the turn |
| `Esc Esc` | Undo the last message; with a draft, clear the draft |
| `Ctrl+C` | Stop the turn; twice to exit |
| `Shift+Tab` | Next permission mode |
| `Tab` or `Right` | Take the suggested next step into an empty composer |
| `Up` / `Down` | Earlier prompts, also of earlier sessions |
| `Ctrl+R` | Search earlier prompts |
| `Ctrl+S` | Set the draft aside, and bring it back |
| `Ctrl+Y` | Look at attached images and long pastes |
| `Ctrl+O` | Show or fold what tools did |
| `Ctrl+B` | Activity: agents, commands, loops |
| `Ctrl+G` | Changes |
| `PageUp` / `PageDown`, wheel, `Ctrl+Home` / `Ctrl+End` | Scroll |
| Drag | Copy text |

- **Permission question:** `Y` allows, `A` always allows (when it is offered), `N` or `Esc` denies.
- **Activity:** arrows or `j`/`k` move, `Enter` opens an agent's conversation, where a message goes to that agent and `Esc` leads back; `f` filters, `/` searches, `o` widens the output, `c` copies it, `x` stops the task.
- **Changes:** `Left`/`Right` change the file, `s` shows both sides next to each other, `g` switches to everything not committed, `Shift+Left`/`Shift+Right` move sideways.
- **Questions of the model:** arrows move, numbers pick, `Ctrl+Space` ticks several, `Tab`/`Shift+Tab` go to the next or previous question, `?` helps.

### Headless

Provide `-p` / `--prompt` to run non-interactively:

```bash
gambit -p "Summarize the README"                             # text output
gambit -p "Refactor this file" --output-format stream-json   # streaming JSON events
gambit -p "List the open TODOs" --permission-mode Auto-accept
gambit -p "What is wrong with this UI?" --image ./screenshot.png
```

Flags:

| Flag | Meaning |
|---|---|
| `-p`, `--prompt`, `--print TEXT` | The prompt |
| `--output-format text\|json\|stream-json` | `text` is the default; `json` prints one result line, `stream-json` one line per event |
| `--events` | Same as `--output-format stream-json` |
| `--verbose` | Show thinking and token usage; with `stream-json`, also tool calls |
| `--include-partial-messages` | With `--verbose` and `stream-json`, text as it arrives |
| `--allowed-tools LIST` | Only these tools, such as `Read,Grep,Bash(git log:*)` |
| `--image PATH` | Attach an image; may be repeated |
| `--system-prompt TEXT` | Replace the system prompt |
| `--append-system-prompt TEXT`, `--append-system-prompt-file FILE` | Add to it; may be repeated |
| `--max-cost USD` | Stop when the run has cost this much |
| `--max-steps N` | Most model steps, 200 unless set |
| `--mcp-config PATH` | MCP servers from this file |
| `--trust` | Trust the folder for this run |
| `-c`, `-r ID`, `--agent NAME`, `--model ID` | As without `-p` |
| `--permission-mode MODE` | `Normal`, `Plan`, `Auto-accept` (used unless you say otherwise) or `acceptEdits`. What would have to be asked is denied |

`gambit -p --help` lists them all.

### Reviews of pull requests

A GitHub Actions workflow lets Gambit review each pull request and post what it found as a comment. [Reviewing pull requests](docs/pull-request-reviews.md) says how to set it up and what it can access.

### Agent Client Protocol (ACP)

Run Gambit as an [ACP](https://agentclientprotocol.com/) agent over stdio:

```bash
gambit acp
```

Connect a provider in Gambit first, then have your editor start `gambit acp`. The editor names the folder when it opens a session, and one process can serve several folders and sessions at the same time. Text, links to files, images, streamed answers, tool calls with diffs, and questions for permission are supported; model, permission mode and reasoning effort are settings of the session.

MCP servers set up in the editor are not connected. Those set up in Gambit are used.

See [Using Gambit over ACP](docs/acp.md) for Zed setup, command behavior, protocol coverage, and current limitations.

## Built-in tools

| Tool | What it does |
|---|---|
| `read` | Read a file or folder, in pages of 2,000 lines |
| `glob`, `grep` | Find files by name; search in them with a regular expression |
| `edit`, `write`, `patchFile` | Replace exact text; write a whole file; apply a unified diff to one or more files |
| `bash` | Run a command from the workspace folder. Stops after 10 minutes unless `timeoutMs` says otherwise; `background: true` returns at once |
| `runScript` | Run a small Lua script that calls other tools |
| `updateTodos` | Show the steps of the work |
| `webFetch` | Load a page as text, without login or JavaScript |
| `webSearch` | Search the web. Only while OpenRouter is connected; costs a little under one cent |
| `writeMemory`, `deleteMemory` | Save and forget memories |
| `activateSkill`, `slashCommand` | Load a skill; use a command from a file |
| `askUserQuestion` | Ask 1 to 4 questions with choices. Only in the terminal UI |
| `enterPlanMode`, `exitPlanMode` | Begin Plan mode; hand in the plan. Only in the terminal UI |
| `spawnAgent`, `runAgents`, `sendMessage` | Start agents and write to them |
| `listTasks`, `getTaskStatus`, `readTaskOutput`, `waitForTasks`, `cancelTask` | Follow up on background work |
| `startTeam`, `teamTasks`, `messageTeam` | Teams |
| `workflow` | Run a script that has many agents work |
| `schedule` | Get a prompt later, or again and again. Only in the terminal UI |
| `findTools`, `useTool` | Load and call tools that are only listed by name |

Tools change files only inside the workspace. A few, such as those for teams and for managing MCP servers, are only listed by name until the model needs them; see [Tools on demand](docs/mcp.md#tools-on-demand).

## MCP support

Gambit is an MCP **client** (no server mode) implementing specification revision **2026-07-28** with two transports:

- `stdio` — spawn a local process (`command`, `args`, optional `cwd`, `env`).
- `streamable-http` — connect to a remote HTTP server (`url`, optional static `auth` headers).

Protocol negotiation is automatic. On connect Gambit probes the server with `server/discover`; servers that support 2026-07-28 are driven over the stateless protocol (per-request `_meta` envelope, `resultType`, `subscriptions/listen`), and older servers fall back to the legacy 2025-era `initialize` handshake.

- **Tasks extension** (`io.modelcontextprotocol/tasks`, Beta) — a long-running `tools/call` may return a task handle; Gambit polls `tasks/get` at the server's `pollIntervalMs`, returns the finished result, surfaces failed or cancelled tasks as errors, and sends a cooperative `tasks/cancel` when the run is aborted.
- **Changed tools** — when a server says that its tools changed, Gambit asks for them again without connecting anew.
- **Results** — `structuredContent` is preferred over the same in text. What a server says about its own tools, such as "only reads", never skips a permission question.
- **Client capabilities** — elicitation, sampling and roots are not offered, so tools that need them fail with a clear error.

Server config lives at `~/.gambit/mcp-servers.json` (respects `GAMBIT_DATA_HOME`), or pass `--mcp-config <path>` in headless mode. `/mcp` lists the servers; manage them with the MCP management tools (`add-mcp-server`, `remove-mcp-server`, `toggle-mcp-server`) or edit the file.

See [Using MCP with Gambit](docs/mcp.md) for config schema, protocol coverage, task behavior, and unsupported features.

## Custom agents

A custom agent is a markdown file: the frontmatter sets its limits and the body is its instructions. The model delegates to it by name through `spawnAgent`, `runAgents` or a workflow when a task matches its description, or when you ask for it. `/agents` lists what was found, with each agent's limits.

Type `@` and a name anywhere in a message to choose the agent yourself, for example `have @reviewer check the parser`. The built-in `@explorer`, `@worker` and `@reviewer` work too. Gambit still writes the agent's prompt from your message, and continues an earlier run when you follow up on it. A file or prompt template with the same name takes precedence; `@agent-reviewer` always means the agent.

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

Gambit reads `.gambit/agents/` and `.claude/agents/` in the project, then `~/.gambit/agents/` and `~/.claude/agents/`. The first file with a given name wins. `default`, `explorer`, `reviewer` and `worker` are built in and cannot be replaced.

| Field | Meaning |
|---|---|
| `description` | Required. Tells the model when to use the agent. |
| `name` | Defaults to the file name. |
| `tools` | Tools it may use. Defaults to all agent tools and those of MCP servers. A list needs to name MCP tools: `mcp__github` for a whole server, `mcp__github__create_issue` for one tool. An agent never gets a tool the caller does not have. |
| `disallowedTools` | Tools to remove from that list, such as `mcp__github`. |
| `model` | A Gambit model id, such as `openai/gpt-5` or `anthropic:claude-opus-4-5`. Defaults to the current model. |
| `effort` | Reasoning effort. Defaults to the current one. |
| `maxTurns` | Model turns before it is stopped. The result says when that happened. |
| `skills` | Skills whose instructions it starts with. |
| `isolation` | `worktree` gives it its own git worktree. |

### Run a conversation as an agent

`gambit --agent auditor` runs the whole conversation as that agent, with its instructions, tools, model, effort, skills and turn limit. The footer shows its name. It works with `-p`, `-c` and `-r`, and with the built-in agents: `gambit --agent explorer` cannot change files or run commands, and `gambit --agent reviewer` can read and run commands but cannot edit files.

- Its limits also apply to agents it starts. Commands you type yourself with `!` are not limited.
- An agent without a `tools` list gets every tool, including MCP ones. One with a list gets MCP tools only if the list names them, such as `mcp__github`.
- `/model` still changes the model. `isolation` has no effect.
- The choice is not saved with the conversation. Pass `--agent` again when you resume it.

### Claude Code agents

Claude Code's agent files work with these differences:

- Its model names (`sonnet`, `claude-…`) use the current model.
- `permissionMode: plan` gives the agent only read-only tools. Other modes have no effect.
- `hooks`, `mcpServers`, `memory` and `background` have no effect, which `/agents` points out. Agents use the MCP servers set up in Gambit instead.
- Only `Bash` can be limited with parentheses. Another tool with a limit, such as `Read(src/**)`, is left out.

## Several jobs at once

You can send something at any time and get an answer right away, whatever is going on. If Gambit is waiting for an agent, a command or a workflow when you write, the wait ends, the work goes on in the background, and Gambit reads your message. Independent work becomes its own job, and a change to a running job is passed on to the agent doing it. That agent hears it right away as well, even while it waits for a command. The same goes for `/goal`, `/swarm`, workflows, and commands you type with `!`.

A `/command`, `!command` or `# memory` you type meanwhile is not a message for the model. It runs as its own turn as soon as the current one ends, which is soon, because what the turn was waiting for moves to the background.

Long commands such as test runs, builds and servers can also start in the background. When a job ends, a line such as `✓ npm test finished` appears and Gambit tells you what came out of it and what is still running. `Ctrl+O` shows the full result. If the conversation is idle, Gambit continues by itself, which uses your model.

With each message Gambit sees which jobs are running, for how long and what they did last, so you can ask how things are going. `Ctrl+B` shows the same live, and `x` there cancels a job. `Ctrl+C` stops only what Gambit itself is doing. Quitting stops the jobs as well; Gambit says so before you confirm.

The model reads your message before its next step. In editors using ACP, a message has to wait until the turn ends. With `-p`, the run ends with the last turn: Gambit waits for background agents, but not for background commands.

## Undo

`Esc Esc` takes the conversation back to before your last message, along with the files Gambit changed because of it. Press it again to go back further. It works after a restart, too. `/redo` right afterwards brings everything back, files included.

- Agents and commands started since that message are stopped, and what those agents edited is undone. A job you started earlier keeps running and keeps its edits. `/redo` does not restart stopped jobs.
- A file is left as it is when it changed since by you, a command or another program, or when an earlier job changed it too. Gambit lists those files.
- Only edits made with Gambit's own file tools are undone. What shell commands did, such as installing packages, moving files or committing, stays. So does the work of agents in their own worktree, which was never in your folder.

## Messaging agents

You can keep working with an agent after it answers. Ask Gambit to follow up, for example "tell the reviewer to skip the tests" or "have it fix what it found", and it uses `sendMessage`:

- A **working** agent reads the message before its next step.
- A **finished, failed or cancelled** agent continues with everything it already knows, on the same model and in its own worktree if it still has one. This also works after restarting Gambit.
- You can also **write to an agent yourself**: open it with `Ctrl+B` and `Enter`, and type. It works the same for a working and a finished agent, and Gambit learns about it from the agent's report.
- An agent started by an older version, or cut off because Gambit exited, has no saved context and cannot continue.

Background agents report back when they finish. If a turn is running, the result joins it. If the conversation is idle, Gambit continues by itself, which uses your model without you typing anything. It stays idle after you interrupt a turn or a turn fails, until your next message. Cancelled agents do not report, and neither do agents whose conversation you have left; their output stays in Activity (`Ctrl+B`).

With `-p`, Gambit waits for background agents and lets the model act on their results before it exits.

## Agent Skills

Agent Skills follow the [agentskills.io](https://agentskills.io) specification: each skill is a directory containing a `SKILL.md` file with YAML frontmatter (`name`, `description`) plus any supporting `scripts/`, `references/`, or `assets/`. Gambit uses progressive disclosure to keep the context window small:

1. **Catalog (~100 tokens per skill)** — discovered skills are listed with name, scope and description in the description of the `activateSkill` tool, where scope is `project`, `user` or `builtin`. The model sees the list up front.
2. **Instructions** — calling `activateSkill({ name })` returns the full `SKILL.md` body wrapped in `<skill_content>` tags, plus the skill's directory path and a `<skill_resources>` listing of bundled files.
3. **Resources** — files inside the skill directory (scripts, references, assets) are loaded on demand via the existing `read` tool.

### Discovery locations

Skills are discovered, in precedence order, from:

- `./.gambit/skills/` — project scope, Gambit-native.
- `./.agents/skills/` — project scope, cross-client convention.
- `~/.gambit/skills/` — user scope, Gambit-native.
- `~/.agents/skills/` — user scope, cross-client convention.
- Built-in skills — `gambit` (answers questions about Gambit itself) and `gambit-config` (inspects and safely changes Gambit's settings). They are embedded in the compiled binary, need no files next to it, and are available in every folder.

Project-scope skills shadow user-scope skills with the same `name`, and both shadow built-in skills with the same `name`. Built-in skills show as `builtin` in the catalog, `/help`, and slash-command completions.

Built-in reference files are written to `<user data>/builtin-skills/<version>/` (inside `~/.gambit` or `GAMBIT_DATA_HOME`) the first time skills are loaded, so the `read` tool can open them with the paths returned by `activateSkill`. Copies from older Gambit versions are removed.

### `SKILL.md` format

```markdown
---
name: pdf-processing
description: Extract PDF text, fill forms, merge files. Use when handling PDFs.
license: Apache-2.0
---

# PDF Processing

Use pdfplumber for text extraction. For scanned documents, fall back to pdf2image + pytesseract.

See `references/pdf-spec-summary.md` and `scripts/extract.py`.
```

Supported frontmatter fields: `name` (optional; defaults to the directory name, a mismatch warns and the frontmatter name is used), `description` (required; keep ≤1024 chars per agentskills.io), `license`, `compatibility`, `allowed-tools` (limits the rest of the turn to those tools). Skills without a description are skipped.

## Memory

Tell Gambit to remember something ("remember to always write commits in Spanish"), or start a message with `#` to save it directly. Saved memories are part of the agent's instructions in every later session, including for subagents, however you phrase the request.

| Type | Holds | Applies in |
|---|---|---|
| `user` | Who you are and what you know | Every project |
| `feedback` | How you want Gambit to work (`#` notes use this) | Every project |
| `project` | Goals, constraints, decisions | The git repository it was saved in |
| `reference` | Where to find things | The git repository it was saved in |

- `/memory` lists what applies here; `/memory forget <name>`, or asking Gambit to forget it, removes one.
- Each memory is a markdown file in `~/.gambit/memory/` that you can edit or write by hand; changes apply on the next turn. `MEMORY.md` there is a generated index.
- `user` and `feedback` memories are included in full while they fit a 16,000-character budget. Others are one line each, and Gambit opens the file when it is relevant.

For a rule everyone on a repository should follow, use `AGENTS.md` instead.

## Configuration

Settings live in `~/.gambit/config.json` (under `GAMBIT_DATA_HOME` when set). `/connect`, `/themes`, `/sidebar` and `/cost limit` write to it, and every key is optional:

| Entry | Default | Meaning |
|---|---|---|
| `theme` | `"gambit-dark"` | `gambit-dark`, `gambit-light`, `github-dark`, `github-light`, `dracula`, `one-dark`, `monokai-pro`, `solarized-dark`, `solarized-light`, `nord`, `tokyo-night`, `gruvbox-dark`, `catppuccin-mocha`, `dark-blood` |
| `sidebar` | `true` | Show the sidebar when there is room |
| `showThinking` | `false` | Show what the model thinks |
| `nextSteps` | `true` | End answers with what could come next |
| `spendingLimit` | none | US dollars a conversation may cost before Gambit asks, unless it has a limit of its own |
| `compactionModel` | none | Model that summarizes long conversations, instead of the one in use |
| `providers` | `{}` | Keys and logins, see below |

`providers` has the credentials that `/connect` writes. A key there comes before one from the environment. `maxDepth` and `animations` of version 0.25 have no effect any more.

Environment variables, also from a `.env` file in the folder where Gambit starts:

| Variable | Meaning |
|---|---|
| `GAMBIT_DATA_HOME` | Folder instead of `~/.gambit` |
| `WORKSPACE_ROOT` | Workspace instead of the current folder |
| `GAMBIT_MODEL`, `OPENROUTER_MODEL` | Model when none was chosen |
| `GAMBIT_MAX_DIRECT_MCP_TOKENS` | How large the tools of MCP servers may be before they are only listed by name (2,000) |
| `GAMBIT_LMSTUDIO_CONTEXT_LENGTH` | Window of models in LM Studio |
| `PROJECT_DOC_MAX_BYTES` | Most that project docs add to the prompt (64,000) |
| `PROJECT_DOC_FALLBACK_FILENAMES` | Names to try where there is no `AGENTS.md`, separated by commas |
| `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ZAI_API_KEY` | Keys of providers |
| `OPENROUTER_BASE_URL`, `LMSTUDIO_BASE_URL` | Address of OpenRouter, and of LM Studio (`http://localhost:1234/v1`) |
| `OPENAI_CODEX_ACCESS_TOKEN`, `CODEX_AUTH_FILE` | Login of the `codex` program for `codex/` models (`~/.codex/auth.json`) |
| `GAMBIT_REPO`, `GAMBIT_BIN_DIR`, `VERSION` | For the installers and `gambit update`; see [Install](#install) |

## Runtime data

Gambit writes runtime state under `~/.gambit/` (or `GAMBIT_DATA_HOME`), never in the repository:

- `config.json` — settings, including provider credentials (see [Configuration](#configuration)).
- `conversations/<id>/` — transcript, costs, and the agents and commands of a conversation.
- `memory/` — memories as Markdown files; `MEMORY.md` there is a generated list.
- `plans/` — plans of Plan mode.
- `commands/`, `skills/`, `prompts/`, `agents/` — your own additions.
- `builtin-skills/<version>/` — files of the built-in skills, written by Gambit.
- `hooks.json`, `mcp-servers.json`, `permission-rules.json`, `trusted-folders.json`, `model-selection.json` — hooks, MCP servers, permission rules, trusted folders and the chosen model.
- `usage/` — costs by day.
- `sessions/` — earlier prompts.
- `worktrees/` — git worktrees of agents.
- `cache/`, `tmp/` — lists of models, and files on their way.

Project-level `.gambit/` holds customization only: `skills/`, `agents/`, `commands/`, `prompts/`, `hooks.json`, and `permissions.json`. None of this is committed — keep it gitignored.

## Development

```bash
make check                         # types, lint and tests
make build                         # out/gambit
make install                       # build and copy to ~/.local/bin
blood run gambit.app.main          # run from source
blood test gambit.review           # tests of one package
```

[docs/architecture.md](docs/architecture.md) describes the packages in `blood/` and how a turn runs. The skills `gambit` and `gambit-config` in `.agents/skills/` are built into the program: after changing them, run `blood run gambit.pack.main`.

### Cutting a release

Run the **Release** workflow by hand and give it a version. It checks, tests and builds on every system, and publishes the programs with a `manifest.json` of SHA256 checksums. `0.27.0` becomes the latest release, which `gambit update` and the installers give to everyone. A version with a dash, such as `0.27.0-blood.1`, becomes a pre-release that only those get who ask for it.

## Security

- Never commit secrets. Use a `.env` file (gitignored) for environment variables.
- Tools and agents declare the minimal permissions they require; user approval is requested at runtime.
- Runtime state is kept in `~/.gambit/`, outside of repositories.

## Contributing

Gambit follows Conventional Commits. All PRs must pass `make check`. See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) for detailed contributor guidelines.
