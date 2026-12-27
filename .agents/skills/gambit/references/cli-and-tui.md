# CLI, Headless Mode, and Interactive TUI

## Launch Modes

```text
gambit [options]                          interactive TUI
gambit -p <prompt> [options]              one non-interactive run (headless)
gambit acp                                ACP v1 server on stdio (see acp.md)
gambit install [options]                  copy this binary into a bin dir and update PATH
gambit update [latest|VERSION]            update the installed CLI from GitHub Releases
gambit --help | -h                        print help
gambit --version | -V                     print `gambit <version>`
```

Session options:

| Flag | Meaning |
|---|---|
| `-c`, `--continue` | Continue this project's most recent conversation |
| `-r`, `--resume [id\|query]` | A UUID resumes that conversation; any other value opens the session picker with the query as a filter; no value opens the picker |
| `--agent <name>` | Run the conversation as an agent (built-in `default`/`explorer`/`reviewer`/`worker` or a custom agent). Its instructions, tools, model, effort, and turn limit apply. Validated before the UI starts; also works with `-p`, `-c`, `-r` |

Interactive startup nuance: the permission engine starts in `Auto-accept` in a trusted folder and in `Normal` in an untrusted folder. The folder trust prompt appears on first use (see `permissions-and-hooks.md`).

## Headless Options

Triggered by `-p` / `--prompt` / `--print <text>`.

| Flag | Meaning |
|---|---|
| `-p`, `--prompt`, `--print <text>` | Prompt text; enables headless mode |
| `--output-format <text\|json\|stream-json>` | Output format (default `text`) |
| `--events` | Shortcut for `--output-format stream-json` |
| `--verbose` | Include intermediate events in headless output |
| `--include-partial-messages` | Emit `stream_event` text deltas when streaming JSON and verbose |
| `--image <path>` | Attach an image to the prompt (repeatable) |
| `--allowed-tools <a,b,c>` | Comma-separated tool ids (aliases and Claude Code names resolved) allowed during the run |
| `--system-prompt <text>` | Replace the default system prompt |
| `--append-system-prompt <text>` | Append text to the system prompt (repeatable) |
| `--append-system-prompt-file <path>` | Append a file's contents (repeatable) |
| `--permission-mode <mode>` | One of `Normal`, `Plan`, `Auto-accept`, `acceptEdits` (default `Auto-accept`) |
| `--max-cost <usd>` | Stop once this run has cost that much; an unreadable amount errors |
| `--trust` | Trust the folder for this run so its plugins and hooks load |
| `--mcp-config <path>` | Use a different MCP server config JSON |

Headless behavior:

- Permission mode defaults to `Auto-accept`. `acceptEdits` maps to `Accept-edits` (allows file edits and read-only shell commands; anything else asks, and since nobody can answer, pending permission requests are denied). Explicit permission rules still apply.
- `askUserQuestion` is disabled in headless mode (nobody can answer).
- A run needs a selected model (`--model` does not exist; set `GAMBIT_MODEL`/`OPENROUTER_MODEL` or choose one in the TUI) and credentials for its provider (OpenRouter key or a connected direct provider).
- With `-p`, Gambit waits for background *agents* and runs the model on their reports before exiting; it does not wait for background shell commands.
- Exit codes: `0` success, `1` error (bad prompt, missing model/credentials, failed turn), `130` interrupted.
- `stream-json` emits one JSON object per line: `system` (`subtype: init`, session id, model, provider, cwd, permission mode, agent, tools), `user`, with `--verbose` `tool_use` and `tool_result`, with `--verbose --include-partial-messages` `stream_event` text deltas, then `assistant` and `result`. `result` includes `result`, `is_error`, `duration_ms`, `num_turns`, `model`, `total_cost_usd`, `cost_is_estimated`, and token `usage`.
- `json` emits a single `result` line.
- Slash commands that work without a UI (`/compact`, `/goal`, `/team`, `/workflow`, `/swarm`, `/review`, `/skill`, `/permissions`, `/memory`, `/cost`, `/context`, `/hooks`, `/agents`, `/clear`, `/reset`, `/fork`, `/tree`, custom commands) work through the same input path. Outside the TUI, `/model`, `/resume`, `/themes`, and `/connect` report that they are only available in the interactive TUI; `/diff`, `/sidebar`, `/mcp`, and `/help` are handled only by the TUI, and `/loop` says that it needs the TUI (headless falls through to unknown-command handling; ACP handles `/help` itself).

## Install and Update

- `gambit install [--install-dir <dir>] [--no-modify-path] [target]` copies the running binary to `~/.local/bin` (or `GAMBIT_BIN_DIR`, `XDG_BIN_HOME`, or `--install-dir`), names it `gambit`/`gambit.exe`, and adds it to PATH in shell config unless `--no-modify-path` or Windows.
- `gambit update [latest|VERSION]` (also `--version VERSION`) `[--install-dir <dir>] [--no-modify-path] [--help]` updates from GitHub Releases; `stable` is accepted as an alias for `latest`. It shows the progress, downloads only the parts that differ from the installed binary, checks the SHA256 and replaces the binary where it is, also while Gambit runs. Open windows keep their version until they are restarted. `GAMBIT_REPO` (default `gambit-agent/gambit`) and `GAMBIT_BIN_DIR` also apply.

## Environment Variables

| Variable | Effect |
|---|---|
| `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ZAI_API_KEY`, `LMSTUDIO_BASE_URL` | Credential/base URL fallbacks for `/connect`, used when nothing is saved in `~/.gambit/config.json` `providers` (a saved credential wins) |
| `OPENAI_CODEX_ACCESS_TOKEN`, `CODEX_AUTH_FILE` | Codex subscription token or auth file path (default `~/.codex/auth.json`) |
| `GAMBIT_MODEL`, `OPENROUTER_MODEL` | Default model id (`GAMBIT_MODEL` wins; `OPENROUTER_MODEL` is back-compat) |
| `OPENROUTER_REFERRER`, `OPENROUTER_TITLE` | Attribution headers sent to OpenRouter |
| `GAMBIT_DATA_HOME` | Override `~/.gambit` (data, config, skills, commands, prompts, plugins) |
| `WORKSPACE_ROOT` | Override the workspace root (default `cwd`) |
| `GAMBIT_MAX_DELEGATION_DEPTH` / `GAMBIT_MAX_DEPTH` | Max nested delegated-agent launch depth (default `5`); legacy alias is `GAMBIT_MAX_DEPTH` |
| `GAMBIT_MAX_AGENT_STEPS` | Max model/tool loop steps per main or delegated turn (default `200`) |
| `GAMBIT_MAX_DIRECT_MCP_TOKENS` | MCP tool definitions above this total load on demand (default `2000`; `0` = always on demand) |
| `SLASH_COMMAND_TOOL_CHAR_BUDGET` | Char budget for slash commands in the system prompt (default `15000`) |
| `SKILL_CATALOG_CHAR_BUDGET` | Char budget for the skill catalog in the `activateSkill` tool (default `8000`) |
| `PROJECT_DOC_MAX_BYTES` | Byte limit for project docs in the prompt (default `64000`) |
| `PROJECT_DOC_FALLBACK_FILENAMES` | Comma-separated fallback project-doc filenames (AGENTS.md is always tried first) |

`GAMBIT_REPO`, `GAMBIT_INSTALL_REF`, `GAMBIT_BIN_DIR` affect install/update.

## Providers and Models

- `/connect [provider]` opens the connect picker. Providers: `openrouter`, `openai`, `chatgpt` (ChatGPT Plus/Pro via OAuth device code), `anthropic`, `lmstudio` (local, no key; default `http://localhost:1234/v1`), `zai` (Z.AI Coding Plan).
- Bare model ids (for example `anthropic/claude-sonnet-4`) route through OpenRouter. Direct providers use `<provider>:<model>`, for example `openai:gpt-5.6`, `chatgpt:gpt-5.5`, `anthropic:claude-opus-4-5`, `lmstudio:<model>`, `zai:glm-4.6`.
- Codex presets: `codex/gpt-5.6`, `codex/gpt-5.5`, `codex/gpt-5.4`. Free preset: `qwen/qwen3.6-plus`.
- `/model [query]` opens the model picker (optional filter). In options mode, left/right change reasoning effort and up/down change provider routing; Enter applies.
- Reasoning effort levels: `ultra`, `max`, `xhigh`, `high`, `medium`, `low`, `minimal`, `none` (which are supported depends on the model/provider).
- The selected model, reasoning effort, and provider slug persist in `~/.gambit/model-selection.json`.
- Re-running `/connect <provider>` on a connected provider lets you disconnect it.

## Composer Prefixes and Mentions

| Input | Effect |
|---|---|
| `!<command>` | Run a shell command directly and record its output in the conversation. With `Ctrl+B` on a non-empty `!` command it starts in the background instead |
| `# <memory entry>` | Save a free-form `feedback` memory |
| `@template [args]` | Run a prompt template from `.gambit/prompts/` or `~/.gambit/prompts/` |
| `@agent <task>` (anywhere in a message) | Delegate to that agent by name; built-in `@explorer`, `@worker` and `@reviewer` and custom agents are recognized. `@agent-<name>` always means the agent |
| `@path/to/file` | Expand a workspace file's contents into the prompt (up to 8 files, 24 KB each, 96 KB total) |

Mention precedence for `@name`: prompt template, then agent, then workspace file. Typing `/` opens fuzzy slash-command completion (built-ins, custom commands, `/skill <name>`); Tab accepts a completion. Typing `@` opens mention completion.

Images: `Ctrl+V` attaches the clipboard image; image files dropped on the terminal are attached. Long pastes collapse to `[Pasted text #1 +N lines]` and can be inspected with `Ctrl+Y`.

## Built-In Slash Commands

Type `/help` for the list including custom commands, skills, and prompt templates.

| Command | What it does |
|---|---|
| `/help` | Show commands, shortcuts, custom commands, skills, templates (TUI) |
| `/clear`, `/reset` | Start a fresh conversation |
| `/model [query]` | Open the model picker (TUI) |
| `/connect [provider]` | Open the provider connect picker (TUI); also available over ACP with guidance |
| `/resume [query]` | Open saved conversations, optionally filtered (TUI) |
| `/themes` | Open the theme picker (TUI) |
| `/mcp` | Show the configured MCP servers (read-only list in the TUI; manage them with the MCP tools) |
| `/diff` | Open the changes viewer for this conversation or uncommitted changes (TUI) |
| `/sidebar` | Show or hide the sidebar (TUI; persists preference) |
| `/compact [focus]` | Summarize older messages now, optionally focusing on a topic |
| `/context` | Show what fills the context window and what would free room |
| `/cost [limit <amount>\|off [everywhere]]` | Cost report, or set/clear a per-conversation (or default) spending limit |
| `/goal [set\|run\|clear] <goal>` | Show, set, run, or clear a durable conversation goal. `/goal <goal>` sets and runs it; `/goal set <goal>` only stores it; `/goal run [goal]` runs the stored or given goal; `/goal clear` removes it |
| `/agents` | List built-in and custom agents with their limits and file paths |
| `/permissions [allow\|ask\|deny\|remove <rule>] [everywhere]` | List or change permission rules |
| `/hooks` | List active command hooks and plugins |
| `/memory [forget <name>]` | List applicable memories or forget one |
| `/skill <name> [prompt]` | Activate an installed skill and run a turn with it |
| `/review [fix] [deep] [all] [target]` | Review a change with independent `reviewer` agents, prove each finding, check findings in parallel with fresh agents, then report or fix confirmed important findings. Default target is branch commits not in the default branch plus uncommitted changes (on the default branch: unpushed commits plus uncommitted); `uncommitted`, `<ref>`, `<range>`, `<commit>`, `<path>` and `all` work; `fix` checks each fix once with a fresh agent. `/review help` explains it. Unknown refs, non-repos, git errors and empty changes answer without a model; failed reviewers or interruptions keep usable findings and mark the review incomplete |
| `/swarm <issue>` | Delegate three read-only explorer assignments (behavior, changes, verification), then let the main agent continue with the reports |
| `/team <goal>` | Ask for a team of agents sharing tasks and messaging each other |
| `/loop [<interval>] <prompt>` | Repeat a prompt or command, e.g. `/loop 10m look at the build`. A command in backquotes before the prompt is a check: the model only runs when its output changed. Without an interval the model chooses the timing, and a command repeats every 10 minutes. `/loop` lists, `/loop stop [number\|all]` ends |
| `/workflow [help\|clear\|stop\|edit] <task>` | Create/run a dynamic workflow, revise and rerun the latest script, clear workflow result messages, or print the stop hint |
| `/redo` | Undo the last `Esc Esc` rewind, right afterward (before the next message) |
| `/fork [title]` | Fork the current conversation |
| `/tree` | Show the conversation tree |

Follow-up messages: while a turn is running, a normal message you send can be queued or steered to the running turn; `Option+Enter` queues a follow-up, and `Ctrl+S` stashes/restores the draft. `Ctrl+C` aborts the running turn.

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+C` | Abort the running turn; with a draft, clear composer; otherwise double-press (800 ms) to exit |
| `Ctrl+D` | Exit (double-press within 800 ms); with a draft it does readline delete-forward |
| `Ctrl+L` | Clear/redraw screen |
| `Ctrl+O` | Toggle transcript mode (expanded tool calls and output); `q`/`Esc`/`Ctrl+C` exits it |
| `Ctrl+R` | Reverse history search |
| `Ctrl+B` | Background the current composer command, or open/close Activity (agents, goals, swarms, shell tasks). In Activity: `j`/`k` or arrows move, `Enter` zooms into a transcript, `f` cycles filter, `/` searches, `o` toggles output, `c` copies path, `x` kills, `Esc` closes/returns to Main, `Ctrl+B` switches sessions |
| `Ctrl+G` | Open the changes viewer (`G` uncommitted changes, `S` side-by-side diff) |
| `Ctrl+Y` | View attachments and long pastes; `E` puts a paste into the composer to edit |
| `Alt+S` | Toggle sidebar |
| `Ctrl+T` | Toggle theme (Gambit Dark / Gambit Light) |
| `Ctrl+M` | Open model picker |
| `Ctrl+S` | Stash prompt; press again to restore |
| `Tab` | Accept an inline next-prompt suggestion; otherwise toggle thinking traces for this session |
| `Right arrow` | Accept the inline suggestion when one is shown; otherwise move cursor |
| `Shift+Tab` (or `Alt+M`) | Cycle permission mode `Auto-accept -> Normal -> Plan -> Auto-accept` |
| `Page Up` / `Page Down` | Scroll conversation one page (zoomed transcript when zoomed) |
| `Ctrl+Home` / `Ctrl+End` | Jump to top / bottom |
| `Up` / `Down` | Prompt history (or pop/requeue a queued follow-up); `Ctrl+P` / `Ctrl+N` also work |
| `Enter` | Submit; `Ctrl+Enter`, `Alt+Enter`, `Shift+Enter`, `Ctrl+J` insert a newline |
| `Ctrl+E` | On a permission prompt: toggle explanation details |
| `Y` / `Enter` / `A` / `N` / `Esc` | On a permission prompt: allow / allow / always allow in this project / deny / deny |
| `Esc` | Abort the running turn (single press); dismiss errors/overlays |
| `Esc Esc` | With an empty composer: rewind the last message and Gambit's file edits (400 ms window). With a draft: clear it into history |
| `Ctrl+V` | Paste image from clipboard (or text where the terminal passes the key through) |

AskUserQuestion: arrows move, number keys pick or toggle, `Ctrl+Space` toggles multi-select, `Tab`/`Shift+Tab` move between questions, `Ctrl+A` rewrites the highlighted description, `?` shows help.

## Context, Compaction, Costs

- `/context` breaks down the context window by part (instructions, project docs, memory, tools, MCP tools, summary, messages, attached files, images, replies, reasoning kept, tool results), lists the largest items and tool definitions, and suggests what would free room. Sizes are estimates until the provider reports its count.
- Compaction triggers automatically at 85% of the model's context length (never narrower than the provider metadata allows; default context length 128,000 tokens when unknown). It summarizes older messages while keeping your requests in your own words, active skills, recent files, plan, and running tasks; it also runs mid-turn and inside subagents. `/compact [focus]` compacts immediately. Set `"compactionModel": "<model-id>"` in `~/.gambit/config.json` to have another model write summaries.
- `/cost` shows conversation cost by purpose, agent, and model, plus today and last-30-days totals. OpenRouter reports billed amounts; direct providers are estimated from list prices (marked `~`); ChatGPT Plus/Pro, Z.AI Coding Plan, and LM Studio count as `$0.00`.
- `/cost limit <amount> [everywhere]` sets a per-conversation limit (or the default for conversations without their own). `/cost limit off [everywhere]` clears it. At the limit Gambit asks to raise, remove, or stop; headless runs stop instead, and `--max-cost` limits one run. The footer/sidebar shows live cost and context usage.

## Undo, Sessions, and Other TUI Views

- `Esc Esc` (empty composer) rewinds to before your last message, restores files Gambit changed since, stops jobs/agents started since, and leaves files alone if they changed outside Gambit. It does not undo shell side effects or worktree agents. `Esc Esc` again rewinds further (up to 50 points per session). `/redo` restores right after a rewind, before the next message.
- `/fork [title]` copies the conversation up to now into a new conversation; `/tree` shows fork relationships; `/resume` or `-r` opens the session picker.
- The sidebar appears when the terminal is at least 112 columns and shows todos, changed files, background jobs, and cost. Narrower terminals show the current step strip above the composer instead.
- Transcript mode (`Ctrl+O`) expands tool calls and output previews.

## Configuration File Quick View

`~/.gambit/config.json` (user-level only; written with mode 0600):

| Key | Default | Meaning |
|---|---|---|
| `theme` | `null` | Theme id (`gambit-dark`, `gambit-light`, `github-dark`, `github-light`, `dracula`, `one-dark`, `monokai-pro`, `solarized-dark`, `solarized-light`, `nord`, `tokyo-night`, `gruvbox-dark`, `catppuccin-mocha`, `dark-blood`) |
| `showThinking` | `false` | Show thinking traces at startup (Tab toggles per session) |
| `sidebar` | `true` | Show the sidebar when there is room |
| `animations` | `true` | Animate the start screen (turned off over SSH) |
| `nextSteps` | `true` | End replies with suggested next steps (not in headless) |
| `spendingLimit` | `null` | Default per-conversation spending limit in USD |
| `compactionModel` | `null` | Model that writes compaction summaries (defaults to the conversation model) |
| `max_depth` / `maxDepth` / `maxDelegationDepth` | `null` | Max delegation depth (env var wins; fallback 5) |
| `providers` | `{}` | Connected credentials keyed by provider id |
