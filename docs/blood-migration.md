# Migrating Gambit to Blood

Gambit (Bun + TypeScript, 534 files, ~83.5k lines, 74 React components) is being
rewritten in [Blood](https://github.com/anomalyco/blood) 0.0.25 on branch
`blood/rewrite`, developed in the `gambit-blood` worktree.

This is a staged rewrite, not a port: Blood has no JS/TS runtime, no React and
no LLM SDK. Every phase has to stand on its own and stay runnable.

**Done on 2026-12-28:** the TypeScript version is gone from this branch. What follows is history, and
mentions many files that are no longer there. How Gambit works now is in
[`docs/architecture.md`](architecture.md).

Current status and ordered next steps: [`docs/blood-project-plan.md`](blood-project-plan.md).
This file keeps the plan rationale, module map and the dated status log.

## Why Blood

- Native compiled binary: no Bun runtime, fast start, single file.
- Structural guarantees gambit currently hand-rolls or tests for: ownership and
  linear types, declared `needs`/`fails` effects, capability caps per package
  (`Dep.caps`) instead of ad-hoc permission plumbing, and `pkg/tui` for the
  terminal UI.
- Batteries: `pkg/http` (HTTP/1.1+2, SSE, WS), `pkg/mcp`, `pkg/jsonrpc`,
  `pkg/grammar`, `pkg/tui`, `pkg/md`, `pkg/regex`, `pkg/syntax`, `pkg/fuzzy`,
  `pkg/schedule` (retry/backoff).

## Risks and kill criteria

- Blood is **pre-alpha**: no backward compatibility before 1.0. Expect to
  rewrite on compiler bumps (`blood rewrite`, `blood guide upgrading`).
- Blood's crypto and TLS are **unaudited**. Gambit sends the user's API key to
  model providers over TLS. Acceptable for a dev-stage rewrite, not for a
  shipped default until that changes.
- No LLM provider client exists in the Blood ecosystem. We write and own the
  OpenRouter / Anthropic / OpenAI wire clients (SSE + tool calls).
- No ACP, no `ai`-SDK, no zod: schemas become Blood structs with
  `@derive(std.Json)`; tool input validation uses Blood's type system plus
  explicit checks.
- **Kill criteria for the spike**: if the provider stream cannot be consumed
  incrementally with `pkg/http` SSE, or a compiled binary cannot run tools with
  the caps model without ugly workarounds, stop and reconsider before phase 2.

## Layout (in the repo root, replacing `src/` over time)

```
workspace.blood            members: ["blood/*"]; grants for transitive caps
blood/providers/           gambit.providers - provider wire clients (SSE, tools)
blood/agent/               gambit.agent     - turn loop, transcript, tool registry, tools
blood/cli/                 gambit.cli       - entry point: launch options, headless runner
blood/tui/                 gambit.tui       - terminal UI on pkg/tui (phase 4)
blood/session/             gambit.session   - conversation persistence, model selection
blood/permissions/         gambit.permissions - rules, modes, gates
blood/hooks/               gambit.hooks
blood/mcp/                 gambit.mcp       - MCP bridge (pkg/mcp)
blood/acp/                 gambit.acp       - ACP server (pkg/jsonrpc)
```

Package names carry the `gambit.` prefix so they never collide with Blood's own
packages (`http`, `tui`, `regex`, ...).

## Module map (TS -> Blood)

| TS today | lines | Blood target | phase |
|---|---|---|---|
| `lib/model.ts`, providers, `lib/streaming/*` | ~6k | `blood/providers` | 1 |
| `conversation/runner`, transcript types, tool preamble | ~5k | `blood/agent` | 1 |
| `tools/*` (read/write/edit/bash first) | 8k | `blood/agent/tools`, later `blood/tools` | 1-2 |
| `app/launch-options`, `app/headless-runner`, `app/output` | ~2k | `blood/cli` | 1 |
| `app/bootstrap`, config paths (`~/.gambit`, `.gambit`) | ~2k | `blood/config` | 2 |
| `permissions/*` | 2.2k | `blood/permissions` | 2 |
| `memory/*`, `session/*` | 3.2k | `blood/session`, `blood/memory` | 2 |
| `conversation/compaction`, `summarizer` | ~1.5k | `blood/agent` | 2 |
| `hooks/*` | 1k | `blood/hooks` | 2 |
| `tools/mcp*`, `lib/mcp-config` | ~1k | `blood/mcp` | 2 |
| `tasks/*`, `agents/*`, `teams/*` | ~6k | `blood/tasks`, `blood/agents`, `blood/teams` | 3 |
| `workflows/*`, `loops/*`, `review/*` | ~6.6k | `blood/workflows`, `blood/loops`, `blood/review` | 3 |
| `acp/*`, `trajectory/*` | 2k | `blood/acp`, `blood/trajectory` | 3 |
| `ui/*`, `repl/*`, `App.tsx` | 23k | `blood/tui` on `pkg/tui` | 4 |
| `scripts/*`, `install*`, `bin/*` | - | Blood build scripts + release | 5 |

Notes on the translation:

- `zod` schemas -> structs + `@derive(std.Json)` + validator functions.
- `ai` SDK `streamText` -> our `gambit.providers` client over `pkg/http` SSE.
- `@opentui/react` components -> `pkg/tui` retained-frame widgets
  (`tui.Runtime`, `View<Msg>`, `draw`/`on` functions).
- `PermissionEngine` -> `blood/permissions` with the same four modes
  (`Normal`, `Plan`, `Auto-accept`, `Accept-edits`).
- Runtime data stays in `~/.gambit/`, project customization in `.gambit/`.

## Phases

### Phase 1 - headless core (in progress)

Deliverable: `blood run gambit.cli.main -- -p "prompt"` answers a prompt with
real tools against OpenRouter, streaming to stdout.

1. `gambit.providers`: OpenRouter chat-completions client, SSE streaming,
   message + tool-call types, usage totals.
2. `gambit.agent`: transcript, tool registry, tool loop (model step -> tool
   calls -> results -> model step), one system prompt, tools `read_file`,
   `write_file`, `edit_file`, `bash`.
3. `gambit.cli`: launch options (`-p/--prompt`, `--output-format text|json`,
   `--permission-mode`, `--allowed-tools`, `--max-cost`, `--verbose`), env
   config (`OPENROUTER_API_KEY`, `GAMBIT_MODEL`), exit codes.

Exit criteria: a compiled binary completes a multi-step tool task on a real
repo, and `blood check` + `blood test` pass.

### Phase 2 - headless parity

Config/bootstrap (`~/.gambit`, `.gambit`, trusted folders), system prompt
assembly (memories, goal, next steps, environment), session transcripts and
resume, compaction, permission engine + rules, hooks, memory store, MCP bridge,
`stream-json` events, cost accounting.

Exit criteria: every `-p` flag of the TS runner behaves the same; behavior
compared side by side on a task corpus.

### Phase 3 - delegation and orchestration

Background tasks, subagents (`runAgents`/`spawnAgent`/`waitForTasks`), teams,
workflows, loops, `/review`, trajectory export, ACP server.

### Phase 4 - TUI

`blood/tui` on `pkg/tui`: REPL screen, streaming markdown, tool preambles,
pickers, sidebar, plan mode, permission prompts, questions.

Exit criteria: daily-driver parity; the TS TUI is frozen at this point.

### Phase 5 - cutover

Remove `src/` and the Bun toolchain; Blood owns `bin/gambit`, `install*`,
`Makefile`, release workflow. Binary size and startup benchmarked against the
Bun build.

## Working in this worktree

```sh
export PATH="$HOME/.blood/bin:$PATH"
blood check                 # finish gate part 1
blood lint                  # finish gate part 2
blood test                  # inner loop: edit, test
blood run gambit.cli.main -- --help
```

Skill/reference: `~/.gambit/skills/blood` (`SKILL.md`, `references/`) and
`blood guide <topic>`.

## Status log

### Phase 1 progress (2026-12-27)

Working end to end in `blood/`, run with `blood run gambit.cli.main -- -p "..."`:

- `gambit.providers`: OpenRouter chat-completions client over
  `http.stream_request_sse` (`http.tls.Live` + `http.DnsLookup` +
  `std.sys.Host`). `Message`/`ToolCall`/`ToolDef`/`ChatRequest` derive
  `std.Json` and encode the exact OpenAI wire shape (verified by tests);
  `parse_chunk`/`apply_chunk`/`turn_from` turn SSE deltas into one `Turn`
  (text, reasoning, tool-call fragments, usage incl. cost).
- `gambit.agent`: turn loop `run_prompt` and tools `read`, `write`, `edit`,
  `bash`, whose output formats mirror `src/tools/builtins/`.
- `gambit.cli`: `-p/--prompt`, `--model`, `--max-steps`, `--verbose`,
  `--help`, `--version`; reads `OPENROUTER_API_KEY`, `GAMBIT_MODEL` /
  `OPENROUTER_MODEL`, `OPENROUTER_BASE_URL`.

Verified:

- `blood check` and `blood lint` are clean; 15 tests pass.
- Live OpenRouter run streams text, runs a multi-step tool loop (read + bash),
  reports usage.
- `blood build gambit.cli.main -o out/gambit` produces a 1.7 MB binary that
  completes the same prompt (the Bun build is 131 MB).

Findings that shape phase 2:

- `std.sys.cwd()` needs the raw `std.sys.FsSys` extern service, which a
  package without an `ffi` declaration cannot receive from `std.sys.Host`.
  Phase 1 reads `PWD`; later either declare `ffi` in `gambit.cli` or add a
  helper package.
- Error values with several `fails` types can only be caught arm by arm (or
  ignored); tool helpers name `std.json.Bad` / `std.sys.IoError` /
  `std.NotFound` explicitly.
- `blood test --parallel` (from the Bun test vocabulary) is not a Blood flag.

### Phase 1 update (2026-12-27, later)

Tools `glob` and `grep` (ripgrep-backed, same `rg` flags and empty-result text
as `src/tools/builtins/utils.ts`) and `patchFile` landed. `blood/agent/patch.blood`
ports `src/lib/diff.ts`: multi-file split (with or without `diff --git`),
apply_patch marker stripping, +/-15 line hunk search with trailing-whitespace
tolerance, path sanitization, and staged all-or-nothing commit with rollback.
A live run used glob, grep and patchFile in one 4-step turn and edited the file
correctly. 32 tests pass; `blood check` and `blood lint` are clean; the
compiled binary is 1.85 MB.

### Phase 1 update (2026-12-27, bgrep + preambles + json output)

- **`glob`/`grep` now run bgrep**, Blood's own ripgrep replacement
  (`apps/bgrep` in the blood repo), instead of `rg`. bgrep takes ripgrep's flags
  and prints the same line format, so the tool code changed only the program
  name and the missing-binary message. Installed for this machine as
  `~/.blood/bin/bgrep` (0.1.9, linux-x64, sha256 verified against
  `https://anoma.ly/release/bgrep/cli/stable.json`). The glob/grep tests skip
  themselves when `bgrep` is not on PATH.
- **Tool preambles**: `extract_tool_preamble` ports
  `src/conversation/tool-preamble.ts` (trimmed text, <= 200 chars, one line,
  no heading/list/quote/fence, none when reasoning is shown). The first tool
  call of a step receives the step's text as its preamble; `AgentConfig` grew
  `show_reasoning` (true under `--verbose`) so visible reasoning suppresses
  folding, as in the TypeScript builder. Text mode prints
  `[name:started] <reason>` to stderr.
- **`--output-format text|json`**: `json` prints one `result` line to stdout
  with the TypeScript runner's fields (`type`, `session_id`, `result`,
  `is_error`, `error`, `duration_ms`, `num_turns`, `model`, `total_cost_usd`,
  `cost_is_estimated`, `usage`), and streams nothing to stdout while running.
  Invalid formats are ignored, leaving `text` (same as the Bun parser).
  `session_id` is `blood-<start-now_ns>` until conversation storage lands in
  phase 2; `num_turns` is always 1 for a `-p` run.
- `gambit.agent.Event` now carries `Text`, `Reasoning`, `ToolStart` (with
  `preamble`) and `ToolEnd`; `gambit.providers.Turn` exposes the step's
  `reasoning`.

### Phase 1 update (2026-12-27, config loading)

The CLI now loads the same configuration as the Bun runtime, through the
official `config` package (`blood pkg add config`; `.env` parser + snapshots):

- `.env` in the working directory, then process environment variables
  (`config.Loader.with_dotenv_file(..., true).with_env_keys(...)`; later layers
  win, so variables already set beat `.env`, like Bun). A malformed `.env` is
  reported instead of silently ignored.
- `~/.gambit/config.json` (`GAMBIT_DATA_HOME` overrides the directory):
  `providers.openrouter.apiKey` / `baseURL` beat environment values, and
  `showThinking` / `show_thinking` makes reasoning visible (suppresses tool
  preamble folding, like the TUI setting).
- `~/.gambit/model-selection.json`: the saved `/model` choice (written by the
  Bun TUI) beats `GAMBIT_MODEL` / `OPENROUTER_MODEL`, and its
  `reasoningEffort` is sent as OpenRouter's `reasoning: { enabled, effort }`
  when the choice came from the file (`--model` overrides both).
- `WORKSPACE_ROOT` overrides the working directory as the workspace root.
- Missing or malformed JSON config files fall back to empty settings, matching
  the TypeScript loader.
- Aligned error messages and exit codes with the Bun headless runner
  (`Error: --prompt/-p requires a non-empty prompt.`, no model, missing key →
  exit 1).

Verified live with the compiled binary: no env exports at all picks up the
saved OpenRouter key and the `deepseek/deepseek-v4.1-flash-1214` model selection
with reasoning effort; a project `.env` supplies key and model when
`GAMBIT_DATA_HOME` points at an empty directory; a clean directory with no key
prints the missing-key error and exits 1. 52 tests pass (10 new config tests
use `MemFs` + `std.sys.Env.Fixed`).

Not ported yet: `--output-format stream-json` / `--events`.

### Phase 4 start (2026-12-27): Blood TUI slice 1, REPL core

`blood/tui` (`gambit.tui`, `ffi: Ffi {}`, deps `tui` + `gambit.cli` config) is a
full-screen `pkg/tui` app:

- `model.blood`: transcript blocks (`User`, `Assistant`, `Reasoning`, `Tool`,
  `Notice`, `Failure`), `TurnRequest`/`Msg`, pure `apply_msg`, `handle_key`,
  `handle_slash` (`/help`, `/model`, `/clear`, `/quit`) and `prepare_submit`.
- `render.blood`: `wrap_lines` via `ui.tokens.wrap_break`, `build_lines` (styled
  wrapped lines: labels, tool lines `[name] preamble` + `└ first output line`,
  reasoning capped at 24 lines, bodies clipped at 20k chars) and `draw`
  (transcript viewport, `> ` input row with `tui.text_input_themed`, status bar
  with spinner, model, tokens and `$` cost).
- `main.blood`: `tui.run` host loop; an `agent_worker` task reads prompts from a
  channel, runs `gambit.agent.run_prompt` and streams `Msg`s to the loop through
  a sink + `terminal.WakeChannel` waker; PageUp/PageDown scroll (follow-tail
  until scrolled up); config comes from the same `gambit.cli.load_config` (`.env`,
  `~/.gambit/config.json`, `model-selection.json`, `--model`, `--help`,
  `--version`).
- 10 new tests in `blood/tui/tests.blood` (pure transitions, slash commands,
  key/Enter submit, paging, `tui.TestApp` draws).

Verified live in a pty with the compiled `out/gambit-tui` binary (2.6 MB) and no
env exports: welcome screen, prompt submitted, spinner while working, `[bash]`
tool line with output, streamed reply, token/cost update in the status bar,
clean exit on Ctrl+C. 62 workspace tests pass; `blood check` and `blood lint`
are clean.

### TUI update (2026-12-27): markdown, command menu and chrome

- `blood/tui/markdown.blood`: Markdown rendering for assistant replies
  (ATX headings, fenced code blocks, bullet and numbered lists, block quotes,
  paragraphs; inline `code`, bold, italic, strike and `[label](url)` links
  stripped to visible text and `label (url)`). Uses the `wrap_lines` breaker.
  A structured renderer over `pkg/md`'s `EventStream`/`Inline` events can
  replace this file later; `pkg/md`'s `to_ansi` output is not usable inside
  the TUI rasterizer, which needs styled cells, not escape sequences.
- Slash-command menu: typing `/` opens a filtered list (`/help`, `/model`,
  `/clear`, `/quit` with descriptions) above the composer; Up/Down moves the
  selection, Tab completes, Enter runs the selected command. A space closes
  the menu so `/model foo` is ordinary input.
- Chrome: header bar (`◆ Gambit` ... `Blood TUI`, raised background), rounded
  composer box around `> ` + input, styled code blocks on `sunken`, headings
  bold title ink, bullets, quotes, and the existing status bar.
- 5 new tests (inline stripping, markdown blocks, markdown through the
  transcript via `tui.TestApp`, menu filtering/Tab/Enter). 67 workspace tests
  pass; `blood check` and `blood lint` clean.

Verified live in a pty with the rebuilt `out/gambit-tui`: `/` menu, Tab
completion, `/help` output, a markdown bullet-list reply rendered with `•`
bullets and no `**` markers, reasoning dim block, status bar, Ctrl+C exit 0.

### Package layout after the split (2026-12-27)

The workspace is now seven packages, each with one job:

- `gambit.config` (`blood/config`): config loading and merge (`.env`,
  `~/.gambit/config.json`, `model-selection.json`, `GAMBIT_DATA_HOME`), plus
  `write_model_selection`. Depends on the `config` Blood package only. Used by
  both front ends (the TUI no longer depends on the CLI package).
- `gambit.providers` (`blood/providers`): OpenRouter/OpenAI wire types, SSE
  streaming chat step, and `list_models` (`GET /models`, `parse_model_ids`).
- `gambit.tools` (`blood/tools`): the built-in tools (read, write, edit, bash,
  glob, grep, patchFile), their JSON schemas and the diff/patch engine; 25 tool
  tests.
- `gambit.agent` (`blood/agent`): the turn loop, preamble extraction and
  streaming events; calls `gambit.tools`.
- `gambit.markdown` (`blood/markdown`): pure Markdown-to-styled-lines renderer
  (`Line { text, kind }`), wrapping through `ui.tokens`; no UI crate types.
- `gambit.cli` (`blood/cli`): the headless `-p` binary.
- `gambit.tui` (`blood/tui`): the full-screen TUI binary.

### TUI update (2026-12-27): input history and model picker

- Input history: submitted prompts are recorded (repeats skipped); Up/Down in
  the composer walk the history and restore the unsent draft.
- Model picker: `/model` opens a centered overlay with a filter box and the
  model list (current model first, presets, then OpenRouter's `/models` ids
  fetched by the worker task via `Job.ListModels`). Up/Down select, Enter
  applies, Esc cancels; `/model <id>` sets directly. The choice is written to
  `$GAMBIT_DATA_HOME/model-selection.json` (keeping `reasoningEffort`) and each
  `Job.Run` carries its model, so the next turn uses the picked model.
- 72 workspace tests pass; `blood check` and `blood lint` clean. Live pty run:
  Up arrow restored the submitted prompt; `/model` opened the overlay, typing
  "qwen" filtered the fetched list, Enter picked a model and wrote
  `model-selection.json` in an isolated `GAMBIT_DATA_HOME`.

Next TUI slices: session picker and persistence, permission and question
overlays, sidebar and task drawer, diff views, theme switching.

Next in phase 1: `--permission-mode` scaffolding and a `-p` parity check
against the Bun binary on the same prompts.

### Rebuilt on Blood's packages (2026-12-27)

The code so far followed the TypeScript closely. From here on it builds on Blood's own packages,
and the layout, checklist and order of work live in [`blood-project-plan.md`](blood-project-plan.md).
Where the notes above disagree with it, it is right.

- **Windows works.** Paths with a drive are absolute, home comes from `USERPROFILE`, the working
  folder does not need `PWD`, and `bash` is the one that comes with Git instead of WSL's.
- **New packages:** `gambit.paths`, `gambit.session`, `gambit.permissions`, `gambit.launch`.
- **Tools** are typed structs that also give the JSON Schema. `glob` and `grep` search in-process.
  Fixed on the way: tools could read and write outside the workspace, patches turned Windows line
  endings into Unix ones, new files were private to the user on Linux and macOS, links to files
  could not be read, and a running command could not be stopped.
- **The turn loop** reaches the front end and the model through services and is tested with a
  scripted model. The system prompt was defined but never sent; now it is.
- **Checked** with the compiled programs on Windows 11, against OpenRouter and in a pseudo-terminal:
  tools, `--continue`, `/resume`, permission questions, stopping a reply and a running command.
  103 tests pass; `blood check` and `blood lint` are clean. Not run on Linux or macOS.

### System prompt, memories and skills (2026-12-27)

- **New packages:** `gambit.files`, `gambit.memory`, `gambit.skills`, `gambit.prompt`.
- The model now gets the project's `AGENTS.md`, the workspace's `system.prompt.md`, saved memories,
  the date, platform and git state. The text stays the same between turns so that it can be cached.
- New tools `writeMemory`, `deleteMemory` and `activateSkill`; `/memory`, `/skill` and `# note` in
  the terminal UI. The `allowed-tools` of a skill limits the rest of the turn.
- **Checked** with the compiled programs on Windows 11 against OpenRouter: project instructions
  followed, a skill's limit enforced, a memory saved in one run and used in the next. 145 tests pass.

### Mentions and commands (2026-12-27)

- **New package:** `gambit.mentions`. `@path` attaches a file, with suggestions while typing.
- `!command` runs a command of the user; the model sees its output from the next turn on.
- `gambit -p` understands `!`, `#`, `/memory`, `/permissions` and `/skill` as the terminal UI does.
- **Checked** in the compiled programs on Windows 11. 151 tests pass.

### Compaction (2026-12-27)

- **New package:** `gambit.compaction`. A model writes a note about the older messages; the user's
  requests, changed files and active skills are carried over word for word. If no model can write
  it, a plainer note is put together.
- Fixed on the way: an answer such as `55.` was not shown, because Markdown reads it as an empty
  list item.
- **Checked** on Windows 11 against OpenRouter: a model with a window of 41k tokens read 38k tokens
  of files, was compacted once from 33k to 7k, and still knew what it had read before. `/compact` in
  the terminal UI, then going on with `gambit -c -p`. 163 tests pass.

### Mouse, agents and the sidebar (2026-12-27)

- **Mouse.** Its events arrived but were ignored, and the terminal cannot select text while a program
  listens to them. The wheel, a scrollbar, folding by click and copying by dragging work now.
- **The board.** Agents and commands run beside the conversation, each in a task of its own. Whoever
  wants work done puts it on the board; `dispatch` runs it. Results, messages and permission
  questions travel over it. The end of a job and its report are one step: apart, a run could end
  between them and lose the report.
- **New package:** `gambit.roles`. Agent files of Claude Code load as they are.
- **Terminal UI:** sidebar, activity drawer (Ctrl+B), the conversation of each agent, messages to a
  running turn. A message also ends the wait for a command or an agent, which goes on in the
  background.
- **Checked** in the compiled programs on Windows 11 against OpenRouter: agents in a batch, in the
  background and in a worktree, a question of an agent in Normal mode, going on with a finished
  agent, a message during `sleep 25`, quitting while a command runs. 184 tests pass.

### Plan mode, questions and hooks (2026-12-27)

- **New package:** `gambit.hooks`. It reads the same `hooks.json` as before, in the format of Claude
  Code's settings. Hooks can stop or change a call, ask or allow in place of the mode, add notes for
  the model, hold back a prompt and send the model back to work. `/hooks` lists them. The user's deny
  rules and the limits of a skill still count when a hook allows a call.
- **Questions.** `askUserQuestion` opens a form as in the TypeScript version: options, previews,
  notes, a review before sending. Agents can ask too. In `-p` runs the tools for questions and plans
  are neither offered nor described.
- **Plan mode.** The plan is a file in `~/.gambit/plans/`, the only one that may be written meanwhile.
  Approving it goes back to the mode from before.
- **Turn context.** The time, mode and running work are saved with each prompt instead of being in
  the system prompt, where they would cost the provider's cache.
- **Trust.** The terminal UI asks once per repository. Without trust it starts in Normal mode and
  runs no hooks of the project.
- Dialogs, pickers, menus and the activity drawer can be clicked.
- **Checked** in the compiled programs on Windows 11 against OpenRouter: two questions with previews
  and notes, a plan rejected, changed, approved and carried out, hooks that add context, stop a
  command and note a question, trusting and not trusting a folder by key and by mouse. 206 tests pass.
  Not run on Linux or macOS.

### Agents that survive a restart (2026-12-27)

- Agents and background commands are kept in `conversations/<id>/tasks/<task>/`: what they are in
  `task.json`, and what an agent said and did in `transcript.jsonl`, in the format of conversations.
  Keys are not saved. The TypeScript version keeps its tasks elsewhere, so neither shows the other's.
- What was at work when Gambit closed is marked as stopped, and the model is told with the next
  prompt. `sendMessage`, or writing to the agent in the terminal UI, has it go on with all it knew.
- A running agent holds a lock that ends with the program, so a second window leaves it alone.
- **Checked** on Windows 11 against OpenRouter: closed while an agent ran `sleep 25`, opened again,
  its transcript read, and a fact asked for that only the agent had been told.

### Teams (2026-12-27)

- **New package:** `gambit.teams`, the rules of a team without anything that runs. The board keeps
  the team and changes it in one step with the letters and tasks of its members, so it knows for
  certain when nobody has anything left to do. The TypeScript version waits a moment and looks again.
- `startTeam`, `teamTasks` and `messageTeam`, for the conversation and in another form for members;
  `/team <goal>` in both front ends; the tasks in the sidebar; the `TaskCompleted` hook.
- Fixed on the way: the command menu showed its first 12 entries only.
- **Checked** on Windows 11 against OpenRouter: two members, one waiting for the other's task and
  asking it something by message, one report at the end, in the terminal UI and with `-p`.

### Loops (2026-12-27)

- **New package:** `gambit.loops`. A loop is a task on the board that waits, so the sidebar, Ctrl+B,
  the task tools and saving work for it as for agents. One task looks at the clock for all loops, and
  a check runs in a task of its own. A run is an ordinary turn that starts when the conversation is idle.
- `/loop` and the tool `schedule`, with checks, limits and wording as before. A check goes through
  hooks, rules and the mode every time; what the user agreed to once is not asked again.
- When two windows have the same conversation open, the first to write down a run does it.
- **Checked** on Windows 11 against OpenRouter: `/loop 1m` with a check, whose second run started
  because the file it prints had changed.

### Reviews (2026-12-27)

- **New package:** `gambit.review`: finding the change through the `git` program, the prompts, merging
  and judging findings, and the report. The TypeScript version runs a review as a workflow script;
  here it is a task on the board that starts reviewers and checkers. So it can go on in the
  background when a message comes, and is listed, stopped and saved like other work.
- Agents whose answer a program reads give it through a tool with a JSON Schema, and are asked again
  when they do not.
- `/review` works in both front ends and in loops. After `/review fix` another agent checks the fixes.
- **Checked** on Windows 11 against OpenRouter with two bugs planted: `/review fix` with `-p` found,
  confirmed and fixed both, and had the fixes checked, in 37 seconds. In the terminal UI a message
  sent meanwhile was answered at once, and the report followed.
- After these four parts 239 tests pass; `blood check` and `blood lint` are clean. Not run on Linux
  or macOS.

### One program, updates and releases (2026-12-27)

- `gambit` is one program, `gambit.app.main`: without a prompt it opens the terminal UI.
- **New package:** `gambit.update`. A broken download goes on where it stopped, the checksum of the
  manifest is checked, and a running program is moved aside. Asked for the latest release it never
  installs an older version: there is no Blood release yet, and `latest` is the TypeScript version.
- `release-blood.yml` builds with the names the installers and both updaters look for. A version with
  a dash becomes a pre-release, which nobody gets who does not name it; one without becomes `latest`
  and moves everyone over. The Linux programs are static, so they also run on Alpine and old systems.
  Programs for Macs need macOS 15, the ones of the TypeScript version ran on older ones.
- The installers: the Bash one never worked with the Bash of macOS, the PowerShell one not while
  Gambit was open, and both started again from nothing when a connection went dead.
- **Checked:** both installers against GitHub and against a server that hangs up twice; from this
  version to 0.25.0 and from 0.25.0 to this one through a mock release, on Windows; the static
  program on Linux. All 244 tests pass on Windows and, for the first time, on Linux. Not run: the
  workflow, and anything on a Mac.

### Providers (2026-12-27)

- `gambit.providers` was an OpenRouter client. Now a request names a model with its provider
  (`anthropic:claude-opus-5-6`; bare ids are OpenRouter's), and one of three adapters puts it on the
  wire: chat completions, responses or messages. All of them share the HTTP side, the retries and the
  way an answer is put together. There is no SDK underneath.
- What a model thought, with its signature or encrypted, is kept with the message and goes back word
  for word, but only to the same provider. When a provider turns that down, the request is sent
  once more without it. The TypeScript version did not do this for ChatGPT.
- **New package:** `gambit.accounts`. Keys are read from `config.json` for every request, so a provider
  connected in one window works in all, for running agents too. Renewing a ChatGPT login takes a lock:
  each renewal uses up a token. Lists of models are kept for a day in `~/.gambit/cache`.
- `config.json` is written to a new file that then takes the place of the old one, and on Unix only
  its owner may read it.
- Changed on purpose: a ChatGPT or Codex answer that names a used-up plan says when it starts again in
  hours, not as a date; LM Studio is asked with what window a model is loaded; Gambit opens without a
  key or a model and says what is missing when it is needed.
- **Checked** on Windows 11: chains of tool calls with four models through OpenRouter, and through its
  endpoints in the forms of Anthropic and OpenAI by way of a local proxy, thinking and signatures
  included. Not checked, for want of accounts: Anthropic, OpenAI, Z.AI and ChatGPT directly, and
  LM Studio. Signing in and renewing logins are tested against a server of the tests.

### Web tools (2026-12-27)

- **New package:** `gambit.web`. `webFetch` loads a page over `http` and turns it into text with light
  Markdown; `webSearch` lets OpenRouter search. Blood has no parser for the HTML found on the web, so
  the package reads tags itself. Unlike before, elements that a page never closes end where a browser
  would end them.
- Rules such as `WebFetch(docs.python.org)` work now, `A` offers them, and what a search costs counts
  towards the conversation and `--max-cost`.
- Tools that reach outside the workspace come from the service `Outside`, which tests leave empty. MCP
  servers will come in the same way.
- Different from before: a message sent while a page loads is read when the page is there, and reading
  on in a long page loads it again.
- **Checked** on Windows 11: pages of Bun, Wikipedia and Hacker News, an image, and a search.

### MCP (2026-12-27)

- **New package:** `gambit.mcp`, with the wire format from Blood's `jsonrpc`. A hub keeps the
  connections for the conversation and its agents. Each server that is a program has a task that
  listens to it; servers on the network are asked by whoever needs them.
- A server is first asked with `server/discover`, which those of 2026-07-28 answer, and otherwise
  greeted the older way. Tasks, requests that have to be sent again and changed lists of tools work.
- `findTools` and `useTool` stand in for tools that would take too much of every request, with the
  limits of the TypeScript version. The rest of Gambit sees the real tool. Loading tools for teams is
  on demand as well now.
- Agents get the servers' tools as before: `default` and `worker` all of them, custom agents what
  they list, `explorer` and `reviewer` none, and nobody more than whoever started them.
- Different from before: `list-mcp-servers` and `/mcp` say how each server stands and why one failed;
  arguments are checked by the server alone; `mcp-servers.json` can only be read by its owner on Unix.
- **Checked** on Windows 11 with the repository's two test servers, one over HTTP with a key and one
  started through a `.cmd` file, as `npx` is: from `-p`, from an agent and in the terminal UI.
  No program is left running afterwards. All 285 tests pass; `blood check` and `blood lint` are clean.
  The test with real servers is skipped where Bun or `node_modules` is missing.

### Speed and memory (2026-12-27)

Measured on Windows 11 against a stand-in for LM Studio. "TypeScript" is the released 0.24.0,
"before" is the Blood version up to the MCP work.

| | TypeScript | before | now |
|---|---|---|---|
| `gambit --version` | 153-211 ms | | 30-54 ms |
| First screen, nobody typing: CPU | 3.6-4.0% | 100% of a core | 0.7-2.2% |
| First screen: working set | 138 MB | | 14 MB |
| 200 KB answer that comes at once | 4,389 ms | | 76-156 ms |
| 100 KB answer over 3 s: CPU time | 4.4 s | 2.6 s | 0.4-0.5 s |
| After 200 turns: private memory | not measured | 176 MB | 80 MB |
| Conversation of 20 MB continued: private memory | not measured | 307 MB | 81 MB |

- **The busy core:** `std.sync.WaitFlag` stays set after its first notify, so whoever waited on it a
  second time never slept. `gambit.bell` rings any number of times and replaces it everywhere.
- **Memory:** a request borrows the conversation instead of copying it, and the adapters write
  messages one by one. Of agents that are done, the last 8 keep their history in memory and the
  others are read from disk when needed. The UI keeps 4,000 laid-out rows of the conversation and
  lays out older ones again when someone scrolls there. Conversations are read line by line from
  the bytes of the file.
- **Drawing:** of an answer that is still coming in, only the end that can change is laid out again.
  A test compares this with laying out everything, letter by letter.
- **Looked for leaks:** three long conversations with `/clear` in between ended at 30, 31 and 32 MB;
  48 agents level off at 63 MB; handles and threads do not grow over 200 turns.
- The two benchmarks of the transcript run with
  `blood bench blood/tui/transcript_bench_tests.blood`: 0.07 ms for a frame of 300 turns, 0.4 ms for
  a piece of a 100 KB answer (3.3 ms before).
- Not measured: Linux and macOS. All 289 tests pass; `blood check` and `blood lint` are clean.

### Goals and next steps (2026-12-27)

- The goal is a hidden record in the transcript, in the form the TypeScript version reads. Records are
  only ever added, so the last one counts and an empty one clears the goal. The model has it from the
  system prompt, and so do agents, which is why no summary can lose it.
- `/goal` works from the terminal UI, `gambit -p` and loops through one function, `answer_goal`.
- Replies end with a `**Next**` part where someone can answer. The first message it offers stands in the
  composer, and Tab or the right arrow takes it over; `"nextSteps": false` in `config.json` turns it off.
- Opening a conversation reads its file once instead of twice.

### Costs, limits and the context window (2026-12-27)

- **New package:** `gambit.usage`. Every request is written to `usage.jsonl` of the conversation and to
  a file for the day, in the form of the TypeScript version, so a continued conversation shows what it
  has cost before. The turn loop does this in one place, `spend`, which also counts summaries: the
  cost shown so far left them out.
- The spending limit is checked before every request against these files. That needs no state shared
  between agents, and also holds when two windows work in one conversation. The question at the limit
  goes the way of the model's own questions, and everybody who waits shares one answer.
- `--max-cost` now counts what agents spend as well.
- `/cost` and `/context` read what is saved, so they answer while a turn runs. `/context` counts the
  real system prompt, tools and messages; `gambit -p "/context"` prints it as Markdown.
- Columns of Markdown tables are aligned as they say.
- **Checked** on Windows 11 with a stand-in for OpenRouter that charges $0.40 a request: raising and
  lifting the limit, stopping agents at it.

### Undo, redo and the change viewer (2026-12-27)

- **New package:** `gambit.changes`. `write`, `edit` and `patchFile` note every change in the folder
  `changes` of the conversation: a line in `log.jsonl`, and the content before it, compressed, under
  its hash. The TypeScript version kept this in memory. On disk, undoing works after a restart, and
  the sidebar and the viewer show the whole conversation, compared with the files as they are now.
  Folders that nobody has touched for a month are removed at the start.
- `Esc Esc` cuts the last message of the user and all after it out of the transcript, stops agents
  started since, and puts files back. What was cut is kept in `undone.json` until the conversation
  goes on. A file that somebody else changed as well is left alone, and the notice says so.
- What the user writes into a running turn is part of that turn, not a step of its own to undo.
- `/fork` copies a conversation, `/tree` shows where each one came from.
- The viewer (`Ctrl+G`, `/diff`) shows this conversation's changes or everything that is not
  committed, in one column or side by side. In all diffs, the part of a line that changed is marked.
- One `Esc` no longer clears a draft; two do, and the up arrow brings it back.
- **Checked** on Windows 11 in the terminal UI: two edits undone and redone, the viewer in both
  layouts, `/fork` and `/tree`.

### Composer, command files and mentions (2026-12-27)

- **New package:** `gambit.commands` for `.gambit/commands` and `.gambit/prompts` of the project and
  the user. They show up in the `/` menu and in `/help`, and also work with `gambit -p` and in loops. A
  file named `review` takes the place of `/review`.
- `@reviewer` in a message tells the model to give that agent its work, and which task it had before.
- What was typed is kept in `~/.gambit/sessions` in the form of the TypeScript version, except for
  `/connect`, because a key may follow it.
- **Checked** on Windows 11 in the terminal UI. Memory after a resumed 20 MB conversation (85 MB), the
  idle CPU and the time per turn are what they were after the performance pass.

### Swarm, search and saved thinking (2026-12-27)

- `/swarm` makes the call that asks three explorers before the model gets to the prompt. Such an
  `opening` call goes through hooks and permissions like one of the model.
- Thinking is a record of its own, before the text or the calls it led to. What a provider wants back
  of it is kept with the number of calls in the same answer, and left out when one of them is missing:
  a signed answer has to be whole.

### Diagrams (2026-12-27)

- Blood's `mermaid` parses diagrams and decides where boxes stand. `gambit.markdown` turns that into
  cells and draws the links itself, each source in a track of its own, because curves and slanted lines
  mean nothing on a grid. The 2,800 lines of the TypeScript version became about 900, and state
  diagrams and pies are drawn now too.
- A chart to the right that is too wide is drawn downwards, then with narrower boxes. What still does
  not fit, class diagrams and mistakes show the source. A block is only drawn once it is complete.
- `blood bench blood/markdown/diagram_bench_tests.blood`: 0.01 ms for a usual chart, 0.2 ms for the
  largest.

### Images (2026-12-27)

- **New package:** `gambit.pictures`. Blood's `image` checks a file and makes it smaller when it is
  larger than providers take (2,000 pixels, 5 MB). All three request formats carry images, and a
  continued conversation has them again.
- In the terminal they are drawn with half blocks. Blood's `tui` knows no Kitty or Sixel graphics.
- What came with a prompt (a skill's limit, images, a first call) is one field, `given`, that nobody
  who is started from the turn gets. Before that, the explorers of `/swarm` inherited the call that
  starts explorers, and three became 363.
- **Checked** on Windows 11: a vision model named the shapes in a dropped image and with `--image`;
  `/swarm` starts three agents. The clipboard was only read, not tried with an image on it, and its
  commands for macOS and Linux have not been run.

### Sharp images and AVIF (2026-12-29)

- Blood 0.0.26's `image` package has no AVIF decoder among its formats (PNG, JPEG, GIF, WebP, BMP,
  QOI, PPM, TGA, TIFF), and the providers take PNG, JPEG, WebP and GIF, not AVIF. An AVIF file is
  recognized by its `ftyp` brand and told to convert it; no decoder was written.
- Blood's `tui` has no image leaf and `terminal` only asks for and resolves graphics capabilities.
  `gambit.tui` adds Kitty and Sixel encoding and its own host loop. Kitty uses Unicode placeholders
  in cells, so scrolling and overlays hide images with the cells; terminals that have Kitty graphics
  but no placeholders (WezTerm) use placements, and Sixel is placed and clipped over cells.
  Half blocks stay where support is not directly answered, inside tmux, screen and Zellij, and in
  `blocks`.
- **Checked:** unit tests of the bytes for each protocol, clipping, cleanup, theme and size changes,
  and the data limit; the built program was run in a Windows ConPTY capture to check startup,
  attachment and mode choice. ConPTY removes APC and DCS sequences from its
  output. On Linux, a script that plays a terminal got the images, and they decode to the right
  picture. Nobody has looked at them in a real terminal yet, so sharp images have to be asked for,
  and Blood's own loop runs for everybody else.

### Editors and the context window (2026-12-27)

- **New package:** `gambit.acp`, on Blood's `jsonrpc`. One task reads what the editor sends, and each
  conversation runs in a task of its own with its own agents and MCP servers. So one `gambit acp`
  serves several folders and turns at the same time, where the TypeScript version was bound to the
  first folder.
- What a typed line means moved from `gambit.cli` to `gambit.launch` (`read_typed`), which `-p` and
  editors share. Only commands that work in an editor are offered there.
- New for editors: thinking, the todo list as a plan, changes as diffs, how full the window is, what
  the conversation has cost, the Accept-edits mode, and the question at the spending limit.
- A conversation that is closed during a turn can be opened again only after that turn has ended.
  Otherwise two tasks would write to the same record.
- `/context` counts images and the thinking that goes back to the model, says what the provider counted
  for the last request, and names MCP servers whose tools are not known yet. The bar uses the shades
  of the original: in some themes, files and messages had the same colour.
- **Checked** on Windows 11 with the client of the official ACP package against a local stand-in for a
  model: permissions, two folders at once, cancel, close, resume, and that no process stays behind.
  Not tried in an editor.

### Built-in skills (2026-12-27)

- `gambit` and `gambit-config` are rewritten for this version, checked against the code, and about a
  third as long. They leave out what is not there: workflows, plugins, `--agent`, `gambit install`.
- A Blood program cannot take in files when it is built. `blood run gambit.pack.main` writes
  `blood/skills/texts.blood` from `.agents/skills`. Tests fail when the two differ, and when the
  skills leave out a slash command or a tool.
- The files are written to `~/.gambit/builtin-skills/<version>/` when a skill is used, not at the
  start. Those of other versions are left alone, because another Gambit may be reading them.
- **Fixed on the way:** `Agent(worker)` was taken as a rule but never matched. `gambit install` and
  `gambit -p --help` were sent to the model as prompts; a single word without `-p` is an error now.
  `schedule` was offered in editors, where nothing would start the run. Agent files may say `max` and
  `ultra`.
- `/permissions allow|ask|deny <rule> [everywhere]` and `/permissions remove <rule>` change the user's
  rules again, also while a turn runs. Accept-edits starts agents without asking, as before.

### Scripts that call tools (2026-12-27)

- **New package:** `gambit.script`, on Blood's `lua`. It knows no tools: it hands calls to a service
  (`Caller`), which `gambit.agent` fills in (`runScript`). Lua itself cannot reach anything.
- The TypeScript version had this in `workflow`, in JavaScript with `callTool()`. Its scripts do not
  run here. Tools of MCP servers can be called too, which was not possible there.
- Each call of a script is cleared like one of the model (`clear_call`, `close_call`). It is shown and
  saved with a mark, `toolInScript`, and left out of what the model reads later.
- Scripts get the bare text: files without line numbers, commands with their exit code.
- This Lua has no coroutines, so a script does one thing at a time. `call_all` hands commands, pages and
  MCP calls to the dispatcher of the board, which runs them side by side: a turn cannot start tasks of
  its own while the front end belongs to it.
- A message that arrives while a script runs is read after it.
- **Checked** on Windows 11: four commands of one second in 1.8 s with starting Gambit, stopping with
  Esc, a refused command, Plan mode, and DeepSeek V4.1 Flash with two tasks. It counted the lines of
  33 files in one step for $0.0012. Not tried with an MCP server.

### Workflows (2026-12-27)

- A workflow is a task on the board, like a review: its script runs beside the conversation, and its
  agents are tasks below it. So the activity list, stopping, the background, reports and saving came
  for free. `gambit.script` holds what scripts can do (`Crew`), `gambit.agent` who does it.
- `pipeline` works without coroutines: a step returns `ask(...)` instead of waiting. Gambit runs the
  next step of an item whenever its agent is done. Calling `agent()` in a step is an error that says so,
  because it would hold up all others.
- `parallel()` of the TypeScript version became `agents()` and `call_all()`, which take lists. Its
  scripts, in JavaScript, do not run. `/workflow clear` is gone: `/compact` does more.
- The definition of the tool is only sent when the model asks for it (`findTools`).
- An agent whose answer a program reads is sent back when required fields are missing. Reviews have
  that, too.
- **Checked** on Windows 11: three agents at a time in two steps, failing agents, a message in between,
  stopping, the question in Normal mode, and DeepSeek V4.1 Flash, which wrote its own pipeline of
  explorers and checkers for three packages (28 to 34 seconds, $0.002). Worktrees in workflows, the
  token budget and `/workflow edit` with a real model have not been tried.

### Running as an agent, and installing (2026-12-27)

- `--agent` puts an agent's instructions, tools, rules, model and limits into the configuration of the
  conversation (`Ready.run_as`). Nothing else has to know about it.
- **Fixed on the way:** an agent could start another with more tools than it had itself. `narrow` now
  leaves out all tools the starter lacks, not only those of servers.
- `gambit install` shares the replacing of a running program with `gambit update`. It does nothing when
  the same program is there already. On Windows it does not change PATH; `install.ps1` does.

### Faster steps, a thousand agents (2026-12-27)

Measured on Windows with a stand-in model that answers at once, so that only Gambit's own time counts:

| | Before | After |
|---|---|---|
| `-p` with one short answer | 0.56 s | 0.07 s |
| 200 edits, one per step | 5.1 s | 0.85 s |
| 500 edits in one step | 2.1 s | 1.4 s |
| 200 agents, 16 at a time, 3 edits each | 2.3 s, 513 MB | 1.2 s, 92 MB |
| 1,000 agents, 32 at a time, 3 edits each | not allowed | 5.2 s, 165 MB |

- **Connections stay open.** `gambit.providers.stream_chat` uses the pool of `http.Client`. Its reactor starts tasks of its
  own, which Blood refuses inside the layers of a turn, so the dispatcher makes the requests and the turn reads the
  answer from the board (`blood/agent/wire.blood`). That saves a new TLS connection with every step.
- **Edits wait for each other.** Several agents that edited the same file at the same moment could lose changes: of 64
  agents with one edit each, 40 edits were gone. `gambit.tools.Drafts` hands out a file to one at a time.
- **No reading back what was just written.** The first time a new file is opened, a virus scanner takes 5 to 6 ms.
  `gambit.files.Recent` remembers the last files written, and uses the text only while size, times and file id are the same.
- **The costs are counted, not read again.** The book of a conversation was read before every request, so that the time
  grew with the square of the number of requests. `gambit.usage.Tally` reads it only after somebody else has written to it.
- **Waiting agents take no task.** `Board.take_place` starts an agent only when its batch has room, and `Board.finish` calls
  the next one. One task writes down all that wait. Answers wake only the turn they are for (`Bell.ring_one`).
- **Prompts are kept once** on the board instead of with every agent.
- **Rules are prepared once per search**, and one path is resolved once per call. Searches no longer read through links,
  which could lead out of the workspace.
- **Limits:** 50 agents in one `runAgents` call and 1,000 in one `runForEach` call (32 explorers or 16 others at a time, 64 at most), 1,000 in a workflow (16 at a time, 64 at most).

The first run after files have changed is slower: the scanner looks at each file once.
