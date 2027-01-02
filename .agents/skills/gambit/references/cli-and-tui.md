# Command line and terminal UI

## Starting

```text
gambit [-c | -r [ID]] [--agent NAME] [--model ID]             open the terminal UI
gambit -p "<prompt>" [options]                                answer one prompt and exit
gambit install [--install-dir PATH]                           copy this program to where the shell finds it
gambit update [latest|VERSION]                                install another release
gambit trace [ID | --list | --project | --all]                show what was sent to models, and what it cost
gambit acp                                                    serve an editor
gambit acp login                                              connect a provider of models, then exit
gambit --help | --version
```

| Flag | Meaning |
|---|---|
| `-c`, `--continue` | Go on with the latest conversation of this project |
| `-r`, `--resume [ID]` | Go on with a saved conversation; without an id, choose one (terminal UI). With `-p` it needs the id |
| `--agent NAME` | Run the whole conversation as an agent; see below |
| `-m`, `--model ID` | Model for this run instead of the saved choice |
| `--permission-mode MODE` | `Normal`, `Plan`, `Auto-accept` or `acceptEdits` |

Opening a folder for the first time asks whether to trust it; see `permissions-and-hooks.md`.

**`--agent NAME`** takes a built-in or own agent, also with `-p`, `-c` and `-r`. The conversation then has its instructions, tools, skills, model, effort and `maxTurns`; its limits also hold for agents it starts. `--model`, and with `-p` also `--effort`, come before the agent's own, and `/model` still changes it. The status line shows the name. It is not saved with the conversation: name it again when you go on. `isolation` has no effect, and `!` commands are not limited.

## One prompt: `gambit -p`

| Flag | Meaning |
|---|---|
| `-p`, `--prompt`, `--print TEXT` | The prompt |
| `--output-format text\|json\|stream-json` | `text` is the default; `json` prints one result line, `stream-json` one line per event |
| `--events` | Same as `--output-format stream-json` |
| `--verbose` | Show thinking, and at the end steps, tokens (input, cached, output) and cost; with `stream-json`, also tool calls, those of agents too |
| `--include-partial-messages` | With `--verbose` and `stream-json`, text as it arrives |
| `--allowed-tools`, `--allowedTools LIST` | Only these tools, such as `Read,Grep,Bash(git log:*)`. With `Bash` or `Agent` in it, the run can also wait for, read and stop the commands, agents and team it has started itself |
| `--image PATH` | Attach an image; may be repeated |
| `--system-prompt TEXT` | Replace the system prompt |
| `--append-system-prompt TEXT`, `--append-system-prompt-file FILE` | Add to it; may be repeated |
| `--effort LEVEL` | How hard the model thinks: `none` to `ultra`. The nearest level the model knows is used |
| `--max-cost USD` | Stop when the run has cost this much |
| `--max-minutes N` | Stop after this many minutes. A review reports what it has by then. The model sees the remaining time at the start and at step boundaries near halfway, one fifth left and the last minute |
| `--max-steps N` | Most model steps, 200 unless set |
| `--mcp-config PATH` | MCP servers from this file |
| `--trust` | Trust the folder for this run |

- The mode is Auto-accept unless `--permission-mode` says otherwise. What would have to be asked is denied.
- The prompt comes right after `-p`; other options go after it or before `-p`.
- A model must be chosen (`--model`, an earlier `/model`, or `GAMBIT_MODEL`) and its provider connected.
- The run waits for background agents and goes on with their results. It does not wait for commands in the background: they end with it. When one that took too long still runs at the end, the model is told once and can wait for it.
- `stream-json` prints `system` (init), `user`, `tool_use` and `tool_result` with `--verbose` (those of agents have `agent_id` and `agent`, its title; the result of a command has its `exit_code`), `stream_event` with partial messages, then `assistant` and `result`. `result` has `result`, `is_error`, `duration_ms`, `model`, `total_cost_usd`, `usage` and `steps` (how often the conversation asked the model, without agents and summaries). Cost and usage are those of the whole run, with agents, workflows, searches, summaries and auto-review, but without what the conversation had cost before (`-c`, `--resume`).
- The exit code is 0 when it worked, otherwise not 0.
- `/agents`, `/auto-review`, `/compact`, `/context`, `/cost`, `/export`, `/goal`, `/hooks`, `/import` (only lists), `/lsp`, `/mcp`, `/memory`, `/permissions`, `/plugins`, `/recap`, `/rename`, `/review`, `/sandbox`, `/settings`, `/skill`, `/swarm`, `/team`, `/tree`, `/workflow`, own commands, `!command` and `# note` work here too.

## Installing and updating

`gambit install` copies the program that runs to `~/.local/bin` (or `--install-dir`, `GAMBIT_BIN_DIR`, `XDG_BIN_HOME`), also over one that is open. On macOS and Linux it adds that folder to PATH in the settings of the shell, unless `--no-modify-path` is given; on Windows it says what to do.

`gambit update` installs the latest release from GitHub, checks its SHA-256 and replaces the program where it is, also while Gambit runs. Open windows keep their version until they are started again. A pre-release is updated to the next pre-release until there is a newer full release. `gambit update VERSION` goes to a certain one. `--install-dir PATH` or `GAMBIT_BIN_DIR` says where, `GAMBIT_REPO` from which repository (default `gambit-agent/gambit`).

When the terminal UI starts, it looks for a newer release and says so in the top right corner. The notice goes away after 8 seconds or when the user types, and comes again with the next start. `Ctrl+N`, also later, or a click installs the release in the background, and it is used from the next start on. `Esc` or a click on it skips that release. `"updateCheck": false` in `config.json` turns this off.

Gambit also comes with Homebrew (`brew install gambit-agent/tap/gambit-agent`) and Scoop (`scoop bucket add gambit https://github.com/gambit-agent/scoop-bucket`, then `scoop install gambit/gambit`). `gambit update` does not change a program from there or in `/usr/bin`. It says whether there is a new release and how to get it, and so does the terminal UI: `brew upgrade gambit-agent`, or `scoop update gambit` with Gambit closed.

## Providers and models

`/connect [provider]` connects one, or disconnects it. `Ctrl+O` or a click on the address opens the page to get a key. For ChatGPT, the code is copied at once, `Enter` opens the page to paste it on, `C` copies the code again and `L` the address. Over SSH the address is copied instead of opened. Without a model so far, the list of models opens after connecting.

| Provider | Model ids | Key from the environment |
|---|---|---|
| `openrouter` | `vendor/model` | `OPENROUTER_API_KEY` |
| `openai` | `openai:<model>` | `OPENAI_API_KEY` |
| `anthropic` | `anthropic:<model>` | `ANTHROPIC_API_KEY` |
| `chatgpt` (Plus or Pro, signs in with a code) | `chatgpt:<model>` | none |
| `zai` (Coding Plan) | `zai:<model>` | `ZAI_API_KEY` |
| `lmstudio` (local, no key) | `lmstudio:<model>` | `LMSTUDIO_BASE_URL` |
| `ollama` (local, no key) | `ollama:<model>` | `OLLAMA_HOST` |
| `bedrock` (Amazon) | `bedrock:<model or profile id>` | `AWS_BEARER_TOKEN_BEDROCK`, or AWS access keys, or a profile |
| `custom` (any OpenAI-compatible server, by address; key optional) | `custom:<model>` | `GAMBIT_CUSTOM_BASE_URL`, `GAMBIT_CUSTOM_API_KEY`, `GAMBIT_CUSTOM_ALLOW_HTTP` |

`codex/<model>` uses the login of the `codex` program. A provider connected with `/connect` comes before the environment. Bedrock also needs a region: `AWS_REGION`, or the one of the profile. SSO and assumed roles are not supported. Ollama and Bedrock are new and were only tried with servers made for the tests.

`/model` opens the list, `/model <id>` takes a model directly. For models that offer it, the next dialog sets how hard to think and, on OpenRouter, which host to use. `Fastest (nitro)` there, or `:nitro` after the id, asks for the fastest one, which can cost more. The choice is kept for later sessions.

## Slash commands

Type `/` for the list. Commands written as files are in it too.

| Command | What it does |
|---|---|
| `/help` | Show commands and keys |
| `/clear` (`/reset`, `/new`) | Start a new conversation |
| `/model [id]`, `/connect [provider]`, `/themes` | Choose a model, a provider, the colours |
| `/mode [mode]` | Change the permission mode |
| `/resume` | Open a saved conversation. Typing searches the titles and, from three letters on, what was said, but not thinking, output of tools or attached files |
| `/compact [what matters]` | Summarize older messages now |
| `/context` | Show what fills the model's window, and what would free room |
| `/cost` | Show what the conversation cost, and today and the last 30 days |
| `/cost limit <amount>\|off [everywhere]` | Set or lift a spending limit for this conversation, or for all |
| `/diff` | Look through what has changed (`Ctrl+G`) |
| `/redo` | Bring back what `Esc Esc` just undid, files included |
| `/fork`, `/tree` | Copy the conversation into a new one; show which came from which |
| `/rename [title]` | Give the conversation a title; alone, show it |
| `/recap` | Show what was asked, done and left open. One request to the model; the conversation stays as it is |
| `/export [full] [file]` | Write the conversation as Markdown, in the workspace unless a path is given. Never replaces a file. `full` adds thinking and tool output. Known keys are hidden; check it for other secrets before sharing |
| `/import [setup\|memory\|chats]` | Bring MCP servers, hooks, rules, memories and chats from Claude Code. Shows the list and asks first |
| `/side <question>`, `/btw <question>` | Ask beside the conversation, also while Gambit works; see below |
| `/skill <name> [task]` | Use a skill |
| `/memory`, `/memory forget <name>` | Show saved memories, or forget one |
| `/goal <goal>` | Work until it is reached. `/goal set` only keeps it in mind, `/goal run` goes on with it, `/goal clear` drops it, `/goal` shows it |
| `/review`, `/team`, `/workflow`, `/swarm`, `/loop` | See `tools-and-agents.md` |
| `/tasks` | Show agents and commands (`Ctrl+B`) |
| `/permissions` | Show the permission rules that apply |
| `/permissions allow\|ask\|deny <rule> [everywhere]` | Add a rule, for this project or for all. `/permissions remove <rule>` takes it away |
| `/settings [name] [value]` | Everything the user can choose, with a model for each kind of agent. See the skill `gambit-config` |
| `/auto-review [on\|off]`, `/approve` | Have a model judge risky calls first; allow the call it denied last once. See `permissions-and-hooks.md` |
| `/mcp login <name>`, `/mcp logout <name>` | Sign in to an MCP server in the browser within three minutes, and out again |
| `/agents`, `/hooks`, `/plugins`, `/mcp`, `/lsp`, `/sandbox` | Show what is set up. They change nothing |
| `/sidebar` | Show or hide the sidebar |
| `/quit` | Exit |

## In the composer

| Typed | Effect |
|---|---|
| `!<command>` | Run a command yourself; its output goes into the conversation. The permission mode does not apply |
| `# <note>` | Save a memory |
| `@path/to/file` | Attach a file: up to 8, 24 KB each, 96 KB together. Quote names with spaces: `@"my notes.txt"` |
| `@agent <task>` | Have that agent do it. `@agent-<name>` always means the agent |
| `@template [args]` at the start | Use a prompt template |

Images: `Ctrl+V` takes one from the clipboard (`Alt+V` where the terminal keeps `Ctrl+V` for itself; neither works over SSH), and image files can be dropped on the terminal. Long pastes are folded into `[Pasted text]`. A message sent while Gambit works is read before the model's next step; `Up` takes one back that still waits. Images, `!`, `#` and commands that begin work of their own, such as `/review`, have to wait until the turn has ended.

PNG, JPEG, GIF, WebP and BMP up to 20 MB work, AVIF does not. Images are drawn in coloured blocks. `"imageProtocol": "auto"` in `config.json` draws them sharply in terminals that say they can (Kitty graphics or Sixel). That is new; `"blocks"` goes back.

## Keys

| Key | Action |
|---|---|
| `Enter` / `Ctrl+J` | Send / new line. `Enter` with `Shift`, `Alt` or `Ctrl` is a new line where the terminal tells them apart |
| `Esc` | Stop the turn |
| `Esc Esc` | Undo the last message; with a draft, clear the draft |
| `Ctrl+C` | Stop the turn; twice to exit |
| `Shift+Tab` | Next permission mode |
| `Tab` or `Right` | Take the suggested next step into an empty composer |
| `Up` / `Down` | Move in a message of several rows; then earlier prompts, also of earlier sessions |
| `Ctrl+R` | Search earlier prompts |
| `Ctrl+S` | Set the draft aside, and bring it back |
| `Ctrl+Y` | Look at attached images and long pastes |
| `Ctrl+O` | Show or fold what tools did |
| `Ctrl+B` | Activity: agents, commands, loops |
| `Ctrl+G` | Changes |
| `Ctrl+N` | Install the newer release that the notice in the top right corner is about, also after it went away. `Esc` skips that release while the notice is there |
| `Ctrl+T` | In a side conversation: put its last answer into the composer |
| `PageUp` / `PageDown`, wheel, `Ctrl+Home` / `Ctrl+End` | Scroll. Over a message that is not all in sight, the wheel scrolls that |
| Drag | Copy text |

- **Permission question:** `Y` allows, `A` always allows (when it is offered), `N` or `Esc` denies. A command that does not fit has to be scrolled to its end before `Y` and `A` work.
- **Activity:** arrows or `j`/`k` move, `Enter` opens an agent's conversation, where a message goes to that agent and `Esc` leads back; `f` filters, `/` searches, `o` widens the output, `c` copies it, `x` stops the task.
- **Changes:** `Left`/`Right` change the file, `s` shows both sides next to each other, `g` switches to everything not committed, `Shift+Left`/`Shift+Right` move sideways.
- **Questions of the model:** arrows move, numbers pick, `Ctrl+Space` ticks several, `Tab`/`Shift+Tab` go to the next or previous question, `?` helps.

The sidebar shows todos, changes, running work and cost. It needs 112 columns.

**Notifications:** while the terminal is not in front, Gambit calls the user when it asks something, and when work of 10 seconds or more has ended. `/settings notifications desktop|bell|off`. The terminal has to tell whether it is in front; tmux needs `focus-events on` and `bell`. A hook for `Notification` takes the place of the calls it is for. Terminals that know OSC 7501 are also told whether Gambit is idle, at work, waiting, done or failed.

## Side conversations

`/side <question>` opens a view of its own, marked `SIDE`, that knows the conversation up to then. The main turn goes on. It can only read: files, searches, language servers and the web. More questions go to the same one. `Esc` closes it and stops only its own answer; `/side` alone opens the last one again. Nothing of it enters the main conversation, and it is not saved. It ends with the conversation it was asked in. Its cost counts there, in a line of its own.

## Undo

`Esc Esc` goes back to before the last message, restores the files Gambit changed since and stops the work started since. It works after a restart, too. It does not undo what shell commands did, nor changes in worktrees. `/redo` works until the next message.

## Context and costs

- When the window is 85% full, older messages are summarized. `/settings compactAt 180k` or `70%` does it earlier. The user's requests and answers, active skills, files changed and read last, the plan, todos and running work are kept. `compactionModel` in `config.json` lets another model write the summary.
- When a model turns a request down as too long, Gambit summarizes and asks again, up to three times in a row, and remembers the smaller window until it is closed. When no summary can be written now, the conversation stays as it is.
- `/context` shows estimates, what the provider counted for the last request, where the size of the window comes from, and from when on messages are summarized. `contextWindow` under `models` in `config.json` sets the window of a model, at least 4,000 tokens.
- With a window of less than 40,000 tokens, a conversation begins with `read`, `write`, `edit`, `grep`, `bash`, `findTools` and `useTool`, the most important rules, and a shortened `AGENTS.md` and memories when they are long. Other tools, skills and MCP tools are loaded with `findTools`. Groups that take more than 2% of the window are not offered, but load by name or with their command, such as `/team`; above 15% they cannot be loaded. `/context` lists what was left out.
- With 40,000 to 128,000 tokens, something is shortened or left out only when the start takes more than a fifth of the window. Below 128,000, one result takes at most about a tenth of the window, and all of a step about a quarter.
- When there is no room to work at all, Gambit sends nothing and says how large the window has to be. The user starts the server with a larger one or chooses another model.
- OpenRouter tells the real cost. OpenAI, Anthropic, Bedrock and a custom provider are worked out from list prices (a custom server may also report its own cost). Requests without a known price add nothing to the total, so no limit stops them. ChatGPT, Codex, Z.AI, LM Studio and Ollama count as nothing.
- At the spending limit Gambit asks whether to raise it, lift it or stop. A `-p` run stops.

## What was sent to the model: `gambit trace`

`gambit trace [conversation-id]` writes a page about a conversation, by default the newest of the project, and opens it in the browser: each request, what changed since the one before, cache, time and cost. `--list` prints the last 20 conversations with their ids. `--project` and `--all` make a page of what all conversations cost.

- The system prompt, the tools and the exact requests are only there when they were recorded: `/settings trace on`, or `GAMBIT_TRACE=1` in the environment for one run. The status line then shows `recording`. Of `/side`, only numbers are recorded. Without a recording the page has messages, calls, results, tokens and costs.
- `-o FILE` writes to another file, `--no-open` does not open it, `--saved` leaves out what was recorded, `--whole` cuts no long texts.
- The page holds the whole conversation. Keys that Gambit knows and what looks like a well-known key are left out. The user should look at it before sharing it.
