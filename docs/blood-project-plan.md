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
| `gambit.config` | `.env`, environment and `~/.gambit` settings | `config` |
| `gambit.providers` | OpenRouter client | `http`, `std.Json` |
| `gambit.tools` | What the model can do. One struct per tool gives parser and JSON Schema | `walk`, `regex`, `diff`, `std.JsonSchema` |
| `gambit.permissions` | Modes, rules, trust, reading shell commands | `walk` globs |
| `gambit.agent` | The turn loop, behind the `Frontend` and `Model` services | |
| `gambit.session` | Saved conversations | `std.Uuid` |
| `gambit.launch` | Startup shared by both front ends | |
| `gambit.markdown` | Markdown and code as styled lines | `md`, `syntax`, `ui.tokens` |
| `gambit.cli` | `gambit -p` | `cli` derive |
| `gambit.tui` | Terminal UI, in the design of the TypeScript version | `tui`, `fuzzy`, `diff`, `git` |

## Parity checklist

Done means it works and is tested. Partly says what is missing.

### Tools

- [x] `read`, `write`, `edit`, `glob`, `grep`, `patchFile`, confined to the workspace
- [x] `bash`: time limit, stops when the user stops. Partly: no `background`
- [ ] `updateTodos`, `askUserQuestion`, `enterPlanMode`, `exitPlanMode`
- [ ] `webFetch`, `webSearch` (`http`, `html`)
- [ ] `writeMemory`, `deleteMemory`, `activateSkill`, `slashCommand`
- [ ] `spawnAgent`, `runAgents`, `sendMessage`, `waitForTasks`, `readTaskOutput`, `listTasks`, `cancelTask`
- [ ] MCP tools, also on demand. Blood's `mcp` package is a server; the client side goes on `jsonrpc`
- [ ] `workflow`. Scripts are JavaScript today; needs a decision

### Conversation

- [x] Saving, `--continue`, `--resume`, conversations of either version
- [x] Permission modes, rules of the user and the project, `--allowed-tools`, trusted folders (read only)
- [x] Step limit, `--max-cost`
- [ ] System prompt: project docs (`AGENTS.md`), memories, skills, environment. Today a fixed text
- [ ] Turn context, next steps, goals
- [ ] Compaction and summaries. Long conversations fail when the model's window is full
- [ ] Undo and redo of file changes, fork, tree
- [ ] Usage records, `/cost`, `/context`, spending limits per conversation
- [ ] Images
- [ ] Hooks and plugins. Plugins are JavaScript; needs a decision

### Providers

- [x] OpenRouter with a saved key
- [ ] Retry after network errors (`schedule`)
- [ ] OpenAI, Anthropic, ChatGPT sign-in, LM Studio, Z.ai, `/connect`

### Terminal UI

- [x] Streaming transcript, tool lines, thinking, command menu, prompt history
- [x] Model and conversation pickers, permission questions with the change shown
- [x] Esc and Ctrl+C stop a turn or a running command; Shift+Tab changes the mode
- [x] The original's look: header, message blocks, folded calls, inline changes, dialogs, status line, all 13 themes with `/themes`
- [x] Welcome screen with the turning chess piece
- [x] Highlighted code, Markdown with tables
- [x] Multi-line composer and pasting. Partly: long pastes are not folded into `[Pasted text]`
- [ ] `@file` mentions, `!` commands, Ctrl+R search, Ctrl+S stash. Add their tips to the welcome screen with them
- [ ] Mouse: clicking folded lines, selecting and copying text
- [ ] Sidebar, activity panel, task drawer, change viewer (Ctrl+G)
- [ ] Diagrams (`mermaid`), side-by-side changes
- [ ] Trust question
- [ ] Thinking is not saved, so it is missing when a conversation is opened again
- [ ] Messages to a running turn
- [ ] Commands: `/connect /compact /context /cost /diff /memory /hooks /agents /mcp /team /goal /swarm /review /workflow /loop /skill /sidebar /fork /tree /redo`

### Around it

- [x] `-p` with `text`, `json` and `stream-json`
- [ ] `--agent`, `--mcp-config`, `--image`, waiting for background agents
- [ ] Background tasks, agents, teams, loops (`schedule`), `/review` (`git`)
- [ ] ACP server (`jsonrpc`), trajectory export
- [ ] One `gambit` program, installers, `gambit update`, release workflow
- [ ] Remove `src/` and the Bun toolchain

## Order

1. System prompt with project docs, memories and skills, then compaction: without them long or
   real work is worse than in the TypeScript version.
2. Plan mode, questions and todos; hooks.
3. Background tasks, then agents; teams, loops, `/review` and goals build on them.
4. Providers, MCP, web tools.
5. The rest of the UI.
6. ACP, trajectories, installers, cutover.

## Decisions on packages

- `diff.apply_unified` is not used for `patchFile`: it trusts the line counts in hunk headers, which
  models often get wrong. `edit` and previews do use `diff`.
- `walk` and `regex` replace the `bgrep` program for `glob` and `grep`; nothing has to be installed.
- No package reads shell commands, so `gambit.permissions` has a small reader of its own.

- `tui.run` has no hook for painting a canvas, so the welcome scene is drawn as rows of text.
- `blood/tui/themes.blood` was generated from `src/ui/theme.ts`. Change it by hand from now on.

## Known differences from the TypeScript version

- Unknown options and misspelled values are errors instead of being ignored: a misspelled
  `--permission-mode` used to fall back to allowing everything.
- Plan mode and Accept-edits count fewer commands as harmless: settings in front of a command
  (`GIT_EXTERNAL_DIFF=x git diff`), `sed` beyond printing lines, `sort -ofile`, `hostname name`.
- Images in older conversations are left out when they are continued.
- Rules for tools that are not ported yet (`WebFetch`, `Agent`, MCP) are read but have nothing to
  apply to. Their limits must be ported together with the tools.
- Blood's TLS is unaudited, and it carries the API key. This has to change before Blood ships by
  default.

## Checking

```sh
blood test
blood check && blood lint
blood build gambit.cli.main -o out/gambit
blood build gambit.tui.main -o out/gambit-tui
```

Commands on one store cancel each other. To run several at once, give each its own: `blood --db DIR ...`.
