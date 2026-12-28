# Gambit in Blood: plan and parity checklist

Goal: feature parity with the TypeScript version, then remove it, so that about 99% of the
repository is well-organized [Blood](https://github.com/anomalyco/blood). Branch `blood/rewrite`,
Blood 0.0.25. History and reasons are in [`blood-migration.md`](blood-migration.md).

## Rules

1. **Build on Blood's packages.** Before porting a module, look in `std` and the first-party
   packages (`rg -i WORD` in the installed skill's `pkg.sig`). Write code only for what is Gambit's
   own, and note here when a package was looked at and does not fit.
2. **Port behaviour, not code.** The TypeScript tests say what must hold; carry their cases over.
3. **Share the files.** Conversations, settings, rules and trusted folders in `~/.gambit` stay
   readable and writable by both versions until the cutover.
4. **Everything outside a package is a service**, so that tests run without network, disk or
   terminal.

## Packages

| Package | Job | Built on |
|---|---|---|
| `gambit.paths` | Path rules of the host, home, project root, which `bash` | `std.path` |
| `gambit.files` | Text files people edit too, with a YAML header | `yaml` |
| `gambit.config` | `.env`, environment and `~/.gambit` settings | `config` |
| `gambit.providers` | Models of all providers behind one request and one answer: chat completions, OpenAI's responses, Anthropic's messages | `http`, `schedule`, `std.Json` |
| `gambit.accounts` | Keys and logins, ChatGPT sign-in, lists of models with windows and prices | `http` |
| `gambit.tools` | What the model can do. One struct per tool gives parser and JSON Schema | `walk`, `regex`, `diff`, `std.JsonSchema` |
| `gambit.web` | Loading web pages as text, and searching the web | `http`, `html`, `std.url` |
| `gambit.mcp` | Client for MCP servers. Blood's `mcp` package is a server | `http`, `jsonrpc` |
| `gambit.memory` | Saved memories, and how the model is told | |
| `gambit.script` | Scripts of the model that call tools | `lua` |
| `gambit.skills` | Installed and built-in skills and their instructions | |
| `gambit.pack` | Puts the built-in skills into the source. Only for working on Gambit | |
| `gambit.prompt` | System prompt: built-in text, workspace, project docs, environment | |
| `gambit.mentions` | `@file` in a message: suggesting and attaching | `walk`, `fuzzy` |
| `gambit.permissions` | Modes, rules, trust, reading shell commands | `walk` globs |
| `gambit.compaction` | Summarizing older messages | |
| `gambit.roles` | Kinds of agents, custom agent files, git worktrees for agents | |
| `gambit.hooks` | Commands from `hooks.json` that run at certain points, and what their answers mean | `regex` |
| `gambit.teams` | Who is in a team, its tasks, and who gets what next | |
| `gambit.loops` | Prompts that come again: times as people write them, and what each step changes | |
| `gambit.review` | What a review looks at, what its agents are told, and what becomes of their findings | the `git` program |
| `gambit.agent` | The turn loop, behind the `Frontend` and `Model` services, and the board: agents and commands running beside it, each in a task of its own | `std.tasks`, `std.sync` |
| `gambit.session` | Saved conversations | `std.Uuid` |
| `gambit.bell` | Waking a task that waits, any number of times. `std.sync.WaitFlag` works only once | `std.sync` |
| `gambit.acp` | `gambit acp`: conversations inside of editors | `jsonrpc` |
| `gambit.pictures` | Images made ready for models, and small versions to show | `image` |
| `gambit.commands` | Commands and templates people write as files, and filling them in | |
| `gambit.changes` | What Gambit's tools changed in files: noted on disk, listed as diffs, undone and redone | `diff`, `std.compress` |
| `gambit.usage` | What requests cost, by conversation and day, and the limit on it | |
| `gambit.launch` | Startup, the start of a turn and commands shared by both front ends | |
| `gambit.markdown` | Markdown and code as styled lines | `md`, `syntax`, `mermaid`, `ui.tokens` |
| `gambit.app` | `gambit`, the one program: opens the UI, runs `-p`, or updates | |
| `gambit.update` | `gambit update` | `http`, `cli` derive |
| `gambit.cli` | `gambit -p` | `cli` derive |
| `gambit.tui` | Terminal UI, in the design of the TypeScript version | `tui`, `fuzzy`, `diff`, `git` |

## Parity checklist

Done means it works and is tested. Partly says what is missing.

### Tools

- [x] `read`, `write`, `edit`, `glob`, `grep`, `patchFile`, confined to the workspace
- [x] `bash`: time limit, stops when the user stops, `background`
- [x] `updateTodos`
- [x] `askUserQuestion`, `enterPlanMode`, `exitPlanMode`
- [x] `webFetch`, `webSearch`, with rules by site
- [x] `writeMemory`, `deleteMemory`, `activateSkill` with its `allowed-tools`
- [x] `slashCommand` and commands from `.gambit/commands`, prompt templates from `.gambit/prompts`
- [x] `spawnAgent`, `runAgents`, `sendMessage`, `waitForTasks`, `readTaskOutput`, `listTasks`, `getTaskStatus`, `cancelTask`, custom agents, worktrees. Agents and background commands are kept with their conversation; agents go on after a restart
- [x] MCP servers over stdio and HTTP, of both generations of the protocol, their tools also on demand, `/mcp`, `--mcp-config`. Partly: servers on the network are asked every five minutes whether their tools have changed
- [x] `runScript`: scripts that call tools (`lua`), several at a time. In the TypeScript version a part of `workflow`, in JavaScript
- [x] `workflow`: agents in scripts, in Lua: one, several, or each item of a list through all steps. Partly: a workflow does not go on after a restart

### Conversation

- [x] Saving, `--continue`, `--resume`, conversations of either version
- [x] Permission modes, rules of the user and the project, `--allowed-tools`, trusted folders
- [x] Step limit, `--max-cost`
- [x] System prompt: `system.prompt.md` of the workspace, `AGENTS.md`, memories, skills, environment
- [x] Built-in skills `gambit` and `gambit-config`, in every folder. They describe this version: change them with each feature, then run `blood run gambit.pack.main`
- [x] Turn context: time, mode, plan file, running work. Partly: not what changed in the repository since the last turn
- [x] Next steps, which Tab takes over into the composer, and goals with `/goal`, in loops and `-p` too
- [x] Compaction, by itself when the window is 85% full and with `/compact [focus]`; `compactionModel` in `config.json`. The plan, todos and running work are carried over
- [x] Undo with `Esc Esc` and `/redo`, files included, also after a restart; `/fork`, `/tree`
- [x] Usage records shared with the TypeScript version, `/cost`, `/context` with all parts of the original, spending limits per conversation or for all
- [x] Images: `Ctrl+V`, dropped files, `--image`, kept with the conversation, `Ctrl+Y` to look at them. Partly: drawn with half blocks only, no Kitty or Sixel graphics, and no AVIF
- [x] Hooks from `hooks.json`, all events. Differences: several hooks for one event run one after the other, and a change of the mode during a turn reaches them with the next one
- [x] JavaScript plugins: dropped (decided 2026-12-28). Plugins come later, in Lua or in Blood

### Providers

- [x] OpenRouter, with the choice of a host for a model
- [x] OpenAI, Anthropic, ChatGPT sign-in, LM Studio, Z.AI, `/connect`; `codex/` models with the login of the `codex` program
- [x] New attempts after network errors and when a provider is busy (`schedule`)
- [x] What a model thought goes back to it with the next request, also after a restart

### Terminal UI

- [x] Streaming transcript, tool lines, thinking, command menu, prompt history
- [x] Model and conversation pickers, permission questions with the change shown
- [x] Esc and Ctrl+C stop a turn or a running command; Shift+Tab changes the mode
- [x] The original's look: header, message blocks, folded calls, inline changes, dialogs, status line, all 14 themes with `/themes`
- [x] Welcome screen with the turning chess piece
- [x] Highlighted code, Markdown with tables
- [x] Multi-line composer; long pastes are folded into `[Pasted text]`, which `Ctrl+Y` opens
- [x] `@file` and `@agent` mentions with suggestions, `@template`, `!` commands
- [x] Prompts of earlier sessions with the arrows and Ctrl+R; Ctrl+S sets one aside
- [x] Mouse: wheel, scrollbar, clicking folded lines, selecting and copying text. Clicks in dialogs, pickers, menus and the activity drawer. Partly: copying over SSH needs OSC 52
- [x] Sidebar with todos, changes, running work and cost; activity drawer (Ctrl+B) with a search (`/`); the conversation of an agent
- [x] Change viewer (Ctrl+G or `/diff`), in one column or side by side
- [x] `mermaid` diagrams: flowcharts, state and sequence diagrams, pies. Others show their source
- [x] Trust question, form for questions, plan review
- [x] Thinking is saved with the conversation
- [x] Messages to a running turn; the up arrow takes back one that waits
- [x] `/compact`, `/memory`, `/skill`, `/agents`, `/tasks`, `/sidebar`, `/hooks`, and `# note` to save a memory
- [x] `/swarm`
- [x] `/workflow [edit|stop] <task>`

### Around it

- [x] `-p` with `text`, `json` and `stream-json`
- [x] `-p` waits for background agents and goes on with their results
- [x] `--image`
- [x] `--agent`, in the terminal UI and with `-p`
- [x] Teams: `startTeam`, `teamTasks`, `messageTeam`, `/team`
- [x] Loops: `/loop`, `schedule`
- [x] `/review [fix] [deep] [all] [target]`
- [x] ACP server (`gambit acp`, `jsonrpc`), several conversations and folders at a time. Partly: MCP servers of the editor are not connected, and agents cannot ask questions there
- [x] Trajectory export: not ported (2026-12-28). No command of the TypeScript version reaches it
- [x] One `gambit` program, `gambit install`, `gambit update`, installers, `release-blood.yml` for all seven platforms. Partly: the workflow builds and tests on all of them, but has published nothing yet
- [ ] Remove `src/` and the Bun toolchain

## Order

1. Goals, the rest of the UI.
2. Cutover: delete `src/` and the Bun tooling.

## Decisions on packages

- `diff.apply_unified` is not used for `patchFile`: it trusts the line counts in hunk headers, which
  models often get wrong. `edit` and previews do use `diff`.
- `walk` and `regex` replace the `bgrep` program for `glob` and `grep`; nothing has to be installed.
- `git` (the package) reads branches, but the status for the system prompt comes from the `git`
  program. The package does not apply line-ending settings, so on Windows it reports untouched files
  as changed. It also ignores the global ignore file and refuses some clones.
- `yaml` refuses headers such as `description: Use when: ...`, which skills often have. Those are
  read line by line instead.
- `schedule` (the package) is about retries and cron. Loops keep to an interval from their start and to
  the user's clock, so they have their own arithmetic.
- No package reads shell commands, so `gambit.permissions` has a small reader of its own.

- `tui.run` has no hook for painting a canvas, so the welcome scene is drawn as rows of text.
- `blood/tui/themes.blood` was generated from `src/ui/theme.ts`. Change it by hand from now on.

## Known differences from the TypeScript version

- When the model runs a command file with `slashCommand`, shell commands in it are not run for it: it
  is told to run them with `bash`, where the user's rules apply. The TypeScript version asked once for
  all of them.
- Only a step that the answer itself offers is suggested. The TypeScript version pays a second
  request to guess one when there is none.
- `/goal run the tests` keeps its first word: `run` is a command only when it stands alone.
- `@` suggests what git would track instead of skipping a fixed list of folders. Names with spaces or
  brackets work too: `@"my notes.txt"`, `@app/[id]/page.tsx`.
- Compaction adds the summary to the conversation's file instead of removing the older messages from
  it, so they can still be read. The TypeScript version can go on from such a file, but starts with
  the whole conversation.
- `/compact` does nothing when the summary would not be shorter.
- A command after `!` is not checked against the permission mode: the user typed it.
- Unknown options and misspelled values are errors instead of being ignored: a misspelled
  `--permission-mode` used to fall back to allowing everything.
- Plan mode and Accept-edits count fewer commands as harmless: settings in front of a command
  (`GIT_EXTERNAL_DIFF=x git diff`), `sed` beyond printing lines, `sort -ofile`, `hostname name`.
- The built-in prompt (`blood/prompt/builtin.blood`) only describes what this version can do. Extend
  it with each feature, from `system.prompt.md`.
- Blood's TLS is unaudited, and it carries the API key. This has to change before Blood ships by
  default.

## Checking

```sh
blood test
blood check && blood lint
blood build gambit.app.main -o out/gambit
blood bench blood/tui/transcript_bench_tests.blood   # after changes to how the conversation is drawn
```

Commands on one store cancel each other. To run several at once, give each its own: `blood --db DIR ...`.
