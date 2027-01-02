# Gambit in Blood: plan and parity checklist

Goal: feature parity with the TypeScript version, then remove it, so that about 99% of the
repository is well-organized [Blood](https://github.com/anomalyco/blood), version 0.0.30. The
TypeScript version was removed on 2026-12-28, when branch `blood/rewrite` was merged into `main`. Its
last state is commit `1fbb91b`. History and reasons are in [`blood-migration.md`](blood-migration.md).

## Rules

1. **Build on Blood's packages.** Before porting a module, look in `std` and the first-party
   packages (`rg -i WORD` in the installed skill's `pkg.sig`). Write code only for what is Gambit's
   own, and note here when a package was looked at and does not fit. With each release of Blood, go
   through its new packages and through these notes again: what Blood has now replaces what is here.
2. **Keep the files.** Conversations, settings, rules and trusted folders that version 0.25 wrote to
   `~/.gambit` stay readable.
3. **Everything outside a package is a service**, so that tests run without network, disk or
   terminal.

## Packages

They are listed in [`architecture.md`](architecture.md#packages).

## Parity checklist

Done means it works and is tested. Partly says what is missing. Last checked against the code on
2026-12-29, for `0.29.0`.

### Tools

- [x] `read`, `write`, `edit`, `glob`, `grep`, `patchFile`. Changes stay in the workspace; reading [elsewhere](permissions.md#reading-outside-of-the-folder) goes by the mode
- [x] `bash`: time limit, stops when the user stops, `background`, and `tty` with `writeStdin`
- [x] `viewImage`. New, not in the TypeScript version
- [x] `updateTodos`
- [x] `askUserQuestion`, `enterPlanMode`, `exitPlanMode`
- [x] `webFetch`, `webSearch`, with rules by site
- [x] `writeMemory`, `deleteMemory`, `activateSkill` with its `allowed-tools`
- [x] `slashCommand` and commands from `.gambit/commands`, prompt templates from `.gambit/prompts`
- [x] `spawnAgent`, `runAgents`, `runForEach` for up to 1,000 like items, `sendMessage`, `waitForTasks`, `readTaskOutput`, `listTasks`, `getTaskStatus`, `cancelTask`, custom agents, worktrees. Agents and background commands are kept with their conversation; agents go on after a restart
- [x] MCP servers over stdio and HTTP, of both generations of the protocol, their tools also on demand (`findTools`, `useTool`), `/mcp`, `--mcp-config`. Partly: servers on the network are asked every five minutes whether their tools have changed
- [x] `runScript`: scripts that call tools (`lua`), several at a time. In the TypeScript version a part of `workflow`, in JavaScript
- [x] `workflow`: agents in scripts, in Lua: one, several, or each item of a list through all steps. Partly: a workflow does not go on after a restart
- [x] `lsp`: definitions, uses, types, symbols and problems from the language servers that are installed. Errors in changed files are told to the model by themselves (`gambit.lsp`, [`lsp.md`](lsp.md)). New, not in the TypeScript version. Partly: agents in a worktree have no server, and changes by commands are not noticed

### Conversation

- [x] Saving, `--continue`, `--resume`, conversations of either version
- [x] Permission modes, rules of the user and the project, `--allowed-tools`, trusted folders
- [x] Step limit, `--max-cost`
- [x] System prompt: `system.prompt.md` of the workspace, `AGENTS.md`, memories, skills, environment
- [x] Built-in skills `gambit` and `gambit-config`, in every folder. They describe this version: change them with each feature, then run `blood run gambit.pack.main`
- [x] Turn context: time, mode, plan file, running work, and what changed in the repository since the last turn
- [x] Next steps, which Tab takes over into the composer, and goals with `/goal`, in loops and `-p` too
- [x] Compaction, by itself when the window is 85% full, or earlier with `compactAt`, and with `/compact [focus]`; `compactionModel` in `config.json`. The plan, todos and running work are carried over
- [x] Known keys are hidden from the model, hooks and saved conversations, and put back into files (`gambit.secrets`)
- [x] Undo with `Esc Esc` and `/redo`, files included, also after a restart; `/fork`, `/tree`
- [x] Usage records shared with the TypeScript version, `/cost`, `/context` with all parts of the original, spending limits per conversation or for all
- [x] Images: `Ctrl+V`, dropped files, `--image`, kept with the conversation, `Ctrl+Y` to look at them. Drawn with half blocks, or sharply with `imageProtocol`. Partly: no AVIF
- [x] Hooks from `hooks.json`, all events. Differences: several hooks for one event run one after the other, and a change of the mode during a turn reaches them with the next one
- [x] Plugins, in Lua: events, tools, commands, dialogs and themes, `/plugins` (`gambit.plugins`). JavaScript plugins were dropped (decided 2026-12-28)

### Providers

- [x] OpenRouter, with the choice of a host for a model
- [x] OpenAI, Anthropic, ChatGPT sign-in, LM Studio, Z.AI, Ollama, Amazon Bedrock, any OpenAI-compatible server (`custom`), `/connect`; `codex/` models with the login of the `codex` program
- [x] The window of a model set by hand: `models` in `config.json`
- [x] The start of a conversation and its results fitted to the window, from 4,000 tokens on ([`guide.md`](guide.md#small-windows)). New, not in the TypeScript version
- [ ] For `custom`: prices set by hand, for servers whose list has none, and more than one such server
- [x] New attempts after network errors and when a provider is busy (`schedule`)
- [x] What a model thought goes back to it with the next request, also after a restart

### Terminal UI

- [x] Streaming transcript, tool lines, thinking, command menu, prompt history
- [x] Notifications when Gambit needs the user and its window is not in front, and its status for the terminal (OSC 7501). New, not in the TypeScript version
- [x] Model and conversation pickers, with a search in what was said, permission questions with the change shown
- [x] Esc and Ctrl+C stop a turn or a running command; Shift+Tab changes the mode
- [x] The original's look: header, message blocks, folded calls, inline changes, dialogs, status line, all 14 themes with `/themes`
- [x] Welcome screen with the turning chess piece
- [x] Highlighted code, Markdown with tables
- [x] Multi-line composer; long pastes are folded into `[Pasted text]`, which `Ctrl+Y` opens
- [x] `@file` and `@agent` mentions with suggestions, `@template`, `!` commands
- [x] Prompts of earlier sessions with the arrows and Ctrl+R; Ctrl+S sets one aside
- [x] Mouse: wheel, scrollbar, clicking folded lines, selecting and copying text. Clicks in dialogs, pickers, menus and the activity drawer. Over SSH the terminal copies (OSC 52)
- [x] Sidebar with todos, changes, running work and cost; activity drawer (Ctrl+B) with a search (`/`); the conversation of an agent
- [x] Change viewer (Ctrl+G or `/diff`), in one column or side by side
- [x] `mermaid` diagrams: flowcharts, state and sequence diagrams, pies. Others show their source
- [x] Trust question, form for questions, plan review
- [x] Thinking is saved with the conversation
- [x] Messages to a running turn; the up arrow takes back one that waits
- [x] `/compact`, `/memory`, `/skill`, `/agents`, `/tasks`, `/sidebar`, `/hooks`, `/lsp`, `/plugins`, `/permissions`, `/mode`, and `# note` to save a memory
- [x] `/swarm`
- [x] `/workflow [edit|stop] <task>`

### Around it

- [x] `-p` with `text`, `json` and `stream-json`
- [x] `-p` waits for background agents and goes on with their results
- [x] `--image`
- [x] `gambit trace`: a page with the requests of a conversation, recorded with the setting `trace`. New, not in the TypeScript version
- [x] `--agent`, in the terminal UI and with `-p`
- [x] Teams: `startTeam`, `teamTasks`, `messageTeam`, `/team`
- [x] Loops: `/loop`, `schedule`
- [x] `/review [fix] [deep] [all] [target]`
- [x] ACP server (`gambit acp`, `jsonrpc`), several conversations and folders at a time, with the MCP servers of the editor, questions, plans, sign-in, loading, copying and deleting. All that T3 Code uses ([`acp.md`](acp.md#configure-t3-code)). Version 1, and version 2 with agents as conversations of their own, background work and turns that Gambit starts itself. Version 2 is a preview at the end of 2026: look at its changes before each release
- [x] Trajectory export: not ported (2026-12-28). No command of the TypeScript version reaches it
- [x] One `gambit` program, `gambit install`, `gambit update`, installers, `build.yml` and `release.yml` for all seven platforms, Homebrew and Scoop. Published since `0.27.0`. Partly: the program for Intel Macs is built, but not run before a release
- [x] `src/` and the Bun toolchain removed

## Next

1 to 10 are done and in `0.29.0` (#97), each with a review of its own and two of all of them together.

1. [x] OS sandbox for commands ([`sandbox.md`](sandbox.md)): bubblewrap on Linux, seatbelt on macOS, off by default.
   Partly: on macOS it has only run in the tests, and there is none for Windows.
2. [x] Auto-review and `/approve` ([`permissions.md`](permissions.md#auto-review)), off by default.
3. [x] Commands in a terminal (`tty`), and `writeStdin` to type into them. Partly: on Windows at most 4,000 bytes at once.
4. [x] `viewImage`, and images of MCP tools for the model.
5. [x] OAuth for MCP servers: `/mcp login` and `/mcp logout` ([`mcp.md`](mcp.md)).
6. [x] `/export`, `/rename`, `/recap`.
7. [x] `/side` and `/btw`.
8. [x] `/import` from Claude Code ([`import.md`](import.md)).
9. [x] Ollama and Amazon Bedrock. Partly: tried with servers made for the tests only, no SSO, assumed roles or
   instance roles for AWS, and editors do not offer how hard a model of Ollama thinks.
10. [x] Sharp images with Kitty and Sixel, when asked for with `imageProtocol`. Partly: not tried in the terminals
    themselves, and no AVIF, which Blood's `image` cannot read.
11. [ ] Network rules by domain and credential masking. Needs 1.
12. [ ] A daemon and app-server transport, when editors need more than stdio.

All the time: more use on macOS and Linux. `0.27.0` was the first full release in Blood.

## Compared with Codex

Reviewed `openai/codex` at commit `cfbdbdc` (2026-12-28). What it has and Gambit does not. None of
these is a parity item of the TypeScript version.

### Sandboxing and execution

- A sandbox on Windows, and Landlock where bubblewrap is missing.
- Network sandbox: a proxy with permissions per domain and unix socket, and credential masking:
  keys are injected by the proxy and never seen by the command.
- Execution policy as Starlark rules (`execpolicy`); Gambit reads shell commands with a small reader
  of its own.
- `request_permissions`: the model asks for wider permissions in the middle of a turn.
- Secret storage in the OS keyring (`keyring-store`); Gambit keeps keys in files.
- More than one execution environment: run tools on another machine (`exec-server`, environment
  selection, copying files between environments).
- A local daemon and the app-server protocol over WebSocket and UDS (`/daemon`, `/rc`). Gambit's
  ACP is stdio only.

### Tools

- `current_time`, `sleep`, `get_context_remaining`, `new_context_window`. Gambit tells the time at the
  start of each turn and has `waitForTasks`, but no tools for these.
- `request_user_input` asynchronously: asks the user while the turn goes on. `askUserQuestion` waits
  for the answer.
- `list_agent_models`, and an agent message board for a tree of agents. Gambit's agents write to each
  other only within a team (`messageTeam`). Stopping an agent and going on with it is there:
  `cancelTask` and `sendMessage`.
- Tools that inspect and propose changes to live settings.

### Terminal UI and sessions

- `/archive`, `/delete`, `/worktree` (Gambit has worktrees
  for agents only), `/cd` and `/pwd`, `/statusline`, `/title`, `/raw`.
- `/init` (`AGENTS.md`) as a built-in command. This repository has it as a command file,
  `.gambit/commands/init.md`; other projects have to bring their own.
- `/presets` (saved reusable prompts and commands) as a command. The same can be had with files in
  `.gambit/prompts` and `.gambit/commands`.
- `/vim` mode and `/keymap` remapping.
- Voice: `/voice`, realtime audio, audio attachments.
- OpenTelemetry (`gambit trace` shows recorded requests, but hands nothing on), `/rollout`, `/warnings`, `/feedback`.
- Cosmetics: `/pets` (a Sixel terminal pet), Dot, Daybreak.

### Models, memory, MCP, plugins

- Memory extraction and consolidation.
- MCP: enterprise authorization, MCP Apps with an interactive UI, sharing
  connections between conversations (Gambit shares them between a conversation and its agents), lazy
  stdio startup (Gambit starts all servers with the first turn), installing the MCP dependencies of
  skills. Protocol 2026-07-28 is no gap: see [`mcp.md`](mcp.md#protocol-support).
- Plugin marketplace, remote and recommended plugins, plugin archive verification.

### Not for Gambit

- OpenAI cloud only: cloud tasks, Apps and Connectors, ChatGPT usage analytics, Daybreak, in-app
  browser and computer use, handoff to the desktop app.
- Code mode in JavaScript: the counterpart of `runScript` and `workflow` in Lua. Its direction is
  interesting, not a gap.

### Worth taking

See [Next](#next).

## Decisions on packages

- `diff.apply_unified` is not used for `patchFile`: it trusts the line counts in hunk headers, which
  models often get wrong. `edit` and previews do use `diff`.
- `walk` and `regex` replace the `bgrep` program for `glob` and `grep`; nothing has to be installed.
- `git` (the package) reads branches, but the status for the system prompt comes from the `git`
  program. The package does not apply line-ending settings, so on Windows it reports untouched files
  as changed. It also ignores the global ignore file and refuses some clones.
- `yaml` refuses headers such as `description: Use when: ...`, which skills often have. Those are
  read line by line instead.
- `mcp.client` and `mcp.tasks` write and read the messages for MCP servers. Their runners `mcp.http` and
  `mcp.process` are not used: both hold the client for as long as a call takes, so agents could not
  call one server side by side, and a call could not be stopped. `gambit.pipes` also starts the
  scripts that programs such as `npx` are on Windows, and serves language servers too.
- `mcp.oauth` builds the requests of a sign-in and checks challenges and the redirect. The answers of
  authorization servers are read by Gambit: the package refuses a whole document for a `null` or for a
  number in quotes, and metadata of a server that is only named by the start of its address. For the
  same reason `protected_resource_metadata_candidates` is not used: it pairs each address with
  the one exact name its metadata may have.
- `image.crop` is not used for sixel images: it needs an `Image` of its own, a copy of every pixel for
  each part that is shown.
- `s3.sigv4` (0.0.29) signs requests to Amazon Bedrock, which is no S3, but wants the same. It is given the
  path as it is sent, with `PathEncoding.Single`. `.Double` would need it decoded, and the slash in the
  name of an inference profile would then end a part of the path.
- `crypto` does the keyed part of that. Which implementation does it is chosen once, in `gambit.app`,
  like the one for TLS. Checksums of what is no secret stay with `std.crypto`.
- `tls.awslc` and `crypto.awslc` put AWS-LC behind the same services, but are not used yet. They have no
  archive for musl (looked at again with 0.0.30), and a package without one for the target stops the
  build, also when its code is not reached. Gambit's programs for Linux are linked with musl. Once
  there is an archive, it is a change of `gambit.app` and the `caps` of the two packages, which need
  `.Random`. To try them on Windows, the `tar` of the system has to come before the one of Git on the
  path.
- `html.parse` (0.0.29) reads web pages, and `gambit.web` decides what their tags mean for the text.
  `Tree.text_content` is not used: it has no Markdown, and keeps scripts and menus. The parser makes a
  tree of the whole page, which takes more memory than the reader Gambit had: 90 MB instead of 26 for
  the 5 MB that are loaded of the specification of HTML. A tokenizer without a tree would be better.
- `http.HttpStream` connects to IPv6 addresses since 0.0.29, in the order the system gives them. Gambit
  puts those of IPv4 first (`gambit.providers.Ipv4First`), as `http.Client` does by itself: on Windows,
  `localhost` is `::1` before `127.0.0.1`, and a port nobody listens on there costs two seconds for each
  connection, for example to a local MCP server. It can go when `http` does the same everywhere.
- Addresses are read by `std.url` and `http.parse_url`. What is signed for Amazon Bedrock is what
  `http.parse_url` says, as the client sends its `Host` by that.
- `semver` reads and orders versions for `gambit update`. What it allows behind a plus is refused.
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
  it with each feature.
- Blood's TLS is unaudited, and it carries the API key. This was to change before Blood ships by
  default. It has shipped since `0.27.0` and is still open; `SECURITY.md` says so. AWS-LC would
  be a step: the library is widely used, though Blood's binding of it is unaudited too. See
  [Decisions on packages](#decisions-on-packages).

## Checking

```sh
blood test
blood check && blood lint
blood build gambit.app.main -o out/gambit
blood bench blood/tui/transcript_bench_tests.blood   # after changes to how the conversation is drawn
```

Commands on one store cancel each other. To run several at once, give each its own: `blood --db DIR ...`.
