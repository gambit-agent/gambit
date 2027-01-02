# Using Gambit

The terminal UI from day to day. New here? Start `gambit` in your project, type `/connect` to add a [provider](configuration.md#providers), `/model` to pick a model, and say what you want done. Other topics have guides of their own; the [README](../README.md#guides) lists them.

## Start

```bash
gambit                       # new conversation
gambit -c                    # continue this project's last conversation
gambit -r                    # pick a conversation to resume
gambit -r <conversation-id>  # resume a specific conversation
gambit --agent <name>        # run the conversation as an agent
```

![The list of saved conversations, newest first](images/resume.png)

`gambit -r` and `/resume` show this list. Type to search it. From three letters on, that also finds what you, Gambit and its agents said: conversations in which one message has all the words come below those with a fitting title, with the sentence that was found. Thinking, the output of tools and attached files are not searched.

![Two conversations in which "whole cents" was said, each with the sentence](images/resume-search.png)

Other entry points: `gambit acp` serves [ACP](acp.md) over stdio, `gambit install [--install-dir PATH] [--no-modify-path]` copies the running binary into the user bin directory, `gambit trace` shows [what was sent to the model](#what-was-sent-to-the-model), and `gambit update [latest|VERSION]` updates from GitHub Releases. If you have Gambit from Homebrew or Scoop, it tells you how to [update it there](../INSTALL.md#package-managers).

## Commands

Type `/` for the list.

![The start screen with the list of commands](images/commands.png)

| Command | What it does |
|---|---|
| **Conversation** | |
| `/clear` (`/reset`, `/new`) | Start a new conversation |
| `/resume` | Open a saved conversation |
| `/rename [title]` | [Give the conversation a title](#titles-recaps-and-exports), or show it |
| `/recap` | [Show where the conversation stands](#titles-recaps-and-exports) |
| `/export [full] [file]` | [Write the conversation to a Markdown file](#titles-recaps-and-exports) |
| `/side <question>`, `/btw <question>` | [Ask beside the conversation](#side-conversations). `/side` alone opens the last one |
| `/fork`, `/tree` | Copy the conversation into a new one; show which came from which |
| `/redo` | Bring back what `Esc Esc` just [undid](#undo), files included |
| `/compact [what matters]`, `/context` | [Summarize older messages now](#long-conversations); [show what fills the model's window](#context) |
| `/diff` | Look through what has changed (`Ctrl+G`) |
| **Work** | |
| `/goal <goal>` | Work until it is reached. `/goal set <goal>` only keeps it in mind, `/goal run` goes on with it, `/goal clear` drops it, `/goal` shows it |
| `/review` | [Have a change checked](review.md) |
| `/team`, `/workflow`, `/swarm` | [Have several agents work](agents.md) |
| `/loop` | [Repeat a prompt](#loops) |
| `/skill <name> [task]` | Use a [skill](skills.md) |
| `/tasks` | Show agents and commands (`Ctrl+B`) |
| **What Gambit may do** | |
| `/mode [mode]` | Change the [permission mode](permissions.md) |
| `/permissions` | Show the [permission rules](permissions.md#rules) that apply, or change them |
| `/auto-review [on\|off]`, `/approve` | [Have a model judge calls](permissions.md#auto-review) before you are asked; allow the one it denied last |
| `/sandbox` | Show whether commands run in a [sandbox](sandbox.md) |
| **Setup** | |
| `/settings [name] [value]` | [Everything you can choose](configuration.md#settings), with a model for each kind of agent |
| `/connect [provider]`, `/model [id]`, `/themes` | Choose a [provider](configuration.md#providers), a [model](configuration.md#choosing-a-model) and how hard it thinks, the [colours](themes.md) |
| `/cost`, `/cost limit` | Show what the conversation cost, or [set a limit](#costs) |
| `/memory`, `/memory forget <name>` | Show saved [memories](#memory), or forget one |
| `/import [setup\|memory\|chats]` | [Bring your things from Claude Code](import.md). Shows a list and asks first |
| `/mcp`, `/mcp login <name>`, `/mcp logout <name>` | Show the [MCP servers](mcp.md); [sign in](mcp.md#signing-in) to one, and out again |
| `/agents`, `/hooks`, `/plugins`, `/lsp` | Show the [agents](agents.md#custom-agents), [hooks](hooks.md), [plugins](plugins.md) and [language servers](lsp.md) that are set up |
| `/sidebar` | Show or hide the sidebar |
| `/help`, `/quit` | Show commands and keys; exit |

Many of these also work [without the terminal UI](headless.md#commands) and [in editors](acp.md#slash-commands).

### Your own commands

A Markdown file in `~/.gambit/commands/`, or in `.gambit/commands/` of a project, is a command. This one, saved as `security.md`, is `/security`; `git/commit.md` in a subfolder is `/git/commit`:

```markdown
---
description: Look for security problems in the current change
argument-hint: "[path]"
allowed-tools: Read, Grep, Bash(git diff:*)
---
Changed files: !`git diff --name-only`

Check $1 for security problems. $ARGUMENTS
```

- `$ARGUMENTS` is everything typed after the command, `$1` and `$2` are single words.
- `` !`command` `` puts the output of a shell command there. It runs without a question when you start the command.
- `allowed-tools` limits the turn to those tools, including anything it delegates. Gambit's and Claude Code's names both work. `Bash(git add:*)` allows one command starting with `git add`, without pipes, redirects or chaining.
- The model can start your commands, too, unless the header says `disable-model-invocation: true`.

A **prompt template** is a Markdown file in `~/.gambit/prompts/` or `.gambit/prompts/`. A message that starts with `@name` uses it. `{{ARGUMENTS}}`, `{{1}}` and `{{issue}}` (from `issue=12`) are filled in.

## In the message field

| Typed | Effect |
|---|---|
| `@path/to/file` | Attach a file: up to 8, 24 KB each. Quote names with spaces: `@"my notes.txt"` |
| `@reviewer check the parser` | Have an [agent](agents.md#custom-agents) do it |
| `!npm test` | Run a command yourself. The model sees it and its output. Neither rules nor the sandbox apply |
| `# Write commits in Spanish` | Save a [memory](#memory) |

![Files that fit what was typed after the @](images/mention.png)

## Keys

| Key | Action |
|---|---|
| `Enter` / `Ctrl+J` | Send / new line. `Enter` with `Shift`, `Alt` or `Ctrl` is a new line where the terminal tells them apart |
| `Esc` | Stop the turn |
| `Esc Esc` | Undo the last message; with a draft, clear the draft |
| `Ctrl+C` | Stop the turn; twice to exit |
| `Shift+Tab` | Next permission mode: Auto, Normal, Plan. `/mode` also has Accept edits |
| `Tab` or `Right` | Take the suggested next step into an empty composer |
| `Up` / `Down` | Move in a message of several rows; then earlier prompts, also of earlier sessions |
| `Ctrl+R` | Search earlier prompts |
| `Ctrl+S` | Set the draft aside, and bring it back |
| `Ctrl+V` / `Alt+V` | Attach an image from the clipboard |
| `Ctrl+Y` | Look at attached images and long pastes |
| `Ctrl+O` | Show or fold what tools did |
| `Ctrl+B` | Activity: agents, commands, loops |
| `Ctrl+G` | Changes |
| `Ctrl+N` | Install the newer release that the notice in the top right corner is about, also after it went away. `Esc` skips that release while the notice is there |
| `Ctrl+T` | In a [side conversation](#side-conversations): put its last answer into the composer |
| `PageUp` / `PageDown`, wheel, `Ctrl+Home` / `Ctrl+End` | Scroll. Over a message that is not all in sight, the wheel scrolls that |
| Drag | Copy text |

- **Permission question:** `Y` allows, `A` always allows (when it is offered), `N` or `Esc` denies. When a command is too long for the screen, scroll to its end first (`Down`, `PageDown`, `End`): only then `Y` and `A` work.
- **Activity:** arrows or `j`/`k` move, `Enter` opens an agent's conversation, where a message goes to that agent and `Esc` leads back; `f` filters, `/` searches, `o` widens the output, `c` copies it, `x` stops the task.
- **Changes:** `Left`/`Right` change the file, `s` shows both sides next to each other, `g` switches to everything not committed, `Shift+Left`/`Shift+Right` move sideways.
- **Questions of the model:** arrows move, numbers pick, `Ctrl+Space` ticks several, `Tab`/`Shift+Tab` go to the next or previous question, `?` helps.

## What you see

![A conversation with two edits. The sidebar shows the todo list, the changed files and the cost](images/conversation.png)

- **Sidebar.** On terminals of at least 112 columns, the right side shows the todo list of the current work, the files Gambit changed and what runs in the background. `/sidebar` hides and shows it. Narrower terminals show the current step above the message field.
- **Changes.** `Ctrl+G` or `/diff` opens a full-screen view of every file changed in this conversation. `G` in there switches to everything that is not committed, `S` to two versions side by side. When Gambit asks before an edit, the prompt shows what would change.

  ![The view of all changes, with one file open](images/changes.png)

  ![The same change with both versions side by side](images/changes-side-by-side.png)
- **New releases.** A notice in the top right corner says when there is one, for a few seconds or until you type. `Ctrl+N` installs it. See [Update](../INSTALL.md#update).

- **Long messages.** The message field grows to eight rows, or to a third of a terminal with fewer than 24 rows, and then scrolls, with the cursor or with the wheel over it. Its border says how many rows are out of sight.

  ![A message of 14 rows. The border says that three are above and three below](images/long-message.png)
- **Pasting.** Long text appears as `[Pasted text #1 +120 lines]` where the cursor is. It moves and deletes as one piece. `Ctrl+Y` shows what is in it.
- **Files.** A file of the project that you drop on the terminal is mentioned with `@`, an image is attached. See [Images](#images).
- **Copying.** Drag over text to copy it. Over SSH the terminal puts it on the clipboard of your own computer, if it allows that (OSC 52).
- **Notifications.** While the window of your terminal is not in front, Gambit calls you when it asks something, and when work of 10 seconds or more is done or has failed. A [loop](#loops) only calls when it fails. The notification names the folder, but no command or question. It needs a terminal that tells whether it is in front. In tmux, set `focus-events on` and use `/settings notifications bell`. `/settings notifications off` ends the calls. When you have a [hook](hooks.md#events) for `Notification`, Gambit leaves to it what it is for.
- **Status for the terminal.** Terminals that know OSC 7501 can show in a tab or a list of panes whether Gambit is idle, at work, waiting for you, done or stopped with an error. They are told nothing else.
- **Questions.** When a decision is yours, Gambit asks. Pick an answer, add to it, or write your own.

  ![A question with three answers and a preview of the first](images/question.png)

## Several jobs at once

You can send something at any time and get an answer right away, whatever is going on. If Gambit is waiting for an agent, a command or a workflow when you write, the wait ends, the work goes on in the background, and Gambit reads your message. Independent work becomes its own job, and a change to a running job is passed on to the agent doing it. That agent hears it right away as well, even while it waits for a command. The same goes for `/goal`, `/swarm`, workflows, and commands you type with `!`.

Some things have to wait for the end of the turn: images, `!command`, `# memory`, and commands that begin work of their own, such as `/review` or `/compact`. Gambit then says so, and `Esc` stops the turn. Others work at any time, such as `/cost`, `/diff`, `/side`, `/mode` and `/permissions`. A few, such as `/import` and `/hooks`, answer as soon as the turn has ended.

**A command that takes longer than 2 minutes goes on in the background**, and Gambit works on with what it has printed so far. The model can wait longer for a command, up to 10 minutes. Commands in scripts and those you type with `!` stop after 10 minutes instead, and a script waits for tasks until they end.

Long commands such as test runs, builds and servers can also start in the background right away. When a job ends, a line such as `✓ npm test finished` appears and Gambit tells you what came out of it and what is still running. `Ctrl+O` shows the full result. If the conversation is idle, Gambit continues by itself, which uses your model.

With each message Gambit sees which jobs are running, for how long and what they did last, so you can ask how things are going. `Ctrl+B` shows the same live, and `x` there cancels a job. `Ctrl+C` stops only what Gambit itself is doing. Quitting stops the jobs as well; Gambit says so before you confirm.

The model reads your message before its next step. In editors using ACP, a message has to wait until the turn ends. With `-p`, the run ends with the last turn: Gambit waits for background agents, but not for background commands. When a command that took too long still runs at the end, the model is told once, so that it can wait for the result.

## Side conversations

`/side <question>`, or `/btw <question>`, asks something beside the conversation, also while Gambit works:

```
/side what does the word "idempotent" mean in that plan?
/btw which file has the database settings?
```

The answer comes in a view of its own, marked `SIDE`. It knows the conversation up to that moment, and the main work goes on.

![A question and its answer in the side view, while the main work goes on](images/side.png)

- **Ask more** by writing in that view. `Esc` closes it and stops an answer that is still being written, never the main work. `/side` alone opens the last one again.
- **It only looks.** It can read and search files, ask language servers, and use the web, under your usual rules. It cannot change files, run commands or start agents, in any mode.
- **Nothing of it enters the conversation.** `Ctrl+T` puts its last answer into the composer, if you want to use it there.
- **It is not saved.** It is gone when you close Gambit, open or start another conversation, or undo a message.
- **It costs like any question.** The cost counts toward this conversation and its limit, with a line of its own in `/cost`.
- It needs the terminal UI. With `gambit -p` and in editors, `/side` only says so.
- Hooks around tools, requests, summaries and connections run for it as well. Those about the end of the work, such as `Stop`, do not.

## Titles, recaps and exports

- **`/rename Fix the login page`** gives the conversation a title, which `/resume` and the top line show. `/rename` alone shows the title. Without one, the first words you wrote stand for it. During a turn, the title changes when the turn ends.
- **`/recap`** tells you what was asked, what is done and what is still open, for example when you come back after a break. It is one request to the model, and nothing of it is kept in the conversation.

  ![A recap below the conversation: what was asked, done and left open](images/recap.png)

- **`/export`** writes the conversation to a Markdown file, with the calls of tools in one line each and the changed files as diffs.

| Example | Writes |
|---|---|
| `/export` | A file in the project folder, named after the title and the day |
| `/export notes/login.md` | This file. A path outside the project works, too |
| `/export full ~/login.md` | Also thinking and the output of tools |

It never replaces a file. **Look through it before you share it**: what Gambit has read is in there. Keys that it knows are [hidden](permissions.md#hidden-keys), but there can be other secrets.

## Undo

`Esc Esc` takes the conversation back to before your last message, along with the files Gambit changed because of it. Press it again to go back further. It works after a restart, too. `/redo` right afterwards brings everything back, files included.

- Agents and commands started since that message are stopped, and what those agents edited is undone. A job you started earlier keeps running and keeps its edits. `/redo` does not restart stopped jobs.
- A file is left as it is when it changed since by you, a command or another program, or when an earlier job changed it too. Gambit lists those files.
- Only edits made with Gambit's own file tools are undone. What shell commands did, such as installing packages, moving files or committing, stays. So does the work of agents in their own worktree, which was never in your folder.

## Loops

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

## Context

![What fills the window: instructions, project docs, tools, messages, replies and tool results](images/context.png)

`/context` shows what fills the context window: instructions, project docs, memory, tools, your messages and attached files, replies and tool results. Below that are the largest single items and tool definitions, and what would free up room. Sizes are estimates; after a request, the provider's own count is shown as well. It also says how large the window is and who says so, from when on older messages are summarized, and what a [small window](#small-windows) has no room for. All of it is sent with every request, so a smaller context also costs less.

## Small windows

Models on your own computer often have a small window. With less than 40,000 tokens, a conversation begins with less, so that there is room for the work:

- **Tools:** only those that read, write, edit and search files and run commands. The model loads others when it needs them, also skills and the tools of MCP servers.
- **Large groups of tools**, such as those for agents, are not offered to the model. A command such as `/team` still loads them, and Gambit says how much of the window they take. A group that would take more than 15% of the window cannot be loaded. The command then goes on without it, and Gambit says so.
- **Instructions:** only the most important rules. Of a long `AGENTS.md` and of many memories, the model gets the beginning and the headings or names of the rest, and is told where to read all of it. So put what matters most first.

With 40,000 to 128,000 tokens, a conversation begins as usual. Only when that takes more than a fifth of the window is something shortened or left out, such as a long `AGENTS.md`.

With less than 128,000 tokens, results are shorter, too: one takes at most about a tenth of the window, and all of one step about a quarter. A search says how many hits there are, and the model can read the rest from a file.

`/context` lists what was left out. When there is no room to work at all, Gambit sends nothing and says how large the window has to be. [Settings](configuration.md#settings) has how to set the window by hand.

## Long conversations

When a conversation fills 85% of the model's context window, Gambit replaces the older part with a summary written by the model. It keeps your requests and your answers to questions in your own words, along with active skills, the files it changed and read last, the todo list, the plan and running tasks. This also happens in the middle of a long turn and inside subagents. `/compact` does it right away, and `/compact <focus>` says what to concentrate on.

`/settings compactAt 180k`, or a share such as `70%`, summarizes [earlier](configuration.md#settings). That costs less, but less is kept word for word. Set `"compactionModel": "<model-id>"` in `~/.gambit/config.json` to have a cheaper model write the summaries.

When the model still turns a request down as too long, Gambit summarizes and asks again, up to three times in a row. Until you close Gambit, it remembers that this model takes in less. When your own message is too long, its middle is left out, and Gambit says so.

When the summary cannot be written, for example because the provider cannot be reached, the conversation stays as it is. Gambit goes on while there is room. Otherwise the turn ends and says why, and you can send a message later to try again.

## Costs

![What the conversation has cost, with requests, tokens and the share from the cache](images/cost.png)

The footer, or the sidebar when it is open, shows what the conversation has cost: every request of the conversation and its agents, side conversations, web searches, summaries, recaps and [auto-review](permissions.md#auto-review). `/cost` breaks it down by purpose, agent and model, with the totals of today and the last 30 days.

With OpenRouter, these are the amounts it charged. For Anthropic, OpenAI and Amazon Bedrock, Gambit works them out from the list prices in OpenRouter's public model catalog and marks them with `~`; discounts and taxes are not in there. For a [custom provider](configuration.md#custom-provider) they are what the server reports, or else worked out from its own list; both have a `~`, because Gambit does not tell them apart. Requests without a known price are not in the total and do not count for a limit; `/cost` says how many there are, and counts those of a custom provider's free models among them. Requests you interrupt are estimated as well. ChatGPT Plus/Pro, Z.AI Coding Plan, LM Studio and Ollama count as $0.00.

| Command | Does |
|---|---|
| `/cost limit 5` | Ask before going on once this conversation has cost $5 |
| `/cost limit 5 everywhere` | The same for every conversation without a limit of its own |
| `/cost limit off`, `/cost limit off everywhere` | Lift the limit |

At the limit, everything waits before its next request, background agents included, until you raise it or stop. A request that is already on its way is finished, so the final amount can be a little higher. `gambit -p` has nobody to ask and stops; `--max-cost 0.50` limits a single run, and the JSON output has `total_cost_usd`. Refused or incomplete answers count when the provider reports usage.

## What was sent to the model

`gambit trace` makes a page about a conversation and opens it in the browser: each request with its messages, what changed since the one before, what came from the provider's cache, how long it took and what it cost.

![The page of a recorded conversation: its steps on the left, and the prompt of the last one on the right](images/trace.png)

| Command | Shows |
|---|---|
| `gambit trace` | The newest conversation of this project |
| `gambit trace <conversation-id>` | This conversation |
| `gambit trace --list` | The last 20 conversations of this project, as text with their ids, requests and costs |
| `gambit trace --project`, `--all` | What all conversations of this project, or of all projects, cost |

- **Recording.** Every conversation can be shown as far as it is saved: messages, calls, results, tokens and costs. The system prompt, the tools and the exact requests are only there when they were recorded. `/settings trace on` records from the next message on, and the status line then shows `recording`. `GAMBIT_TRACE=1` in your environment does it for one run. Of side conversations, only the numbers are recorded.
- **Options.** `-o FILE` writes the page to another file, and `--no-open` does not open it. `--saved` leaves out what was recorded. Of a very large conversation, the page has only the beginning of the longest texts; `--whole` leaves nothing out.
- **Look at the page before you pass it on.** It holds the whole conversation, with what was read in files. The [keys that Gambit knows](permissions.md#hidden-keys) are left out, and what looks like a key of a well-known service, but not every secret can be known.

The page is one file that loads nothing and sends nothing. Recordings and pages are kept in the [folder of the conversation](configuration.md#files).

## Images

**Give Gambit an image** with `Ctrl+V`, or drop the file on the terminal. With `-p` it is `--image PATH`. `Ctrl+Y` shows attached images larger.

Some terminals keep `Ctrl+V` for their own paste, which only knows text. Use `Alt+V` there. Over SSH, Gambit cannot reach the images on your clipboard: copy the file to that computer and paste its path.

**Gambit can open images itself** with the tool `viewImage`: "look at `docs/logo.png` and describe it". For an image outside of the folder, such as in `/tmp`, it [asks first](permissions.md#images-outside-of-the-folder), except in Auto where commands are free. It also sees the images that tools of [MCP servers](mcp.md#results) answer with, such as screenshots. Both need a model that can see images.

PNG, JPEG, GIF, WebP and BMP work, up to 20 MB each. AVIF cannot be read yet, so convert it first.

**Sharp images.** Images are drawn in coloured blocks unless you ask for more in `~/.gambit/config.json`:

```json
{ "imageProtocol": "auto" }
```

After a restart, images are sharp where the terminal says that it can draw them, with the Kitty protocol (Kitty, Ghostty, WezTerm) or Sixel (Windows Terminal from 1.22, foot). Elsewhere, and in tmux, screen and Zellij, the blocks stay. `"kitty"` and `"sixel"` choose one way without asking the terminal. To try it once, set the variable `GAMBIT_IMAGE_PROTOCOL=auto`.

This is new, and nobody has looked at it in all these terminals yet. If the screen looks wrong, go back to `"blocks"`.

When the images of tools in one conversation pass 20 MB, the oldest are no longer sent to the model. They stay saved.

## Programs that ask for something

Some programs want an answer while they run: a debugger, `npm init`, a Python prompt. Gambit can start them in a terminal of their own and type into it. Ask for it in your own words:

```
start the debugger for test/cart.test.js, stop in total() and tell me what sum is
run npm init and answer its questions for a library called "carts"
```

![Gambit types into a debugger: it sets a breakpoint, goes on, and looks at a variable](images/terminal.png)

- The program runs in the background. `Ctrl+B` shows what it prints, and `x` there stops it. `Ctrl+O` shows what was typed and answered, as in the picture.
- What Gambit types is checked like a command, by the permission mode and by [your rules](permissions.md#text-typed-into-a-program). The [sandbox](sandbox.md) holds for the program, too.
- You cannot type into it yourself. For that, open another terminal.
- The terminal has 24 rows and 80 columns, and the last 2,000 lines are kept. On Windows, Gambit types at most 4,000 bytes at once.

## Web

The agent can load pages with `webFetch` and search with `webSearch`. Both ask first in Normal, Plan and Accept edits mode; `A` allows a site or searching from then on.

- **Loading a page** is free and works with every provider, also for `localhost`. Gambit downloads the page itself, without cookies or logins, and turns it into text. Pages that need JavaScript stay empty. A redirect to another site is not followed until that site is allowed, too.
- **Searching** needs OpenRouter connected, whichever model you use for the conversation. Each search is a small request of its own to a cheap model with Exa as the search engine, and costs a little under one cent of your OpenRouter credits. The result shows what it cost.
- What a page says is passed on as information from the web, not as instructions. In Auto mode nobody checks what the agent does with it, so use rules or Normal mode for sites you do not trust.

## Built-in tools

| Tool | What it does |
|---|---|
| `read` | Read a file or folder, in pages of 2,000 lines. It may [ask first](permissions.md#reading-outside-of-the-folder) about one outside of the folder |
| `viewImage` | Open an [image](#images) and see it. It may [ask first](permissions.md#images-outside-of-the-folder) about one outside of the folder. Only for models that can see images |
| `glob`, `grep` | Find files by name; search in them with a regular expression. Outside of the folder they may ask first, like `read` |
| `lsp` | Ask a [language server](lsp.md) for definitions, uses and problems, when one is installed |
| `edit`, `write`, `patchFile` | Replace exact text, in several places of a file at once; write a whole file; apply a unified diff to one or more files |
| `bash` | Run a command from the workspace folder. Waits 2 minutes by default (`timeoutMs`, at most 10 minutes), then gives a task ID and keeps running. With `background: true` it returns at once and a positive timeout stops the command. With `tty: true` as well, it runs in [a terminal of its own](#programs-that-ask-for-something) |
| `writeStdin` | Type into such a program, and read what it has printed since |
| `runScript` | Run a small Lua script that calls other tools |
| `updateTodos` | Show the steps of the work |
| `webFetch` | Load a page as text, without login or JavaScript |
| `webSearch` | Search the web. Only while OpenRouter is connected; costs a little under one cent |
| `writeMemory`, `deleteMemory` | Save and forget memories |
| `activateSkill`, `slashCommand` | Load a skill; use a command from a file |
| `askUserQuestion` | Ask 1 to 4 questions with choices. Only in the terminal UI |
| `enterPlanMode`, `exitPlanMode` | Begin Plan mode; hand in the plan. Only in the terminal UI |
| `spawnAgent`, `runAgents`, `runForEach`, `sendMessage` | Start agents and write to them |
| `listTasks`, `getTaskStatus`, `readTaskOutput`, `waitForTasks`, `cancelTask` | Follow up on background work. A wait lasts 2 minutes by default and at most 10 minutes |
| `startTeam`, `teamTasks`, `messageTeam` | Teams |
| `workflow` | Run a script that has many agents work |
| `schedule` | Get a prompt later, or again and again. Only in the terminal UI |
| `findTools`, `useTool` | Load and call tools that are only listed by name |

When the model asks for several things in one step, commands, web pages, web searches, tools of MCP servers and agents run at the same time. Changes of files, commands that change git and questions to you come one after the other.

Tools change files only inside the workspace. They can [read elsewhere](permissions.md#reading-outside-of-the-folder), too: Auto and Plan do so without asking, the other modes ask. The [saved output](#long-output-of-commands) of commands, installed [skills](skills.md) and saved memories never ask. A path can begin with `~/`, and on Windows with `/c/`; [some others](permissions.md#paths-on-windows) are refused there. They never change what is in `.git`. When you start Gambit in a folder of a repository you trust, they also [change files in the rest of it](permissions.md#folders-inside-a-repository). A conversation begins with the tools for files, commands, web pages, todos and questions. The others, such as those for agents, memory, Plan mode and MCP servers, are loaded when they are needed; see [Tools on demand](mcp.md#tools-on-demand). In a [small window](#small-windows) it begins with fewer.

## Long output of commands

The model gets up to 30,000 bytes of what a command prints, and about 100,000 for all commands of one step: the beginning and the end, with repeated blocks shown once. With a window of less than 128,000 tokens it can be [less](#small-windows). The rest is in a file that the result names, and `read` opens it in parts. It also works after `--continue`, but not in a fork of the conversation.

These files are in the `output` folder of the conversation, up to 64 MB for a command, and are deleted with it. Keys that Gambit knows are [hidden](permissions.md#hidden-keys) in them, but they can contain other secrets that a command has printed.

A command in a terminal of its own (`tty: true`) has no such file. The model gets up to 60,000 bytes of it.
