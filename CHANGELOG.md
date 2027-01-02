# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **`gambit trace` shows what was sent to the model**, as a page in the browser: each request, what changed since the one before, what came from the cache, how long it took and what it cost. `--list`, `--project` and `--all` look over many conversations. With `/settings trace on`, or `GAMBIT_TRACE=1` for one run, requests are recorded with their system prompt and tools. That is off unless you turn it on. See [docs/guide.md](docs/guide.md#what-was-sent-to-the-model).
- **The list of `/resume` also finds what was said**, and shows the sentence. See [docs/guide.md](docs/guide.md#start).
- **Gambit calls you when it needs you**: a notification when it asks something or longer work has ended, while its window is not in front. `/settings notifications` changes that to the bell or turns it off. See [docs/guide.md](docs/guide.md#what-you-see).
- **Keys are hidden from the model.** Gambit knows the keys in your environment, in the `.env` files of the project, in its own settings, and in those of `codex` and AWS. Where a command or a file would show one, the model, hooks and saved conversations get a mark such as `[hidden: STRIPE_API_KEY]`, and you are told once. When the model changes such a file, the key stays in it. This prevents accidents, and does not stop a program that wants to give a key away. See [docs/permissions.md](docs/permissions.md#hidden-keys).
- **You can choose when a long conversation is summarized**: `/settings compactAt 180k`, or a share of the window such as `70%`, for all models or for one. Without it, 85% of the window counts as before. See [docs/configuration.md](docs/configuration.md#settings).
- **The window of a model can be set by hand**, with `contextWindow` under `models` in `config.json`, for servers that do not say it or say it wrong. `/context` shows which window counts and who says so. Gambit tells you when it has to assume one.
- **Gambit can read and search outside of the folder**: `read`, `grep` and `glob` open files anywhere on the disk. Auto and Plan do so without asking while commands are free, Normal and Accept edits ask. Your `deny` and `ask` rules hold there, too. Files in which Gambit, `codex` and AWS keep keys stay closed to all file tools. See [docs/permissions.md](docs/permissions.md#reading-outside-of-the-folder).
- Terminals that know OSC 7501 can show whether Gambit is idle, at work, waiting for you, done or stopped with an error.
- The result of `gambit -p` in `json` and `stream-json` has `steps`, and `--verbose` also shows the input, how much of it was cached, and the output.
- `gambit -p` takes a prompt that looks like an option when it is in one word with it: `--prompt=--version`.

### Changed
- **Gambit works with small windows.** With less than 40,000 tokens, a conversation begins with the tools for files and commands and the most important rules, and a long `AGENTS.md` is shortened. The rest is loaded when it is needed. With less than 128,000, results are shorter, too. `/context` says what was left out, and when there is no room to work at all, Gambit says so before it sends anything. See [docs/guide.md](docs/guide.md#small-windows).
- **A conversation starts with much less.** The tools and instructions for agents, teams, workflows, loops, scripts, memory, Plan mode and managing MCP servers are only loaded when they are needed. What the provider has cached stays good when a server, a skill or a memory is added meanwhile.
- `gambit -p` leaves out of its instructions what only makes sense with someone at the screen, so each request is a little smaller.
- Tools of MCP servers are sent in full up to 1,000 tokens together instead of 2,000. `GAMBIT_MAX_DIRECT_MCP_TOKENS` changes that.
- The descriptions of all skills together get about 2,000 characters in each request instead of 8,000. With more, each is shortened, and the last skills are only named.
- A summary of older messages is read from the provider's cache when that is possible, which costs less. It also keeps your answers to questions, and which files were read.
- The spending limit is typed in the dialog of `/settings`, and no longer in the message field.
- A model needs a window of at least 4,000 tokens instead of 8,000.
- **Deny and ask rules hold for a file under each of its names**: also through a link, and in other capitals on Linux. One that begins with `**/` also holds outside of the project. See [docs/permissions.md](docs/permissions.md#rules).
- **Deny and ask rules for `Read` also stop commands that name the file**: with `deny Read(.env)`, `cat .env` no longer runs, and neither does `git add .env`. Commands that go through a folder, such as `grep -r`, are not stopped. See [docs/permissions.md](docs/permissions.md#files-in-commands).
- Searches leave out files that an `ask` rule is about, as they do with `deny`. The model is told how many, and can name one to have you asked.
- On Windows, file tools refuse paths on another computer, unless the project or your home folder is there, devices such as `CON`, and names that end in a dot or a space or have a `:`, such as `.env.`, which is `.env` to Windows. See [docs/permissions.md](docs/permissions.md#paths-on-windows).

### Fixed
- **A conversation that is too long for the model goes on.** Gambit makes it shorter and asks again. Before, every turn ended with an error until `/compact`. Long work with a small window is no longer given up after three summaries close together.
- **A conversation stays whole when it cannot be summarized**, for example because the provider cannot be reached. Before, a list of the tools that were used took the place of its older messages.
- **Going on with a saved conversation costs less**: it is sent as it was before, so what the provider has cached of it still counts. Before, nearly all of it was paid for anew after `-c`, `/resume`, `/fork` or undoing a message.
- **An agent, and a run with `--allowed-tools`, can only call the tools it was given.** Before, other tools were not offered, but a model that called one all the same got it.
- The window of models on vLLM, SGLang and llama.cpp is read from the server. Before, Gambit assumed 128,000 tokens.
- The window with which LM Studio has loaded a model is read from it. Before, Gambit asked at a wrong address.
- When a server of your own is started again with another window, Gambit notices within 10 minutes.
- When a llama.cpp server has no room for more requests, Gambit says so, waits up to half a minute and tries again.
- `gambit -r` without an id opens the list of conversations. Before, it ended with an error.
- `gambit -p` followed by an option, such as `gambit -p --verbose`, says what is wrong. Before, the option was sent to the model as the prompt.
- `gambit -p` with `--permission-mode Plan` can write its plan file. Before, it was told of the file and then refused. See [docs/headless.md](docs/headless.md#plan-mode).
- `/context` with `gambit -p` shows the window of the model. Before, it always showed 128,000 tokens.
- **The files of installed skills are found however their path is written**: as `~/x`, and on Windows as `/c/x`. All file tools and the `workdir` of `bash` take such paths, except in the header of a patch, and hooks get the full path. A skill in your home folder that is a link can be read, too. See [docs/skills.md](docs/skills.md#where-they-are-found).
- A rule whose path ends in a letter such as `ü`, as in `Read(notes/menü)`, no longer ends Gambit.
- A `.env` that is a pipe no longer keeps Gambit from starting.
- **On Windows, opening a project no longer connects to another computer through a link in it**: an `AGENTS.md`, a `.env`, a file in `.gambit` or one named with `@` that is such a link is not read. Before, opening the folder was enough to connect there, even when you did not trust it, and that can give away your login. See [docs/permissions.md](docs/permissions.md#paths-on-windows).
- Files attached to the first message are no longer part of the title of a conversation.
- **Plan and Accept edits only run commands without a question that cannot start another program.** Before, some that seemed to just read could, such as `./cat`, `test -v`, or `git status` in a repository hidden in a folder of a cloned one. A few harmless commands, such as `sort *`, are now asked about in Accept edits and refused in Plan. Git does not open bare repositories in these two modes. See [docs/permissions.md](docs/permissions.md#modes).
- Allow rules for commands no longer cover what the shell works out in a way that can run more, such as `${NAME:-x}`. A plain `$NAME` is still covered.

## [0.34.2] — 2027-01-01

### Changed
- Gambit is built with Blood 0.0.30. To build it yourself on a Mac you now need Apple Clang 17, and on Linux arm64 Clang 18. Nothing changes for the released programs.

## [0.34.1] — 2026-12-31

### Fixed
- **A long message goes on in the next row** instead of out of sight to the right. One with more than eight rows scrolls with the cursor and with the wheel, and the border says how many rows are out of sight, as in `↑ 6 more`. `Up` and `Down` move through its rows before they bring earlier messages. Long keys and addresses in `/connect`, and long searches, stay in sight too ([#155](https://github.com/gambit-agent/gambit/issues/155)).

## [0.34.0] — 2026-12-31

### Added
- **Editors such as T3 Code can pick OpenRouter's fastest host**: for each OpenRouter model the model selector also offers `<model> (nitro)`, which sends it to the host with the most tokens per second and can cost more. Models of Codex are offered where its program is signed in. Models of the other providers come first, then those of OpenRouter that are used most, as its [model page](https://openrouter.ai/models?order=most-popular) sorts them. That helps in editors that keep only the first 256. See [docs/acp.md](docs/acp.md#settings-of-a-session).
- **Web pages and MCP servers that only have an IPv6 address can be reached**, and so can the lists of models of such providers. Where there is both, IPv4 still comes first. Rules can name such addresses, as in `WebFetch([::1]:3000)`. See [docs/permissions.md](docs/permissions.md#rules).

### Changed
- Gambit is built with Blood 0.0.29, which makes the program about a tenth smaller.
- The list of models in the terminal has those of OpenRouter in the same order, the most used first. Before, they were sorted by name.
- A web page whose tags are nested more than 512 deep, or that has far more tags or makes far more text than any real page, is refused. Before, a page made for it could keep Gambit busy for a long time.

### Fixed
- Web pages that leave out `</head>`, as HTML allows, are read. Before, they came back empty.

## [0.33.0] — 2026-12-31

### Changed
- **Gambit is smaller and starts faster.** The program is about a fifth smaller. The start screen is there in a third of the time, with less than a third of the memory.
- **The terminal UI rests when nothing happens.** It only draws what has changed, so a long conversation that is open takes almost no processor time. The picture on the start screen stands still a minute after the last key, and while another window is active.
- Long answers, scrolling, the viewer of changes and conversations in which many files are changed take much less processor time.
- `read` gets a page of a very large file in a fraction of the time and memory, and `--continue` finds the last conversation without reading all of them.
- **Many agents at once take far less of the computer.** A workflow with a thousand agents needs 1.4 seconds of processor time where it needed 5, three thousand need 4.8 seconds instead of 17.7, and a team of ten thousand agents 48 seconds instead of 108, all measured on the same computer. An agent sleeps until its answer is complete and is woken only for what is meant for it, and agents no longer each make again what all of them share: the tools, the built-in skills, the settings and your environment.
- **Agents take less memory**: a thousand of them 48 MB instead of 84, and three thousand 126 MB instead of 233. An agent that is finished keeps only what is its own, and what agents with the same settings share is there once.
- **A long command no longer holds up the work.** After 2 minutes it goes on in the background, and the model gets what it has printed so far. Before, Gambit waited up to 10 minutes and then ended the command. `gambit -p` tells the model when it is about to finish without a result it was waiting for. See [docs/guide.md](docs/guide.md#several-jobs-at-once).
- **Long output of a command keeps its end**, where errors are. The model gets the beginning and the end, 30,000 bytes instead of up to 120,000, and the rest from a file when it needs it. Before, it only got the beginning, and paid for more of it. Commands with `tty: true` have no such file. See [docs/guide.md](docs/guide.md#long-output-of-commands).
- **Gambit knows its limits.** With `--max-minutes` the model hears how much time is left, and on Linux how many processors and how much memory it may use, also in a container. It is asked to have a valid result early and to check it at the end.
- `gambit -p` with `--output-format stream-json` has the `exit_code` of a command beside `is_error`, which only says whether the call itself failed.
- The state of a task is saved without waiting for the disk, which was most of what saving cost with many agents. After a power cut the last step of a task can be missing; its file is always whole. Settings, keys, plans and memories are saved as before.

### Fixed
- **`Ctrl+V` attaches an image in Windows Terminal and Warp**, and in other terminals that send an empty paste for one. Before, nothing happened. `Alt+V` does the same where the terminal keeps `Ctrl+V` for itself. See [docs/guide.md](docs/guide.md#images).
- An image file that is copied in Explorer and pasted in Warp is attached. Before, its path was pasted when it had a space.
- **`viewImage` opens images outside of the project**, such as the screenshots and plots that commands leave in `/tmp`. Before, it refused them. Only Auto opens them without asking, and `deny` rules hold there, too. See [docs/permissions.md](docs/permissions.md#images-outside-of-the-folder).
- Requests that a model declined were shown as free. Their cost now counts, also for the spending limit. So does that of a request that was sent twice because the first got stuck.
- The model was told that you had sent a message when a background job had reported.
- Calls of the tools of an MCP server on your computer took 25 ms longer than they should, and so did questions to language servers.
- Text pasted into a terminal that does not say what is pasted could take seconds to appear.

## [0.32.0] — 2026-12-30

### Changed
- Gambit is built with Blood 0.0.28.

### Fixed
- Requests to Amazon Bedrock are signed correctly when the address in `AWS_ENDPOINT_URL` names the usual port, as in `https://proxy.example.com:443`. They were refused before.

## [0.31.0] — 2026-12-30

### Added
- **`/settings` shows everything you can choose**, and changes it: models, the spending limit, the theme, the sandbox and more. It works while Gambit does, and as text with `gambit -p` and in editors: `/settings reviewer anthropic:claude-sonnet-5-6 medium`. You can also tell Gambit what you want. See [docs/configuration.md](docs/configuration.md#settings).
- **A model for each kind of agent**: reviewers, explorers, workers and general agents can have a model and an effort of their own, instead of those of the conversation. See [docs/configuration.md](docs/configuration.md#models-for-agents).
- **`/review` takes a pull request on GitHub**, by its address or its number: `/review https://github.com/owner/name/pull/12` or `/review #12`. The reviewers get a checkout of their own, so your files and your branch stay as they are. Of a pull request from a fork, or where that is not clear, nothing is run. See [docs/review.md](docs/review.md#pull-requests).
- `gambit -p --max-minutes N` ends a run after so many minutes, and `--effort LEVEL` says how hard the model thinks.
- **A custom provider**: any OpenAI-compatible server — a gateway, a proxy, a local server — can be connected by its address with `/connect custom`, with a key when it wants one and without when it does not. Gambit fetches its list of models and takes the window, prices, images, tool calls and reasoning levels from it, so spending limits count where the server says a price; what a model thought is given back to it between tool calls. An unencrypted address away from this computer needs `allowHttp` in your own settings. See [docs/configuration.md](docs/configuration.md#custom-provider). (#95)
- **Gambit tells you about a new release** when you open it, with a notice in the top right corner that goes away after a few seconds or when you type. `Ctrl+N` or a click installs it while you work on, and the next start uses it. `Esc` skips that release. With Homebrew, Scoop or a package manager it says how to update there. `"updateCheck": false` in `config.json` turns it off.
- `gambit -p` with `--output-format stream-json --verbose` prints the tool calls of agents too. They have `agent_id` and `agent`, the title of the agent.
- The workflow that reviews pull requests says so on the pull request when a review takes longer than 25 minutes. Its log shows what Gambit is doing, and with versions after 0.30.0 also what its agents do.
- The workflow that reviews pull requests can post as a GitHub App of your own instead of `github-actions`. See [docs/pull-request-reviews.md](docs/pull-request-reviews.md#post-as-your-own-app).
- **Signing in takes fewer steps.** `/connect chatgpt` copies the code by itself and opens the page with `Enter` or a click, and says how long the code is good. Where a key is asked for, `Ctrl+O` or a click opens the page to get one. Over SSH the address is copied for the browser of your own computer, also with `/mcp login`. Whoever has no model yet gets the list of models right after connecting.
- **What Claude has cached of a conversation is kept while Gambit works.** It is gone after five minutes, so after a long test run or while agents worked, the next request cost many times as much. Gambit now asks again in time when that is cheaper. `keepCacheWarm` in `config.json` also does it between your messages, or turns it off. See [docs/configuration.md](docs/configuration.md#keeping-the-cache).
- Agents of a workflow can be given fewer tools: `ask(prompt, { tools = { "Read", "mcp__docs" } })`. With `tools = {}` an agent has none and is told nothing about the project. That suits summing up, sorting and rewriting, and takes a few hundred characters of instructions instead of tens of thousands. `maxTurns` stops an agent after so many model turns. (#92)

### Changed
- A change of `compactionModel` or `keepCacheWarm` in `config.json` counts from the next message on, without a restart.
- **Calls that the model makes together run at the same time**: commands, web pages, searches, tools of MCP servers and agents. Three commands of 3 seconds take 3 seconds instead of 9. Changes of files, commands that change git and questions to you still come one after the other, and results stay in the order of the calls.
- **Gambit starts with the theme Dark Blood.** Whoever has chosen a theme keeps it, and `/themes` has the old one, `gambit-dark`. Themes of plugins that name no base start from Dark Blood, too.
- `edit` makes several changes of a file in one call, all or none of them, so that the model needs fewer steps. Hooks that look at `old_string` and `new_string` see the text of all changes there.
- **Agents are only told about the tools they have.** Before, each one got the instructions for all of Gambit, so an `explorer` read about editing files and leading teams. What Gambit sends for an `explorer` is about a third shorter, and less than half as long for an agent that only has `Read`. The same goes for a conversation with `--agent` or `--allowed-tools`. (#92)
- **Scripts, workflows and plugins can make any number of tool calls**, not just 64. `call_all` runs 64 at the same time and begins the next when one is done. (#92)
- `--max-cost` and `/cost limit` stop the web searches of a script while it runs. Before, they only counted when it was over.
- **Started in a folder of a repository you trust, the file tools reach the rest of it.** Before, `read`, `grep` and `edit` were refused there, and Gambit went on with shell commands, whose changes cannot be undone. Only Auto changes files outside of the folder without asking; with the sandbox on, or with `--allowed-tools`, they are only read. See [docs/permissions.md](docs/permissions.md#folders-inside-a-repository).
- A file tool that may not reach a path says what it can reach, so that the model does not try the next one.
- A review with `--max-cost` or `--max-minutes` hands in what it has found before the money or the time is used up. Before, all of it was lost.
- Reviews are quicker. A reviewer has 80 steps (200 with `deep`) and then hands in what it has: one that wandered off used to hold up the whole review. Reviewers also stay in the repository, instead of searching the disk for what is missing or downloading it.
- **More of a conversation comes from the provider's cache**, which costs less:
  - OpenRouter is told which requests belong together, so that it stays with one host, which has the conversation cached. `usage.jsonl` says which host answered.
  - OpenAI gets the instructions as the first message. Since GPT-6.2 it never caches them in their old place.
  - Qwen models and DeepSeek V3.2 on OpenRouter, which only cache what is marked, get marks.
  - With Claude, the end of the request before is always marked, also after many tool calls at once. This matters most on Amazon Bedrock.
- `/model` warns about models that cannot call tools, which Gambit needs for its work. This goes by the provider's list, also that of OpenRouter.
- Gambit is built with Blood 0.0.27. MCP connections now use Blood's own MCP client, which checks more strictly what servers send: tools without an input schema are left out with a warning, and older servers must name a version of the protocol from `2024-11-05` to `2025-11-25`.
- Older MCP servers on the network are told the version of the protocol that was agreed on, instead of always `2025-11-25`.
- When a provider says with a date how long to wait, Gambit waits until then. Before, it only understood seconds.
- MCP servers over HTTP must answer with the id of the request, and a list of tools that repeats a page is an error.
- `gambit update` only takes versions that follow Semantic Versioning: no underscores, and no zeros in front of a number.

### Fixed
- A theme or the sidebar that is changed while Gambit works is saved at once, not only when the turn ends.
- A review no longer says that scripts with the line ends of Windows changed while it ran, when nobody has touched them.
- OpenRouter models offer the reasoning efforts their list gives them — `max` among them for `deepseek/deepseek-v4.1-flash-1214` — and the effort chosen there is sent as it is instead of being brought down to `xhigh`. An effort left from another model is brought to the nearest one the list names, and the terminal and editors show the one that is sent. A model whose list names no efforts can only be turned on and off, and one that always thinks is not offered `none`.
- A wish to think only a little, `minimal` or `low`, no longer turns thinking off with models that do not know that level, such as `glm-4.6`.
- Without a network, the terminal goes by the lists of models from last time.

### Security
- The page that ends an MCP sign-in ignores addresses that name the state or the code twice.

## [0.30.0] — 2026-12-29

### Security
- Comments in a command can no longer hide other commands. A quote in a comment, as in `ls # it's`, made Gambit overlook the lines after it, so that Plan mode and allow rules let them run, and deny and ask rules missed them.
- Deny and ask rules find commands that come after a `$(…)` in quotes, such as `echo "$(date)"; git push`, or after a heredoc with a single quote in its text.
- Plan mode recognizes options that write a file in every spelling, such as `sort -ro out in`, `sort --outp=out in` and `sort {-o,out} in`.

### Added
- **T3 Code can do with Gambit what it can do with other agents**: sign in and out, set providers, import, copy and delete conversations, plan, work in several folders, use skills with `$`, take models that are not in the list, and write titles and commit messages. See [docs/acp.md](docs/acp.md#configure-t3-code).
- **Agents are threads of their own in T3 Code**, with their task, their work and their answer. `gambit acp` speaks version 2 of the Agent Client Protocol for this, and version 1 with editors that ask for it. Version 2 is a preview; `GAMBIT_ACP_VERSION=1` turns it off. See [docs/acp.md](docs/acp.md#agents-and-background-work).
- In editors that speak version 2, Gambit goes on by itself when an agent or a command in the background ends, and `/loop` and scheduling work.
- In editors that show forms, the model can ask questions with choices, plan by itself and have the plan approved. Plugins can ask everything they can ask in the terminal.
- Editors hear of token usage, titles, notices, summaries of older messages, exit codes of commands, and whether an error is a limit of the provider.
- `gambit acp login` connects a provider and exits.

### Changed
- After `/mcp login`, the browser shows a page in the style of Gambit's website. It says which server you signed in to, or why it did not work and how to try again.
- Without any provider, an editor is told that a sign-in is needed when it opens a session. Before, only the first prompt failed.
- In editors, Plan mode has the value `plan` instead of `Plan`. The old one is still understood.

### Fixed
- A command that closes its output and goes on can be stopped again, by you and by its time limit. What such a command leaves running in the background ends with it, as for any other.
- The last output of a command is no longer lost when the command was silent for a while, left something running in the background and ended right after it.
- Stopping takes less than a second when a provider has gone silent in the middle of an answer. Before, Gambit waited for its next word, up to five minutes.
- An editor that answers questions for permission by itself, as T3 Code does with full access, could raise a spending limit without asking you. Editors with forms now always ask.

## [0.29.0] — 2026-12-29

### Security
- A `.env` file in a folder can no longer say whose account gets the conversation: the logins of `codex` and the `AWS_` variables count only in the environment.
- The file tools no longer change anything in `.git`. Git settings can name programs that git starts, so that a file written there could run one without a question.
- In a folder that is not trusted, a command file of the project no longer takes the place of `/review` or of your own command with the same name.
- An address without encryption is only used when its host is this computer, except for LM Studio and Ollama, which can be in your network. Before, only its beginning was compared, so a base URL such as `http://localhost.example.com` was taken for this computer, and your key would have gone there unprotected. (#94)
- When a project is opened through a link, a rule such as `deny Edit(src/secret/**)` also holds for a file that is named by its real path. Before, that got past the rule on Linux and macOS.

### Added
- **A sandbox for commands**, off by default. With `"sandbox": true` in `config.json`, what the model runs with `bash` writes only in the workspace and in temporary folders, and has no network. It uses bubblewrap on Linux and `sandbox-exec` on macOS, which has hardly been tested yet; there is none for Windows. The model can ask to run a command outside of it, and you are asked, unless a rule of yours names that command. `/sandbox` shows how it stands. See [docs/sandbox.md](docs/sandbox.md).
- **Auto-review**, off by default. After `/auto-review on`, a model judges a call before you are asked about it, and only what it is unsure about reaches you. It never comes before your rules, and `/approve` allows what it denied last. See [docs/permissions.md](docs/permissions.md#auto-review).
- **`/side <question>`** asks beside the conversation while Gambit works on, in a view of its own that can only read. Nothing of it enters the conversation. See [docs/guide.md](docs/guide.md#side-conversations).
- **`/import`** brings MCP servers, hooks, rules, memories and chats from Claude Code. It shows a list and asks before it writes. See [docs/import.md](docs/import.md).
- **Signing in to MCP servers** with OAuth: `/mcp login <name>` and `/mcp logout <name>`. See [docs/mcp.md](docs/mcp.md).
- **Ollama and Amazon Bedrock** as providers. See [docs/configuration.md](docs/configuration.md).
- **Commands in a terminal of their own.** The model can start a program that asks for input, such as a debugger or a shell, and type into it with `writeStdin`.
- **The model can look at images:** with `viewImage`, and those that MCP tools answer with.
- `/export` writes the conversation as Markdown, `/rename` gives it a title, and `/recap` says where it stands.
- Sharp images in terminals that can draw them, with `"imageProtocol": "auto"` in `config.json`.
- `-m` is short for `--model`.

### Changed
- `PreToolUse` hooks for `Bash` also hear what the model types into a running command, with the whole line as `command`.
- A permission question shows more of a change, and the command in it can always be seen in full before you answer.
- An undo saves what it removes before the conversation changes, so that nothing is lost when Gambit is killed meanwhile.
- `usage` and `total_cost_usd` of `gambit -p --output-format json` and `stream-json` are those of the whole run: agents, workflows, teams, searches and summaries are in there. Before, what agents did was left out, so a run with agents looked much cheaper than it was. What the conversation had cost before a run with `-c` or `--resume` is still left out. The amount below a review of a pull request is now the full one, too. (#93)

### Fixed
- A base URL that is not encrypted, or is no address at all, is refused at once. Before, Gambit tried it four times over 14 seconds and more. (#94)
- `http://[::1]`, all of `127.0.0.0/8` and `http://LOCALHOST` count as this computer. (#94)
- What a workflow paid for web searches of its own script was in no book: `/cost` did not show it, and limits did not count it. (#93)
- When a script or a workflow of the model fails, it says how many of its calls ran. Before, calls that were not allowed to begin counted too, so the model was told that something may have changed when nothing had run. (#92)

## [0.28.1] — 2026-12-29

### Security
- A `.env` file in a folder can no longer say where your keys are sent (`OPENROUTER_BASE_URL`, `LMSTUDIO_BASE_URL`) or where your settings are (`GAMBIT_DATA_HOME`). Before, starting Gambit in a folder from somebody else could send your provider key to their server, or run a program of theirs, without a question. Set these variables in your environment instead; Gambit tells you when it ignores one.
- The same goes for `PROJECT_DOC_FALLBACK_FILENAMES`. Before, such a file could have any other file of yours sent to your provider as part of the instructions.
- Nor can it say in which folder Gambit works (`WORKSPACE_ROOT`). Before, that could be your home folder, with everything in it.
- An `AGENTS.md` or `system.prompt.md` that is a link to a file outside of the project is only read when you trust the folder. Before, a repository could have such a link to a private file of yours, which then went to your provider.

## [0.28.0] — 2026-12-29

### Added
- `/swarm` leads as many agents as a task needs. The agent you talk to plans the parts and the interfaces between them, starts specialists that share a task list and write to each other, puts their work together, and has others review and test it. There is no limit to their number; the computer decides how many work at the same time. Before, it only had three agents look around. See [docs/agents.md](docs/agents.md#swarms).
- Teams can grow: with a kind of agent, a fresh one starts for every task that is ready. Tasks can be listed for every file of a pattern, members can add tasks, and a message can go to everyone.
- A team that was cut off when Gambit was closed can go on later. What is done stays done.
- A swarm that loses its provider or reaches a usage limit rests, tries again with one agent, and goes on by itself.
- One call starts an agent for each of up to 1,000 files or other things: ask for something about every file of a folder. You get the finished list as soon as the last agent is done. Before, the model wrote out every assignment, and then checked and repeated every answer, which took longer than the work itself. See [docs/agents.md](docs/agents.md#batches-scripts-and-workflows).
- When a request of a batch gets stuck at a slow host, Gambit sends it a second time and takes the answer that comes first. That is one request in twenty at most.
- `gambit acp` connects to the MCP servers of the editor, so that Gambit can use the tools of T3 Code, for example. They count for that session only and are never saved. See [docs/acp.md](docs/acp.md#mcp-servers).

### Changed
- Teams no longer have a limit of 8 members and 60 tasks.
- Agents run as many commands at the same time as the computer has processor threads. The others wait for their turn.
- 16 agents of a batch work at the same time, or 32 when they only read, instead of 8.
- Long answers of a batch get the room that short ones leave over. Before, each answer of a large batch was cut to the same length.
- The model reads all files it needs in one step, and does small jobs itself instead of handing them to agents.

### Fixed
- A connection to a provider that hung cost up to 12 seconds, and nothing said so. Gambit now gives up on it after 2.5 seconds and opens another one.
- In a batch with more agents than places, an agent could be run a second time after it was done, and cost twice.
- An agent that waited for itself, for the one that started it or for another that waited for it did so for ever. It is told that this cannot work.
- A number that is far too large, such as a time limit the model gave a command, ended Gambit.
- Scripts of the model failed with "the name of a tool is missing" when it named the parts of a call in `call_all`. Both ways work now.
- Editors that set the model right after opening a session, such as T3 Code, no longer get "Unknown model": `gambit acp` offers the models it knows from last time at once.

## [0.27.1] — 2026-12-28

### Added
- `Fastest (nitro)` for models of OpenRouter, in the dialog after `/model`: the host with the most tokens per second, which can cost more.
- Gambit can be installed with Homebrew and Scoop. See [INSTALL.md](INSTALL.md#package-managers).

### Changed
- `gambit update` no longer replaces a program that Homebrew, Scoop or the package manager of a Linux system installed. It says whether there is a new release and how to get it there.

### Fixed
- Gambit often noticed the end of an answer up to 0.1 seconds late, at every step of every agent. The same happened with commands and other work it waits for.
- In WSL, a conversation in a trusted folder began more than half a second late, because Gambit searched all folders of Windows for language servers. It now only looks for those the project has files for.
- A workflow with 1,000 agents has less work to do beside them. When models answer at once, it takes less than half the time.
- Model ids that end in `:nitro`, `:floor`, `:exacto` or `:online` are known as the model they belong to. Conversations with them were shortened far too early, their options could not be set, and editors refused them.

## [0.27.0] — 2026-12-28

### Added
- Language servers: Gambit tells the model about errors right after a change, and gives it a tool to find definitions and uses. It uses the servers that are installed for TypeScript, Python, Go, Rust, C and Blood, and others can be set up. `/lsp` shows them. See [docs/lsp.md](docs/lsp.md).
- `gambit update` takes a pre-release to the next one, until there is a newer full release.
- The installers and `gambit update` give up on a connection that crawls, and go on with a new one.
- Plugins in Lua: a file in `~/.gambit/plugins/` can react to events, give the model tools and add slash commands. `/plugins` lists them. See [docs/plugins.md](docs/plugins.md).
- Plugins can ask the user something in a dialog, with `ask` and `confirm`, and bring themes, with `plugin.theme`. Their commands can also show something without asking the model.
- Plugins can keep things between calls and restarts, with `store`.
- New events for hooks and plugins: `PreModel` and `PostModel` around each request to the model, `PreCompact` and `PostCompact`, `StopFailure` and `SubagentStopFailure`, and `SessionEnd`.
- `PreConnect` and `PostConnect` for MCP servers: refuse a server, give it a fresh token, or hide some of its tools.
- Hooks and plugins can replace the result of a tool or the answer of an agent, choose another model for a request, and stop an agent before it starts.

### Changed
- Gambit is rewritten in [Blood](https://github.com/anomalyco/blood). It is one program of about 13 MB instead of 180, starts faster and needs far less memory with many agents. Conversations, settings, rules and memories of earlier versions go on working.
- Workflow scripts are written in Lua instead of JavaScript.
- `runAgents` takes up to 50 agents and workflows up to 1,000, with at most 64 at work at the same time. By default 8 and 16 work at the same time.
- Images are drawn in coloured blocks only. Sharp ones for terminals with Kitty or Sixel graphics are to come back.
- `gambit update` always downloads the whole program, which is now smaller than the parts were.

### Removed
- JavaScript plugins. Plugins are written in Lua now. Gambit names the ones it finds in its own folders when it starts.
- `Alt+S`; use `/sidebar`. `Tab` no longer shows thinking; set `showThinking` in `config.json`, or press `Ctrl+O`.
- The settings `maxDepth` and `animations`, and the variables `GAMBIT_MAX_DELEGATION_DEPTH`, `GAMBIT_MAX_AGENT_STEPS` (use `--max-steps`), `SLASH_COMMAND_TOOL_CHAR_BUDGET`, `SKILL_CATALOG_CHAR_BUDGET`, `OPENROUTER_REFERRER` and `OPENROUTER_TITLE`.

### Security
- Hooks for the tools of an MCP server also hear of calls through `call-mcp-tool`, which they used to miss.

## 0.8.0 to 0.25.0 — until 2026-12-27

The last versions in TypeScript.

### Security
- `gambit update` refuses to run in a folder whose `.env` file sets `GAMBIT_REPO` or `GAMBIT_BIN_DIR`. A downloaded project could have replaced Gambit that way.
- `schedule` no longer runs shell commands inside a custom command, or a built-in command such as `/permissions` that a custom one is named after, without permission. It asks before it schedules anything, as other tools that start work do.
- Hooks see the command of a loop's check each time, not only the first. When one asks for permission later, the user is asked.

### Added
- `/loop 10m <prompt>` repeats a prompt or command while Gambit is open, and `/loop <prompt>` leaves the timing to the model. With a command in backquotes, such as `gh pr list`, the model only starts when its output changed, so waiting costs nothing. You can also just ask: "remind me at 15:00", "look at the build every 10 minutes". Loops are listed in the sidebar and `Ctrl+B`, and go on when you open their conversation again.
- Built-in skills shipped with Gambit: `gambit` answers questions about Gambit itself, and `gambit-config` inspects and safely changes Gambit's own settings. They work from source and in the compiled binary without files next to it, in every folder. Listings mark them as `(builtin)`; a project or user skill with the same name wins over the built-in one. Their reference files are written under `$GAMBIT_DATA_HOME/builtin-skills/<version>/` (default `~/.gambit`) so `read` can open the paths `activateSkill` prints, and copies from older versions are deleted.
- Built-in `/review` reviews a change with independent `reviewer` agents, proves every finding, has fresh agents try to refute them in parallel (about five findings each, same-file findings together), and sends only what held up to the conversation. Without a target it reviews the branch commits not in the default branch plus uncommitted changes (on the default branch: unpushed commits plus uncommitted); `/review uncommitted`, `<ref>`, `<range>`, a single commit and a path also work, and an ambiguous word says how it was read. Findings are important, minor or existing; only important and security problems are listed unless `/review all`, and `/review fix` fixes confirmed important ones then has a fresh agent check each once (fixed, not fixed with reason, no longer applicable, and what broke). Reviewers read `AGENTS.md` and `REVIEW.md` from the default branch, leave out and name lock files, generated code and binary files, refuse changes over about 8,000 lines with the largest files named, and normal reviews say what they did not look at; `/review deep` uses five reviewers that look further. Duplicate findings merge, reports show at most 20, later reviews skip what was already shown, and files changed in the working tree during the review are named. A message during a review moves it to the background and its result arrives as a report. Git failures, timeouts and cut-off output are shown as errors; usable findings survive failed reviewers, unreadable entries and interruptions, with the review marked incomplete. Answers help, outside-git, unknown-ref and empty-change cases without a model, works in TUI, ACP and `-p`, asks permission once to start, works in Plan mode (fix does not), and a custom `review` command wins. In Git Bash on Windows a rewritten `/command` prompt is restored. The built-in `reviewer` role can read and run commands but not edit files, and is available to `spawnAgent`, workflows and teams.
- Replies end with what is waiting for you and the step Gambit recommends next, with the words that start it. `Tab` puts them in the message field. `"nextSteps": false` in `~/.gambit/config.json` turns this off.
- Agent teams: agents that share a list of tasks, get the next one by themselves and write to each other, for work whose parts depend on each other. Ask for a team or use `/team <goal>`. The sidebar shows the tasks and who does them, and one report comes at the end. A `TaskCompleted` hook can decide when a task counts as done.
- A GitHub Actions workflow that reviews pull requests with `/review` and keeps one comment up to date. Other repositories can call it, see [docs/pull-request-reviews.md](docs/pull-request-reviews.md).
- Hooks: your own commands run before and after tool calls, when you send a message, when Gambit or an agent finishes, and when Gambit needs you. They can block, ask, add notes or send the model back to work. `~/.gambit/hooks.json` holds them, in the format of Claude Code. `/hooks` lists them.
- A chess piece turns in the light behind the start screen, drawn in dots, with stars around it. It pauses while the terminal is not focused. `"animations": false` in `~/.gambit/config.json` keeps it still.
- Tools are loaded on demand: MCP tools beyond about 2,000 tokens, and those for managing servers, are only named in a request. The model gets the rest when it needs a tool, so large servers no longer fill every request. `/context` shows what this saves.
- Agents can use the tools of MCP servers, within the limits of their file and of whoever started them. Explorers stay read-only and get none.
- `/context` shows what fills the context window, the largest items in it, and how to free up room.
- Cost tracking: the footer and sidebar show what a conversation has cost, agents and web searches included. `/cost` breaks it down.
- `/cost limit <amount>` sets a spending limit. When it is reached, everything waits, background agents included, until you decide. `gambit -p --max-cost <usd>` limits one run, and its JSON output says what it cost.
- A todo list for longer work, shown in a new sidebar with the changed files and running jobs. `Alt+S` or `/sidebar` toggles it. Narrow terminals show the current step above the message field.
- `Ctrl+G` or `/diff` looks through the changes of the conversation or everything not committed, in one column or side by side.
- Permission prompts for edits show what would change.
- Images are drawn in the message field and the conversation. `Ctrl+Y` or a click enlarges them.
- Long pastes are inserted at the cursor as one piece. `Ctrl+Y` shows or expands them.
- Files dropped on the terminal are attached or mentioned.
- Code blocks and diffs are coloured in about 25 languages, and code blocks can be copied with a click.
- A start screen for new conversations, and a way back down when you scrolled up.
- `webFetch` loads web pages as text, and `webSearch` searches the web when OpenRouter is connected, with any model. Agents and workflows can use both. Rules such as `WebFetch(docs.python.org)` and `WebSearch` allow or forbid them.
- Models that can use their earlier reasoning keep it from one turn to the next, and more of the conversation comes from the prompt cache. After a restart, a rewind, compaction or a change of model it starts afresh.
- Claude 4 to 4.5 think between tool calls when an effort is set, as newer models already do.
- `Esc Esc` also takes back the files Gambit changed since that message, and `/redo` returns them. Files that changed since otherwise are left alone.
- Permission rules: allow, ask about or forbid commands, files, MCP tools and agents, in every mode. Press `A` at a prompt to always allow something, or use `/permissions`.
- Type to an agent directly in its `Ctrl+B` view, while it works or to have it continue.
- A message that arrives while the model is only thinking is taken in right away instead of after the thought.
- Messages no longer wait for commands or workflows either: they move to the background, also for agents and for commands typed with `!`.
- Background commands report how they ended, and results are shown as one line (`Ctrl+O` for all of it).
- Send more work while Gambit waits for an agent: the agent moves to the background and your message is read right away. The agent sees which jobs are running with each message and tells you what is left when one finishes.
- The agent knows the local time, the permission mode and which model it runs on, and is told what changed in the repository since its last turn.
- `gambit --agent <name>` runs the conversation as an agent, with its instructions, tools, model and limits.
- `@name` in a message delegates to that agent. The `@` picker lists agents next to files.
- `sendMessage` steers a working agent, or continues a finished, failed or cancelled one with everything it already knows, also after a restart.
- Background agents report their results. An idle conversation continues by itself when one arrives.
- Custom agents: markdown files in `.gambit/agents/` or `~/.gambit/agents/` that set an agent's instructions, tools, model, effort, turn limit, skills and isolation. Files in `.claude/agents/` work too. `/agents` lists them.
- An agent stopped by its turn limit says so in its result.
- Gambit asks whether you trust a repository the first time you open it. `--trust` does the same for one `-p` run.
- Agents started with `isolation: "worktree"` get their own git worktree. In workflows the option existed but did nothing.
- `/compact <focus>`, and `compactionModel` in `config.json` to choose the model that writes summaries.
- The agent is told its working directory, platform, date and git state.
- `/memory` lists saved memories and `/memory forget <name>` removes one; the agent can do the same with `deleteMemory`.
- Background task overlay (`Ctrl+B`) redesigned as an "Activity" panel: framed popup, live status counters, `all/running/done/failed` filter tabs, `/` search, ruled group headers with counts, animated running spinners, and inline workflow progress bars.
- Task actions from the overlay: `x` cancels the selected in-flight task, `c` copies its output path, `o` expands the output tail, and `←/→` moves focus between the list and detail panes.
- `mutedFg` theme token for secondary data text in every palette.
- Render tests for the task overlay and unit tests for the new task activity view model.
- Windows PowerShell installer (`install.ps1`) with release download, SHA256 verification, PATH updates, local binary installs, and `gambit update` support.
- Windows release artifacts for `windows-x64`.
- ACP v1 stdio server, available through `gambit acp`, for Zed and other ACP clients.
- ACP session create, list, resume, close, prompt, and cancellation handling backed by Gambit's persisted conversations.
- ACP text, resource, resource-link, and image prompt content with streamed assistant messages and tool-call lifecycle updates.
- ACP client permission requests for permission-gated Gambit tools.
- Native ACP session selectors for model, permission mode, and reasoning effort, including live provider model discovery and persisted model selection.
- ACP slash-command discovery for all built-in commands and project/user commands from `.gambit/commands`, plus local handling for `/model`, `/help`, context reset, and headless-compatible commands.
- Zed custom-agent setup and ACP capability/limitation documentation in `docs/acp.md`.
- MCP specification revision 2026-07-28 support, implemented on `@modelcontextprotocol/client` 2.6.0: automatic protocol-era negotiation via `server/discover`, the stateless per-request `_meta` envelope and `resultType`, `subscriptions/listen`, and automatic fallback to the legacy 2025-era `initialize` handshake for older servers.
- MCP Tasks extension (`io.modelcontextprotocol/tasks`, Beta): servers can answer a long-running `tools/call` with a task handle, and Gambit polls `tasks/get` at the server's `pollIntervalMs`, returns the completed result, surfaces failed or cancelled tasks as errors, and cancels the task on abort.
- MCP list-change subscriptions for tools, prompts, and resources so `list_changed` notifications refresh the discovery cache without reconnecting.
- MCP prompt and resource-template tools: `list-mcp-prompts`, `get-mcp-prompt`, and `list-mcp-resource-templates`.
- `add-mcp-server` accepts `cwd` for stdio servers and `headers` for streamable-http servers (stored as `auth.customHeaders`); `list-mcp-servers` displays `cwd`.
- Permission gates for `call-mcp-tool`, `read-mcp-resource`, `get-mcp-prompt`, and `toggle-mcp-server`.
- `docs/mcp.md` covering protocol coverage, configuration, and unsupported features.

### Changed
- `gambit update` shows a progress bar and downloads only what changed, usually about 10 MB instead of 180. When the connection drops or stalls it goes on where it was. On Windows it no longer continues in a hidden window after Gambit exits, and says so when it fails. The install scripts show the progress too and download half as much.
- Long sessions stay fast and small. Only the messages near the part in view are built, so memory, opening a conversation, typing, answers and `Ctrl+O` no longer depend on how long the conversation is. Finished parts of an answer are not drawn again while it goes on.
- The list of tasks no longer grows forever, which slowed down every command and agent. Old finished tasks move to `~/.gambit/tasks/archive.jsonl` and are still found by id.
- Remembered versions of edited files are compressed, and an edit only compares the file it changed.
- Edits report only the changed lines with a little around them, to you and to the model. Before, every edit repeated the whole file: about 25,000 tokens for one line in a file of 3,000.
- Tables use OpenTUI's own table, keep bold, code and links in cells, and become a list when they have too many columns for the width.
- Long messages of yours are folded, and attached files show as their names.
- OpenTUI 0.9.19.
- `gambit -p` waits for background agents and continues with their results. It used to exit and stop them.
- A workflow that asks for an agent `role` that does not exist fails instead of using the default agent.
- Project plugins and legacy `.gambit` data are ignored until the folder is trusted, and untrusted folders start in Normal mode instead of Auto.
- `--permission-mode acceptEdits` allows file edits and read-only commands only. It used to allow everything; use `Auto-accept` for that.
- `allowed-tools` in skills and slash commands is enforced for the turn, including command rules such as `Bash(git add:*)`.
- Compaction uses the model to write the summary, always gets below the limit, and also runs during long turns and in subagents.
- The context meter includes the system prompt and tool definitions.
- Saved memories are always part of the agent's instructions, in every session and for subagents. Before, a memory was only recalled when your message shared words with it, three at a time.
- `project` and `reference` memories apply only in the repository they were saved in. Ones saved by earlier versions keep applying everywhere until they are saved again.
- `GAMBIT_DATA_HOME` now also covers `config.json` and user skills, slash commands, prompt templates and plugins. If you set it, move those files from `~/.gambit` to the new directory.
- `command.execute.after` runs when the command's model turn has ended and can no longer rewrite the prompt.
- Tools that declare neither `readOnly` nor a permission request ask for approval instead of running unchecked.
- `patchFile` approval prompts list every file the patch touches.
- Default and worker subagents can activate skills.
- MCP tool results prefer `structuredContent` over the mirrored text block when present, and the SDK validates it against the tool's `outputSchema`.
- MCP tool annotations (`title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) are surfaced by `list-mcp-tools`, used for display-name precedence (`annotations.title` > `title` > `name`), and passed to the permission layer as untrusted metadata only.
- `list-mcp-tools` output now includes `title`, `outputSchema`, and `annotations`; `list-mcp-resources` includes `title` and `annotations`; `read-mcp-resource` binary output includes `mimeType`.
- MCP requests forward the tool-execution `AbortSignal`, so aborting cancels in-flight list, call, and read requests; aborting a task poll sends a cooperative `tasks/cancel`.
- The MCP client now resolves its config path from `GAMBIT_DATA_HOME`, so tests and custom data homes no longer read the real `~/.gambit/mcp-servers.json`.
- Context usage in the footer is derived from a per-message token cache and the model's context length is looked up only when the model changes, instead of re-stringifying every tool result and resolving a lookup on each streaming flush.
- The `@` file-mention scan reads file types from the directory listing instead of issuing a separate stat per entry, roughly 40% faster on large trees.
- Added `bench/render-streaming.tsx` to measure per-flush render cost of the conversation panel, and extended `bench/performance-hotpaths.ts` with the token-estimate and workspace-scan workloads.
- Task rows in the overlay use laid-out columns (status glyph, kind, title, right-aligned elapsed) instead of a single padded string, and transcript entries render with a coloured glyph gutter rather than `tool start …` prose prefixes.
- `selectedBg` in the Gambit Dark palette lightened from `#1a1a1a` to `#241E22` so selection is visible against the `#131313` background.
- The active/recent task split is shared between the footer panel and the overlay so their row order cannot drift.
- Shared Gambit's model catalog loading between the interactive picker and ACP sessions.
- Runtime bootstrap and tool execution now accept ACP-scoped workspace, cancellation, permission, and disabled-tool configuration.

### Fixed
- The status and output of an archived task can be read again. In a conversation with more than 300 finished commands, v0.24.0 answered "Task not found".
- A team member can complete a free task meant for it without claiming it first; everything that forbids claiming still forbids completing.
- A team member can only give back a task it holds, and the lead can give back any. Before, a member could give back a free task it never claimed.
- Completing a free team task claims it before the `TaskCompleted` hook runs, so another member cannot take it meanwhile; if the hook refuses, the member keeps the task.
- `UserPromptSubmit` hooks get the hidden text sent with a message as `hidden_context`: `/team`'s instruction and mentioned files, a `/skill`'s content, and the note about agents a message mentions. A message typed while Gambit works is checked as it will be sent.
- `gambit -p` without a model tells you to choose one with `/model`, not `:model`.
- `patchFile` accepts a unified diff wrapped in leftover `*** Begin Patch` and `*** End Patch` markers, while still refusing broken lines and apply_patch file operations.
- The sidebar shows just the member name for a running team job, since the team name is already above it.
- Next-step suggestions stay off while background agents, teams or workflows run, and a shell command left running all day no longer turns them off.
- The next-steps prompt no longer says the message field offers a step at once while agents, teams or workflows run.
- Replies no longer start a step just because they offered it, also on a turn that starts because a background job reported.
- `/team <goal>` shows what you typed while the model gets the team instruction.
- `startTeam` asks the lead to put what it already found out into the goal, so members do not look for the same things again.
- The output of commands such as `/help` was sent to the model with every later message.
- Pasted text went to the end of the message instead of to the cursor.
- `@` and `/` completion and image labels landed in the wrong place after emoji and other wide characters.
- Tables lost their alignment with wide characters.
- Flowcharts ignored `subgraph`, cut labels to a few letters and drew links over each other. Groups are now framed, labels wrap, and every link finds its own way around the boxes, in a colour per source.
- Edits showed only the first of several changes.
- Checkboxes in task lists were drawn twice.
- Interruptions and warnings were labelled as errors.
- Rewinding keeps the results of earlier tool calls. The model used to lose them, and long conversations could not be rewound at all.
- `/commands`, `!commands` and `# memories` typed while Gambit works are run once the turn ends. They used to be sent to the model as text. Files mentioned with `@` in such messages are attached.
- `Ctrl+C` once interrupts a turn or clears a draft again instead of closing Gambit.
- Quitting ends right away and stops background jobs. It used to wait for them with the screen already closed.
- Opening a second Gambit no longer cancels the first one's running tasks or shows its approval prompts.
- `gambit -c` and the session picker no longer offer conversations from other projects. Older conversations, whose project is unknown, are still listed in the picker.
- Reasoning effort is sent to directly connected Anthropic, Z.AI and LM Studio models.
- The system prompt no longer describes a sandbox and escalation parameters that do not exist.
- Memory files can be read by the agent, hand-written ones are recognised without frontmatter, names in any script work, and same-named memories from different projects no longer overwrite each other.
- `gambit -p` no longer hangs when the model calls `askUserQuestion`; the tool is not offered in headless runs.
- `edit` with `replaceAll`, slash-command arguments, and prompt-template arguments are inserted literally; `$&`, `$1` and similar were expanded.
- Oversized shell and search output tells the model it was truncated instead of reporting a handful of missing characters.
- `patchFile` applies all of a patch or none of it, refuses to move a file onto an existing one, and survives case-only renames on Windows and macOS.
- A plugin that fails to load is reported in the TUI, headless and ACP; a hook that throws no longer hides the real tool error.
- `/compact` and automatic compaction use the model's context window for direct providers, not a fixed 80k tokens.
- `/swarm` starts explorers when sent through ACP.
- `#` memory notes that begin with the same words no longer overwrite each other, and notes without latin characters can be saved.
- Conversation, task and permission files survive brief file locks on Windows and keep their permissions and symlinks when rewritten.
- Diagnostics no longer write to stdout, which ACP and `stream-json` use for protocol messages.
- The TUI now runs React's production build. `bun run` leaves `NODE_ENV` unset and `bun build --compile` inlined `development`, so the npm launcher, `bun run src/gambit.tsx`, and released binaries were all rendering with React's development build. The CLI entry defaults `NODE_ENV` to `production` at startup and the compile script, Makefile, and release workflow set it at build time.
- ACP cancellation now aborts active model turns and reports the protocol `cancelled` stop reason.
- ACP model and slash-command capabilities are published after new and resumed session setup so clients such as Zed can render their native selectors and command menus.

## [0.7.0] — 2026-05-30

### Added
- Productionized repository for open-source distribution: added `Makefile`, `CONTRIBUTING.md`, `CHANGELOG.md`, and build scripts.
- JSDoc comments and module-level documentation across core source files.
- `make install` and `make compile` targets for compiling and installing a native binary locally.
- `bun link` / `make link-local` workflow for global development installs.
- Extensionless `install` script for `curl .../install | bash` installs, with version pinning, local binary installs, checksum verification, custom install directories, and optional PATH updates.

### Changed
- Reworked installation docs around GitHub Release binaries and source checkout workflows.
- Replaced stale `setup.*` scripts with Bun-based source checkout bootstrap scripts.
- Added React type declarations to make strict TypeScript checks pass in clean CI installs.

### Removed
- Removed leftover Claude Code / local alias behavior from Windows and setup scripts.

## [0.6.0] — 2025-05-17

### Added
- Real-time reasoning display in the REPL before tool calls when `showReasoning` is enabled.
- `patchFile` robustness fixes: empty-base file creation, trailing-whitespace tolerance, improved error messages.
- `flushReasoning()` in `AgentRunner` so thinking traces appear in background tasks.
- Stream-logger integration across `AgentRunner` and `ConversationRunner` for richer telemetry.

### Changed
- Tool call log format in REPL changed from `"Tool · toolName · status · summary"` to `"Tool: toolName [status] summary"` for better readability.

### Fixed
- Hunk header regex in `src/lib/diff.ts` now correctly parses `@@ -1 +1 @@` (the comma is required for optional line counts).
- `normalizeLines()` handles empty source text without producing phantom newlines.

## [0.5.0] — 2025-05-10

### Added
- Agent Skills with progressive disclosure (`activateSkill` tool, skill catalog budget, `SKILL.md` frontmatter support).
- MCP client support: `stdio` and `streamable-http` transports, server management overlays, and tool/resource discovery.
- Headless mode with `--prompt`, `--output-format`, and `--events` flags for CI/scripting usage.
- Plan mode (`EnterPlanMode` / `ExitPlanMode` tools) with user approval workflow.
- Permission engine with Normal, Plan, Auto-accept, and acceptEdits modes.
- Background tasks panel (`Ctrl+B`) with live progress summaries.
- Conversation compaction based on model-specific context windows.
- `install.sh` remote installer with platform detection, musl/Rosetta support, and SHA256 verification.

### Changed
- Default model switched to `codex/gpt-5.1-codex`.
- Improved permission dialog UX with explanation toggle (`Ctrl+E`).

## [0.4.0] — 2025-04-28

### Added
- Conversation forking (`:fork`) and tree visualization (`:tree`).
- Slash command system with user and project scopes.
- Plugin hooks (`tool.execute.before`, `command.execute.before`, etc.) loaded from `.gambit/plugins/`.
- Memory persistence (`writeMemory`, `MemoryStore`) with typed markdown records.
- Task runtime with shell and agent delegation (`spawnAgent`).

## [0.3.0] — 2025-04-15

### Added
- Model picker overlay with reasoning-effort selection.
- Session picker (`:resume`) with filtering and latest-conversation continuation (`-c`).
- Keyboard shortcuts: scroll, vim navigation, transcript mode, prompt stashing.
- OpenRouter provider integration via Vercel AI SDK.

## [0.2.0] — 2025-04-01

### Added
- Built-in tools: `readFile`, `writeFile`, `patchFile`, `executeShell`, `askUserQuestion`.
- Interactive REPL with message history and tool call rendering.
- `.gambit/` runtime directory for conversations, tasks, and memory.

## [0.1.0] — 2025-03-20

### Added
- Initial project scaffold with Bun, TypeScript, React, and OpenTUI.
- Basic conversation loop with `streamText` from `ai` SDK.
- Simple permission prompt and file I/O tools.
