
# Gambit CLI

> Interactive AI agent development environment built with Bun, TypeScript, and OpenTUI.

<img width="2288" height="1423" alt="gambit" src="https://github.com/user-attachments/assets/aebecb71-4de4-479c-a3c1-6db35bf9511a" />


[![Bun](https://img.shields.io/badge/Bun-1.2+-f9f1e1?logo=bun&logoColor=f9f1e1&labelColor=14151a)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.0+-3178c6?logo=typescript&logoColor=white&labelColor=14151a)](https://www.typescriptlang.org/)
[![OpenTUI](https://img.shields.io/badge/OpenTUI-0.9.19-6c5ce7?labelColor=14151a)](https://github.com/opentui/opentui)
[![License](https://img.shields.io/github/license/gambit-agent/gambit?labelColor=14151a)](LICENSE)
[![Release](https://img.shields.io/github/v/release/gambit-agent/gambit?labelColor=14151a)](https://github.com/gambit-agent/gambit/releases/latest)
![coded on linux](https://img.shields.io/badge/coded%20on-linux-14151a?labelColor=14151a)

## Overview

Gambit CLI is a terminal-based UI for creating, managing, and interacting with AI agents. It runs on [OpenTUI](https://github.com/opentui/opentui), uses the [Vercel AI SDK](https://sdk.vercel.ai/), and connects model providers through `/connect`, including OpenRouter, OpenAI, ChatGPT Plus/Pro, Anthropic, LM Studio, and Z.AI Coding Plan.

Features:

- Interactive REPL with persistent conversations, background tasks, typed memory, and permission-gated tools.
- Comprehensive keyboard shortcuts — transcript mode, scroll navigation, vim-style keys, double-press exit confirmation, and prompt stashing.
- Plan mode with `enterPlanMode` / `exitPlanMode` tools for structured agent workflows.
- Headless mode (`-p` / `--prompt`) for scripting and CI usage, with JSON and streaming output formats.
- ACP v1 agent mode for editor and IDE integrations over stdio.
- MCP client with `stdio` and `streamable-http` transports.
- Pluggable slash commands loaded from user and project scopes.
- Agent Skills with progressive disclosure — the model sees a compact catalog up front and loads full instructions only when activating a skill.
- Plugin hooks for project/user extensibility, including OpenCode-compatible `.opencode/plugins` discovery.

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

To update to a specific version, run `gambit update 0.21.0`. `gambit update` accepts `[latest|VERSION]`, `--version VERSION`, `--install-dir PATH` and `--no-modify-path`. On Windows, `gambit update` runs its own PowerShell updater, which waits for the running `gambit.exe` to exit before replacing it; on Unix it runs the Bash installer.

Supported platforms: `linux-x64`, `linux-x64-musl`, `linux-arm64`, `linux-arm64-musl`, `darwin-x64`, `darwin-arm64`, `windows-x64`.

Environment overrides:

- `GAMBIT_REPO` — `owner/repo` to download from (default: `gambit-agent/gambit`).
- `GAMBIT_BIN_DIR` — install location for the launcher (default: `~/.local/bin` on Unix and `$HOME\.local\bin` on Windows).
- `VERSION` — version to install when `--version` is not passed.
- `GAMBIT_INSTALL_REF` — git ref the Bash installer script is fetched from by `gambit update` on Unix (default: `main`).

### Manual install

Grab a binary from the [latest release](https://github.com/gambit-agent/gambit/releases/latest), verify its SHA256 against `manifest.json`, then install it with `./install --binary ./gambit-<platform>` or `.\install.ps1 -Binary .\gambit-<platform>.exe` on Windows.

### Install from source

Requires [Bun](https://bun.sh) 1.2.20+.

```bash
git clone https://github.com/gambit-agent/gambit.git
cd gambit
bun install
make install        # compile a native binary and copy to ~/.local/bin
```

Or symlink for active development:

```bash
bun install
make link-local     # or: bun link
```

After linking, `gambit` is available globally and will run from source.

You can also run directly without installing:

```bash
bun run src/gambit.tsx      # production parity entry
bun run src/index.tsx       # dev UI with hot-reload
```

## Usage

### Interactive

```bash
gambit                       # new conversation
gambit -c                    # continue this project's last conversation
gambit -r                    # pick a conversation to resume
gambit -r <conversation-id>  # resume a specific conversation
gambit -r <query>            # filter the resume picker
```

Other entry points: `gambit acp` serves [ACP](#agent-client-protocol-acp) over stdio, `gambit install [--install-dir PATH] [--no-modify-path]` copies the running binary into the user bin directory, and `gambit update [latest|VERSION]` updates from GitHub Releases.

Inside the REPL, built-in slash commands drive the shell itself; `/help` lists every command with its arguments:

- `/model` — switch the active model
- `/connect` — connect OpenRouter, OpenAI, ChatGPT Plus/Pro, Anthropic, LM Studio, or Z.AI
- `/mcp` — list MCP servers (read-only; manage them with the MCP management tools or `~/.gambit/mcp-servers.json`)
- `/resume` — open the resume picker
- `/goal <goal>` — set and run a Codex-style autonomous conversation goal
- `/reset` — clear the current session state

Slash commands (`/name [args]`) are loaded from markdown files in `~/.gambit/commands/` (user scope) and `./.gambit/commands/` (project scope); subdirectories become namespaces such as `/git/commit`. They support frontmatter for `description`, `argument-hint`, `allowed-tools`, `model`, and `disable-model-invocation`. Built-ins include `/help`, `/model`, `/connect`, `/resume`, `/clear`, `/reset`, `/compact`, `/context`, `/cost`, `/diff`, `/memory`, `/permissions`, `/hooks`, `/agents`, `/mcp`, `/team <goal>`, `/goal <goal>`, `/swarm <issue>`, `/review [fix] [deep] [all] [target]`, `/workflow <task>`, `/skill <name>`, `/sidebar`, `/themes`, `/fork`, `/tree`, and `/redo`; `/goal <goal>` starts a Codex-style autonomous run immediately, `/goal set <goal>` stores without running, `/goal run` resumes the stored goal, and `/goal clear` removes it. `/review` reviews the branch commits not in the default branch plus uncommitted changes (on the default branch: unpushed commits plus uncommitted), or a chosen `uncommitted`, ref, range, commit or path; `/review fix` fixes confirmed important findings and checks each fix once. `/workflow <task>` asks Gambit to create and run a dynamic multi-agent workflow for the task. `/workflow edit <change>` revises and reruns the most recent workflow script, `/workflow clear` removes completed workflow result messages from the conversation, and `/workflow stop` shows the abort shortcut. Active workflows run inside the current generation; press `Ctrl+C` to stop the active workflow/model run.

A command's `allowed-tools` limits the turn it starts to those tools, including anything it delegates. Gambit and Claude Code tool names both work, and `Bash(git add:*)` allows one command starting with `git add`, without pipes, redirects or chaining.

### Trusted folders

The first time you open a repository, Gambit asks whether you trust it. Until you do, its plugins and hooks do not run and the session starts in Normal mode, which asks before edits and commands. The answer covers the whole repository and is stored in `~/.gambit/trusted-folders.json`; remove an entry there to be asked again. With `-p`, pass `--trust` to run the plugins and hooks of a folder you have not trusted. Editors using `gambit acp` follow the stored answer.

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

- **Sidebar.** On terminals of at least 112 columns, the right side shows the todo list of the current work, the files Gambit changed and what runs in the background. `Alt+S` or `/sidebar` hides and shows it. Narrower terminals show the current step above the message field.
- **Changes.** `Ctrl+G` or `/diff` opens a full-screen view of every file changed in this conversation. `G` in there switches to everything that is not committed, `S` to two versions side by side. When Gambit asks before an edit, the prompt shows what would change.
- **Pasting.** Long text appears as `[Pasted text #1 +120 lines]` where the cursor is. It moves and deletes as one piece. `Ctrl+Y` shows what is in it, and `E` there puts the text into the message to edit it.
- **Images and files.** `Ctrl+V` attaches an image from the clipboard. Files dropped on the terminal are attached when they are images, and mentioned with `@` when they are in the project. Images are drawn sharply in terminals with Kitty or Sixel graphics, such as Kitty, Ghostty and recent versions of Windows Terminal, and in coloured blocks elsewhere; click one or press `Ctrl+Y` to enlarge it.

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

Run `/swarm fix the race in @src/tasks/task-runtime.ts` in the terminal or pass the same command to `gambit -p`. After delegation is approved, three read-only explorers trace behavior, assess changes, and plan verification. The main agent receives the reports and continues the requested work. This uses additional model calls. Press **Ctrl+B** to monitor or cancel tasks, select a session row, and press **Enter** to open its full transcript. The Activity list includes goal runs, swarm runs, review runs, and every agent in the current session; reopening it from a zoomed view adds Main at the top, so **Ctrl+B** switches to another target and **Esc** returns to Main without interrupting anything.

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

For custom batches, `runAgents` accepts up to 20 assignments. The per-batch concurrency limit defaults to 4 and accepts 1–16. Set `background: true` to get ordered task IDs immediately. Use `waitForTasks` with `mode: "any"` to collect finished IDs as they arrive, remove those IDs from the next wait, and fetch results with `readTaskOutput`. Omitting the mode waits for all. Set `isolation: "worktree"` on an agent to give it its own git worktree, created from the last commit, so parallel edits cannot collide; its result says how to review the changes and bring them over. Background jobs live in the running Gambit process. Workers share files, so give each worker distinct paths.

Workflow scripts can filter results and feed one tool into another without an intermediate model round trip. For example, the model can pass this script to `workflow`.

```js
export const meta = { name: 'inspect_config', description: 'Check the build settings' }
const files = ['package.json', 'tsconfig.json']
return await parallel(files.map(path => async () => {
  const text = await callTool('read', { path })
  return { path, settings: text.split('\n').filter(line => /strict|typecheck/.test(line)) }
}))
```

A workflow can make up to 64 direct calls to `read`, `glob`, `grep`, `edit`, `write`, `patchFile`, `bash`, `webFetch`, `webSearch`, `listTasks`, `getTaskStatus`, `waitForTasks`, and `readTaskOutput`. Calls share the workflow concurrency limit with agents and use the active tool list, permission checks and hooks. Review scripts before approval. The JavaScript VM runs inside Gambit and provides no OS-level isolation.

Dynamic workflows are useful for decomposable work such as fan-out research, adversarial review, tournament-style comparisons, large migrations, and loop-until-done investigations. The model can also trigger a workflow from a plain prompt such as “use a workflow to verify every claim in this draft.”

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

Plugins are loaded from `~/.gambit/plugins/` and, in a [trusted folder](#trusted-folders), from `./.gambit/plugins/` and `./.opencode/plugins/`. A plugin exports a function returning hooks such as `tool.execute.before`, `tool.execute.after`, `command.execute.before`, `command.execute.after`, and `event`.

| Hook | Runs | Can change |
|---|---|---|
| `tool.execute.before` | Before validation and permission checks; throw to block the call | `output.args` |
| `tool.execute.after` | Once per call. A failed call has `output.output` undefined and `output.metadata` set to `{ status: 'failed', error }` | `output.output`, `output.summary` (successful calls only) |
| `command.execute.before` | After a custom slash command is expanded | `output.content` |
| `command.execute.after` | Once the command's model turn has ended, including on failure or interruption | Nothing |
| `event` | For `tool.execute.before`, `tool.execute.after`, `command.executed`, and the [hook events](docs/hooks.md#events) that are not about tools | Nothing |

A plugin that fails to load is skipped with a visible warning, and its hooks are not active for that session.

### Keyboard shortcuts

| Shortcut | Context | Action |
|---|---|---|
| `Ctrl+C` | Global | Abort current run (press twice within 800ms to exit) |
| `Ctrl+D` | Global | Exit (press twice within 800ms to confirm) |
| `Ctrl+L` | Global | Clear / redraw screen |
| `Ctrl+O` | Global | Expand or collapse tool calls, including commands and output previews |
| `Ctrl+R` | Global | Reverse history search |
| `Ctrl+B` | Chat / Session view | Background current task / toggle the Activity panel. While viewing an agent or run, opens the switcher to jump to Main or another target |
| `Enter` | Activity | Zoom into the highlighted agent transcript, goal run, or swarm run (`Main` returns to the main conversation). In an agent's view, type to message that agent |
| `Esc` | Activity / Session view | Close the Activity panel, then return to Main |
| `Ctrl+S` | Chat | Stash prompt (save current input; press again to restore) |
| `Tab` | Chat | Show or hide thinking traces for this session (hidden by default) |
| `Shift+Tab` | Chat / Permission | Cycle Auto → Normal → Plan → Auto. Auto is the interactive default and allows edits and shell commands without prompting. |
| `Page Up / Down` | Global | Scroll conversation by one page (scrolls the zoomed transcript in a session view) |
| `Ctrl+Home / End` | Global | Jump to top / bottom of conversation |
| `Up / Down` | Chat | Navigate command history |
| `Ctrl+Enter` | Chat | Insert newline (also `Alt+Enter`, `Shift+Enter`, `Ctrl+J`) |
| `Y` / `Enter` | Permission | Allow |
| `A` | Permission | Always allow in this project, by the [rule](#permission-rules) shown |
| `N` / `Escape` | Permission | Deny |
| `Ctrl+E` | Permission | Toggle explanation details |
| `Ctrl+G` | Chat | Look through what changed |
| `Ctrl+Y` | Chat | View attached images and long pastes before sending |
| `Alt+S` | Chat | Hide or show the sidebar |
| Click, `↑` / `↓`, numbers | Questions | Click a label to pick or toggle it. Use ↑ / ↓ to highlight and numbers to pick. Ctrl+Space toggles a multi-select choice. |
| `Tab` / `Shift+Tab` | Questions | Advance or go back while keeping your answers. |
| Type, `Ctrl+A` | Questions | Type to extend the highlighted description, or select it with Ctrl+A and rewrite it. Enter keeps the answer and sends any edited description as context after review. |
| `Enter` | Questions | Accept the current choice. The last question opens review. |
| Click, `1`–`4` / `Enter` | Review | Click an answer or press its number to edit it. Click the send button or press Enter to send all answers. |
| `j` / `k` | Pickers | Navigate down / up (vim-style) |
| `Ctrl+N` / `Ctrl+P` | Pickers | Navigate down / up |
| `q` / `Escape` | Transcript | Exit transcript mode |
| `Esc Esc` | Chat | [Undo](#undo) your last message and what came of it, files included (double-press within 400ms) |

### Headless

Provide `-p` / `--prompt` to run non-interactively:

```bash
gambit -p "Summarize the README"                             # text output
gambit -p "Refactor this file" --output-format stream-json   # streaming JSON events
gambit -p "List the open TODOs" --permission-mode Auto-accept
gambit -p "What is wrong with this UI?" --image ./screenshot.png
```

Flags:

| Flag | Description |
|---|---|
| `-p` / `--prompt` / `--print` | Prompt string (enables headless mode). |
| `--output-format` | `text` (default), `json`, or `stream-json`. |
| `--events` | Shortcut for `--output-format stream-json`. |
| `--verbose` | Include intermediate events in headless output. |
| `--include-partial-messages` | Emit in-progress deltas when streaming JSON events. |
| `--image` | Attach an image file to the prompt (repeatable). |
| `--allowed-tools` | Comma-separated allowlist of tool IDs. |
| `--system-prompt` | Replace the system prompt. |
| `--append-system-prompt` | Append to the system prompt (repeatable). |
| `--append-system-prompt-file` | Append the contents of a file (repeatable). |
| `--permission-mode` | `Normal`, `Plan`, `Auto-accept` (default), or `acceptEdits`, which allows file edits and read-only commands. Calls that would ask are denied. |
| `--agent` | Run as an [agent](#run-a-conversation-as-an-agent). Also works without `-p`. |
| `--max-cost <usd>` | Stop when this run has cost that much. |
| `--trust` | Load the project's plugins without having trusted the folder. |
| `--mcp-config` | Path to an MCP config file. |
| `-c` / `--continue` | Continue this project's last conversation. |
| `-r` / `--resume [id\|query]` | Resume a conversation by id, or open the picker (an optional query pre-filters the list). |
| `-h` / `--help` | Show the CLI help (`gambit acp --help` shows ACP help). |
| `-V` / `--version` | Print the version. |

### Reviews of pull requests

A GitHub Actions workflow lets Gambit review each pull request and post what it found as a comment. [Reviewing pull requests](docs/pull-request-reviews.md) says how to set it up and what it can access.

### Agent Client Protocol (ACP)

Run Gambit as an [ACP](https://agentclientprotocol.com/) agent over stdio:

```bash
gambit acp
```

Configure provider credentials in Gambit first, then configure your ACP client to launch `gambit acp`. The client supplies the absolute workspace path when opening a session. Gambit supports new, list, resume, close, prompt, cancel, text/resource/image content, streaming assistant messages, tool-call updates, and client-side permission requests.

Model, permission mode, and reasoning effort are exposed as native ACP session configuration options. Gambit also advertises its full built-in catalog and project/user custom slash commands; use `/model <model-id>` to switch models directly.

Each ACP process binds to the first workspace requested by its client. Start another process for a different workspace. Text, resource-link, and image prompts are supported; audio prompts, additional workspace directories, and client-supplied MCP servers are not advertised yet. MCP servers already configured in Gambit remain available to the runtime.

See [Using Gambit over ACP](docs/acp.md) for Zed setup, command behavior, protocol coverage, and current limitations.

## Built-in tools

Default registered tools (see `src/tools/builtins/index.ts`):

- `read` — read files or directories with line-numbered, paged output (`offset`, `limit`).
- `glob`, `grep` — find files by glob and search file contents with ripgrep.
- `updateTodos` — show the steps of the current work and their state.
- `webFetch`, `webSearch` — load web pages as text and search the web; see [Web](#web).
- `edit`, `write`, `patchFile` — exact-string edits, full-file writes, and multi-file unified diffs.
- `bash` — run shell commands via `bash -lc`, with optional workdir, background mode, and per-call timeout.
- `slashCommand` — invoke a registered slash command.
- `activateSkill` — load an Agent Skill's full instructions on demand. Only registered when at least one skill is installed.
- `listTasks`, `getTaskStatus`, `readTaskOutput`, `waitForTasks`, `cancelTask` — inspect and control background shell/agent tasks.
- `writeMemory` / `deleteMemory` — remember or forget something across sessions. See [Memory](#memory).
- `spawnAgent` — delegate to a local subagent (`default`, `explorer`, `reviewer`, `worker`, or a [custom agent](#custom-agents)).
- `runAgents` — launch and collect a batch, or return task IDs for background work.
- `sendMessage` — steer a working agent, or have a finished one continue.
- `schedule` — get a prompt later or repeatedly; see [loops](#loops).
- `startTeam`, `teamTasks`, `messageTeam` — run an [agent team](#agent-teams) that shares a task list and messages.
- `askUserQuestion` — ask the user multiple-choice questions during execution.
- `workflow` — execute a deterministic JavaScript workflow with `callTool()`, `agent()`, `parallel()`, `pipeline()`, `phase()`, `log()`, `args`, and a rough `budget`.
- `enterPlanMode` / `exitPlanMode` — structured plan-then-execute workflow. The agent explores the codebase, writes a plan, gets user approval, then implements.
- MCP management: `list-mcp-servers`, `add-mcp-server`, `remove-mcp-server`, `toggle-mcp-server`, `list-mcp-tools`, `call-mcp-tool`, `list-mcp-resources`, `read-mcp-resource`, `list-mcp-resource-templates`, `list-mcp-prompts`, `get-mcp-prompt`. Tools of connected servers are called `mcp__<server>__<tool>`.
- Loading tools on demand: `findTools`, `useTool`. See [Tools on demand](docs/mcp.md#tools-on-demand).

## MCP support

Gambit is an MCP **client** (no server mode) implementing specification revision **2026-07-28** with two transports:

- `stdio` — spawn a local process (`command`, `args`, optional `cwd`, `env`).
- `streamable-http` — connect to a remote HTTP server (`url`, optional static `auth` headers).

Protocol negotiation is automatic. On connect Gambit probes the server with `server/discover`; servers that support 2026-07-28 are driven over the stateless protocol (per-request `_meta` envelope, `resultType`, `subscriptions/listen`), and older servers fall back to the legacy 2025-era `initialize` handshake.

- **Tasks extension** (`io.modelcontextprotocol/tasks`, Beta) — a long-running `tools/call` may return a task handle; Gambit polls `tasks/get` at the server's `pollIntervalMs`, returns the finished result, surfaces failed or cancelled tasks as errors, and sends a cooperative `tasks/cancel` when the run is aborted.
- **List-change subscriptions** — `list_changed` notifications for tools, prompts, and resources refresh Gambit's discovery cache so new tools show up without a reconnect.
- **Results and annotations** — `structuredContent` is preferred over the mirrored text block and validated against `outputSchema`; tool `annotations` supply display titles and are passed to the permission layer as untrusted metadata only (they never skip a prompt).
- **Client capabilities** — elicitation, sampling, and roots are not declared, so servers that require them fail with a clear capability error.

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

If the model has only been thinking when you write, it starts over with your message, which costs the thinking tokens spent so far. Text and tool calls it has begun are finished first. MCP tools still have to finish first, too. In editors using ACP, a message has to wait until the turn ends. With `-p`, the run ends with the last turn: Gambit waits for background agents, but not for background commands.

## Undo

`Esc Esc` takes the conversation back to before your last message, along with the files Gambit changed because of it. Press it again to go back further, up to 50 messages in this session. `/redo` right afterwards brings everything back, files included.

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

1. **Catalog (~100 tokens per skill)** — discovered skills are listed as `name (scope) — description` in the description of the `activateSkill` tool, where scope is `project`, `user` or `builtin`. The model sees the list up front.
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

Supported frontmatter fields: `name` (optional; defaults to the directory name, a mismatch warns and the frontmatter name is used), `description` (required; keep ≤1024 chars per agentskills.io), `license`, `compatibility`, `allowed-tools` (limits the rest of the turn to those tools). Skills missing a description are skipped and a warning is logged.

### Skill settings

General settings such as `showThinking`, `nextSteps`, `animations` and `maxDepth` are documented in [Configuration](#configuration). Skill-specific options:

- `SKILL_CATALOG_CHAR_BUDGET` — truncation budget for the catalog embedded in the tool description (default `8000`). Long catalogs are summarized with a `… (N more skills)` note.
- `GAMBIT_MAX_DIRECT_MCP_TOKENS` — MCP tools that take more than this together are loaded only when needed (default `2000`; `0` for always). See [Tools on demand](docs/mcp.md#tools-on-demand).
- `gambit` and `gambit-config` live under `.agents/skills/` and are embedded into Gambit as built-in skills, so every installation has them in every folder. A project or user skill with the same name overrides the built-in one.

The `activateSkill` tool is always registered because the built-in skills are always installed.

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

| Key | Default | Meaning |
|---|---|---|
| `maxDepth` (also `max_depth`, `maxDelegationDepth`) | unset | Maximum nested delegated-agent launch depth. `GAMBIT_MAX_DELEGATION_DEPTH` (legacy `GAMBIT_MAX_DEPTH`) overrides it when set; effective default `5`. |
| `theme` | `gambit-dark` | Color theme id chosen in `/themes` (`gambit-dark`, `gambit-light`, `dracula`, `nord`, …). |
| `showThinking` (also `show_thinking`) | `false` | Show thinking traces at startup. `Tab` toggles them for the session; reasoning effort and stored messages are unchanged. |
| `sidebar` | `true` | Show the sidebar when the terminal is wide enough. `Alt+S` or `/sidebar` toggles it. |
| `animations` | `true` | Move the picture behind the start screen. It also stands still over SSH and pauses while the terminal is not focused. |
| `nextSteps` | `true` | End replies with what you can do next. |
| `spendingLimit` | unset | US dollars a conversation may cost before Gambit asks; `/cost limit <amount>` sets it. |
| `compactionModel` | unset | Model that writes compaction summaries; the conversation's own model when unset. |
| `providers` | `{}` | Credentials per provider id (`openrouter`, `openai`, `chatgpt`, `anthropic`, `lmstudio`, `zai`): `apiKey`, `baseURL`, and for ChatGPT Plus/Pro also `accessToken`, `refreshToken`, `expiresAt` and `accountId`. Written by `/connect`. |

Environment variables:

| Variable | Meaning |
|---|---|
| `GAMBIT_DATA_HOME` | Directory for config, conversations, skills, commands, prompts, plugins and other user data (default `~/.gambit`). |
| `GAMBIT_MODEL` | Default model id when none is selected. |
| `OPENROUTER_MODEL` | Back-compat default model id override. |
| `OPENROUTER_API_KEY` | OpenRouter key override for `/connect`. |
| `OPENAI_API_KEY` | OpenAI key override for `/connect`. |
| `ANTHROPIC_API_KEY` | Anthropic key override for `/connect`. |
| `ZAI_API_KEY` | Z.AI Coding Plan key override for `/connect`. |
| `LMSTUDIO_BASE_URL` | LM Studio server URL override (default `http://localhost:1234/v1`). |
| `GAMBIT_LMSTUDIO_CONTEXT_LENGTH` | Context window assumed for `lmstudio:` models (default `128000`). |
| `OPENAI_CODEX_ACCESS_TOKEN` | Optional Codex subscription access token for `codex/` models. |
| `CODEX_AUTH_FILE` | Path to Codex `auth.json` (default `~/.codex/auth.json`). |
| `OPENROUTER_REFERRER` | `HTTP-Referer` header sent to OpenRouter (default `https://github.com/opentui/gambit`). |
| `OPENROUTER_TITLE` | `X-Title` header sent to OpenRouter (default `Gambit TUI Agent`). |
| `GAMBIT_MAX_DELEGATION_DEPTH` | Maximum nested delegated-agent launch depth (default `5`). `GAMBIT_MAX_DEPTH` is a legacy alias. |
| `GAMBIT_MAX_AGENT_STEPS` | Maximum model/tool loop steps per agent turn (default `200`). |
| `GAMBIT_MAX_DIRECT_MCP_TOKENS` | MCP tool definitions larger than this together are loaded only on demand (default `2000`; `0` for always). |
| `SLASH_COMMAND_TOOL_CHAR_BUDGET` | Character budget for slash commands in the system prompt (default `15000`). |
| `SKILL_CATALOG_CHAR_BUDGET` | Character budget for the skill catalog in the `activateSkill` tool description (default `8000`). |
| `PROJECT_DOC_MAX_BYTES` | Byte limit for the project-doc prompt fragment (default `64000`). |
| `PROJECT_DOC_FALLBACK_FILENAMES` | Comma-separated fallback project doc filenames when `AGENTS.md` is absent. |
| `WORKSPACE_ROOT` | Override the workspace root directory (default: current directory). |
| `GAMBIT_REPO`, `GAMBIT_BIN_DIR`, `GAMBIT_INSTALL_REF`, `VERSION` | Installer and `gambit update` overrides; see [Install](#install). |

## Runtime data

Gambit writes runtime state under `~/.gambit/` (or `GAMBIT_DATA_HOME`), never in the repository:

- `config.json` — settings, including provider credentials (see [Configuration](#configuration)).
- `conversations/` — conversation transcripts.
- `tasks/` — background task records and output logs.
- `memory/` — typed memory markdown files (`user`, `feedback`, `project`, `reference`) and the generated `MEMORY.md` index.
- `plans/` — plan mode documents.
- `commands/`, `skills/`, `prompts/`, `agents/`, `plugins/` — user-scope customization.
- `builtin-skills/<version>/` — materialized files of the built-in skills, rewritten per Gambit version.
- `hooks.json` — user command hooks.
- `mcp-servers.json` — MCP server config.
- `model-selection.json` — active model.
- `permission-rules.json` — global permission rules.
- `trusted-folders.json` — folders you have trusted.
- `usage/` — daily usage and cost records.
- `sessions/` — input history; `history.json` is the legacy path.
- `worktrees/` — git worktrees created for isolated agents.
- `tool-results/` — large tool output saved to files.
- `logs/` — runtime warnings.

Project-level `.gambit/` holds customization only: `skills/`, `agents/`, `commands/`, `prompts/`, `plugins/`, `hooks.json`, and `permissions.json`. None of this is committed — keep it gitignored.

## Development

```bash
bun install                       # install dependencies
make build                         # type-check + test
make compile                       # build native binary
make install                       # compile + install to ~/.local/bin
make link-local                    # symlink for global dev use
bun run src/gambit.tsx             # run CLI from source
bun run src/index.tsx              # dev UI entry with hot-reload
bun test                           # run the test suite
bun run typecheck                  # type-check
bun run lint                       # Biome lint
```

### Project layout

Runtime diagrams (entry points, one turn, tool pipeline, delegation, persistence) live in [docs/architecture.md](docs/architecture.md).

```
src/
├── acp/            # Agent Client Protocol (ACP) server and protocol mapping
├── agents/         # Agent definitions and runtime logic
├── app/            # Launch options, bootstrap, help, headless runner, install
├── config.ts       # Environment-driven configuration (paths, budgets, limits)
├── conversation/   # Conversation state machine and runner
├── hooks/          # Hooks: commands from hooks.json, and plugins
├── lib/            # Shared utilities (diff, slash commands, shortcuts, MCP config, ...)
├── memory/         # Typed memory persistence
├── permissions/    # Permission engine and prompts
├── plans/          # Plan mode storage and utilities
├── questions/      # AskUserQuestion engine
├── repl/           # Interactive REPL and input routing
├── review/         # /review: git targets, reviewer prompts, check pipeline
├── session/        # Session transcripts and model selection
├── tasks/          # Background task runtime (shell + agent)
├── teams/          # Agent teams: shared tasks, messages, runner
├── tools/          # Built-in tools, registry, MCP client bridge
├── trajectory/     # ATIF trajectory export and validation
├── types/          # Shared TypeScript types
├── ui/             # @opentui/react components (panels, overlays, pickers)
├── workboard/      # Work-item store (placeholder)
├── workflows/      # Dynamic workflow parsing and runtime
├── App.tsx         # Root component: launch options + bootstrap → AppShell
├── index.tsx       # Dev UI entry (hot-reload)
└── gambit.tsx      # CLI entry (binary target)
```

Project-scope Agent Skills live in `.agents/skills/`; the `gambit` and `gambit-config` skills there are the built-ins embedded at build time.

### Cutting a release

Release binaries are built by `.github/workflows/release.yml`. Push a `v*` tag, or run the **Release** workflow manually from a branch and pick a `patch`, `minor`, `major` or `custom` bump; a manual run bumps `package.json`, commits it and pushes the tag itself:

```bash
git tag v0.21.0
git push origin v0.21.0
```

The workflow runs the type-check and tests, cross-compiles for all supported platforms using `bun build --compile`, and publishes them with a `manifest.json` of SHA256 checksums and a `SHA256SUMS` file. After the release lands, `install` resolves `latest` (and `stable`) to that tag.

## Security

- Never commit secrets. Use a `.env` file (gitignored) for environment variables.
- Tools and agents declare the minimal permissions they require; user approval is requested at runtime.
- Runtime state under `.gambit/` is not committed.

## Contributing

Gambit follows Conventional Commits. All PRs must pass `bun test` and `bun run typecheck`. See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) for detailed contributor guidelines.
