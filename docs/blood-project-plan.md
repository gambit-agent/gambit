# Gambit Blood rewrite: project plan

Status as of 2026-12-27. Branch `blood/rewrite` (worktree `../gambit-blood`),
targeting a full rewrite of Gambit (Bun + TypeScript, 534 files, ~83.5k lines,
74 React components) in [Blood](https://github.com/anomalyco/blood) 0.0.25.

Detailed decision log and per-slice notes live in
[`docs/blood-migration.md`](blood-migration.md).

## Done so far

Workspace: `workspace.blood` (members `blood/*`) with seven packages, one job
each. 4.9k lines of Blood, 72 tests passing, `blood check` and `blood lint`
clean, two compiled binaries.

| Package | Dir | Job | State |
|---|---|---|---|
| `gambit.config` | `blood/config` | `.env` + `~/.gambit` config merge, `write_model_selection` | done |
| `gambit.providers` | `blood/providers` | OpenRouter wire types, SSE chat step, `list_models` | done (OpenRouter only) |
| `gambit.tools` | `blood/tools` | read, write, edit, bash, glob, grep, patchFile + diff engine | done |
| `gambit.agent` | `blood/agent` | turn loop, streaming events, tool preambles | done (single agent, no persistence) |
| `gambit.markdown` | `blood/markdown` | Markdown to styled wrapped lines | done (lightweight own renderer) |
| `gambit.cli` | `blood/cli` | headless binary | done: `-p`, `--model`, `--max-steps`, `--output-format text\|json`, `--verbose` |
| `gambit.tui` | `blood/tui` | full-screen TUI binary | slice 1 done: transcript, tools, reasoning, input, status, menu, history, model picker |

Verified live against OpenRouter with the compiled binaries (`out/gambit` 1.94 MB
and `out/gambit-tui` 2.6 MB); the Bun build is 131 MB.

Environment notes:
- `blood` and `bgrep` live in `~/.blood/bin`; the skill is `~/.gambit/skills/blood`.
- `glob`/`grep` shell out to `bgrep` (Blood's ripgrep replacement); tests skip
  themselves when `bgrep` is missing.
- Build: `blood build gambit.cli.main -o out/gambit` and
  `blood build gambit.tui.main -o out/gambit-tui`.

## Next steps, in order

### 1. TUI: sessions and overlays
- Session persistence: save transcripts under `$GAMBIT_DATA_HOME/conversations/`
  as JSONL (`gambit.session` package), `--continue` / `--resume` for both
  front ends, `/resume` picker overlay, `/new`.
- Permission overlay: `gambit.permissions` package (modes `Normal`, `Plan`,
  `Auto-accept`, `Accept-edits`; rules from `~/.gambit` and `.gambit`), wired
  into the tool pipeline before `write`/`edit`/`bash`; TUI shows allow/deny
  prompt, headless `-p` defaults to Auto-accept.
- `AskUserQuestion` and plan-approval overlays.

### 2. Headless parity (phase 2)
- Launch options: `--continue`, `--resume`, `--permission-mode`,
  `--allowed-tools`, `--max-cost`, `--system-prompt`, `--append-system-prompt`,
  `--output-format stream-json` (`system`/`user`/`stream_event`/`tool_use`/
  `tool_result`/`assistant`/`result` events).
- System prompt assembly: `AGENTS.md`/project doc, memories (`gambit.memory`),
  goal, next steps, environment block; compaction and summarizer.
- Hooks (`hooks.json` + plugins), trusted folders prompt.

### 3. Orchestration (phase 3)
- Background tasks (`gambit.tasks`), subagents (`runAgents`/`spawnAgent`/
  `waitForTasks`), teams, workflows, loops, `/review`.
- MCP bridge on `pkg/mcp` (`gambit.mcp`), ACP server on `pkg/jsonrpc`
  (`gambit.acp`), ATIF trajectory export (`gambit.trajectory`).

### 4. TUI parity (phase 4)
- Composer: multiline, `@file` mentions and completion, slash-command args
  (`/model <id>` exists), command palette (`pkg/fuzzy`).
- Transcript: real syntax highlighting (`pkg/syntax`), diff view for edits,
  and a markdown renderer over `pkg/md`'s event stream replacing the
  lightweight one.
- Sidebar (context usage, tasks, todos), task drawer, session picker, theme
  switching (`~/.gambit/config.json` `theme`), trust prompt, welcome screen.
- Parity audit against the Bun TUI keyboard shortcuts (README "Keyboard
  shortcuts") and a side-by-side run corpus.

### 5. Cutover
- Remove `src/`, Bun toolchain, `bin/gambit.js`; Blood owns `install*`, `Makefile`,
  release workflow. `gambit` becomes the Blood binary (cli + tui in one
  executable or two subcommands).
- Benchmark binary size and startup against the Bun build; update CHANGELOG,
  README, AGENTS.md.

## Known gaps / risks
- Blood is pre-alpha (no back-compat before 1.0) and its TLS/crypto are
  unaudited; model provider calls use them.
- Direct providers (OpenAI/Anthropic/ChatGPT OAuth/LM Studio/Z.ai) are not
  ported; only OpenRouter chat completions.
- `std.sys.cwd()` needs the raw `std.sys.FsSys` extern service, which a package
  without `ffi` cannot receive from `std.sys.Host`; both front ends read `PWD`.
- TUI package needs `ffi: Ffi {}` and the terminal host layers in `main`.
- `pkg/tui` moves with the compiler; expect small rewrites on version bumps.

## Verification commands

```sh
export PATH="$HOME/.blood/bin:$PATH"
blood check
blood lint
blood test
blood build gambit.cli.main -o out/gambit
blood build gambit.tui.main -o out/gambit-tui
```
