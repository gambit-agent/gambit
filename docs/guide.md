# Using Gambit

The terminal UI from day to day. For other topics see the [README](../README.md#guides).

## Start

```bash
gambit                       # new conversation
gambit -c                    # continue this project's last conversation
gambit -r                    # pick a conversation to resume
gambit -r <conversation-id>  # resume a specific conversation
gambit --agent <name>        # run the conversation as an agent
```

Other entry points: `gambit acp` serves [ACP](acp.md) over stdio, `gambit install [--install-dir PATH] [--no-modify-path]` copies the running binary into the user bin directory, and `gambit update [latest|VERSION]` updates from GitHub Releases. If you have Gambit from Homebrew or Scoop, it tells you how to [update it there](../INSTALL.md#package-managers).

## Commands

Type `/` for the list.

![The start screen with the list of commands](images/commands.png)

| Command | What it does |
|---|---|
| `/help` | Show commands and keys |
| `/clear` (`/reset`, `/new`) | Start a new conversation |
| `/model [id]`, `/connect [provider]`, `/themes` | Choose a model, a provider, the colours |
| `/mode [mode]` | Change the permission mode |
| `/resume` | Open a saved conversation |
| `/compact [what matters]` | Summarize older messages now |
| `/context` | Show what fills the model's window, and what would free room |
| `/cost` | Show what the conversation cost, and today and the last 30 days |
| `/cost limit <amount>\|off [everywhere]` | Set or lift a spending limit for this conversation, or for all |
| `/diff` | Look through what has changed (`Ctrl+G`) |
| `/redo` | Bring back what `Esc Esc` just undid, files included |
| `/fork`, `/tree` | Copy the conversation into a new one; show which came from which |
| `/rename [title]` | Give the conversation a title; alone, show it. During a turn, the title changes when the turn ends |
| `/export [full] [file]` | Write the conversation as Markdown, with tool calls and changes as diffs. `full` adds thinking and tool output |
| `/recap` | Show where the conversation stands: what was asked, done and left open |
| `/skill <name> [task]` | Use a skill |
| `/memory`, `/memory forget <name>` | Show saved memories, or forget one |
| `/import [setup\|memory\|chats]` | [Bring setup, memory and chats from Claude Code](import.md). Shows the list first |
| `/goal <goal>` | Work until it is reached. `/goal set` only keeps it in mind, `/goal run` goes on with it, `/goal clear` drops it, `/goal` shows it |
| `/review` | [Have a change checked](review.md) |
| `/team`, `/workflow`, `/swarm` | [Have several agents work](agents.md) |
| `/loop` | [Repeat a prompt](#loops) |
| `/side <question>`, `/btw <question>` | [Ask beside the conversation](#side-conversations) in a view of its own. `/side` alone opens the last one |
| `/tasks` | Show agents and commands (`Ctrl+B`) |
| `/permissions` | Show the permission rules that apply |
| `/permissions allow\|ask\|deny <rule> [everywhere]` | Add a rule, for this project or for all. `/permissions remove <rule>` takes it away |
| `/agents`, `/hooks`, `/plugins`, `/mcp`, `/sandbox` | Show what is set up. They change nothing |
| `/sidebar` | Show or hide the sidebar |
| `/quit` | Exit |

`/export` writes to the path you type, also one outside the workspace; without a file name it writes in the workspace folder. `~/` is your home folder.

### Your own commands

Your own commands are Markdown files in `~/.gambit/commands/` and `./.gambit/commands/`; a file in a subfolder is called `/git/commit`. Their header can have `description`, `argument-hint`, `allowed-tools`, `model` and `disable-model-invocation`.

A command's `allowed-tools` limits the turn it starts to those tools, including anything it delegates. Gambit and Claude Code tool names both work, and `Bash(git add:*)` allows one command starting with `git add`, without pipes, redirects or chaining.

## Keys

| Key | Action |
|---|---|
| `Enter` / `Ctrl+J` | Send / new line. `Enter` with `Shift`, `Alt` or `Ctrl` is a new line where the terminal tells them apart |
| `Esc` | Stop the turn |
| `Esc Esc` | Undo the last message; with a draft, clear the draft |
| `Ctrl+C` | Stop the turn; twice to exit |
| `Shift+Tab` | Next permission mode: Auto, Normal, Plan. `/mode` also has Accept edits |
| `Tab` or `Right` | Take the suggested next step into an empty composer |
| `Up` / `Down` | Earlier prompts, also of earlier sessions |
| `Ctrl+R` | Search earlier prompts |
| `Ctrl+S` | Set the draft aside, and bring it back |
| `Ctrl+Y` | Look at attached images and long pastes |
| `Ctrl+O` | Show or fold what tools did |
| `Ctrl+B` | Activity: agents, commands, loops |
| `Ctrl+G` | Changes |
| `PageUp` / `PageDown`, wheel, `Ctrl+Home` / `Ctrl+End` | Scroll |
| Drag | Copy text |

- **Permission question:** `Y` allows, `A` always allows (when it is offered), `N` or `Esc` denies.
- **Activity:** arrows or `j`/`k` move, `Enter` opens an agent's conversation, where a message goes to that agent and `Esc` leads back; `f` filters, `/` searches, `o` widens the output, `c` copies it, `x` stops the task.
- **Changes:** `Left`/`Right` change the file, `s` shows both sides next to each other, `g` switches to everything not committed, `Shift+Left`/`Shift+Right` move sideways.
- **Questions of the model:** arrows move, numbers pick, `Ctrl+Space` ticks several, `Tab`/`Shift+Tab` go to the next or previous question, `?` helps.

## What you see

![A conversation with two edits. The sidebar shows the todo list, the changed files and the cost](images/conversation.png)

- **Sidebar.** On terminals of at least 112 columns, the right side shows the todo list of the current work, the files Gambit changed and what runs in the background. `/sidebar` hides and shows it. Narrower terminals show the current step above the message field.
- **Changes.** `Ctrl+G` or `/diff` opens a full-screen view of every file changed in this conversation. `G` in there switches to everything that is not committed, `S` to two versions side by side. When Gambit asks before an edit, the prompt shows what would change.

  ![The view of all changes, with one file open](images/changes.png)

- **Pasting.** Long text appears as `[Pasted text #1 +120 lines]` where the cursor is. It moves and deletes as one piece. `Ctrl+Y` shows what is in it, and `E` there puts the text into the message to edit it.
- **Images and files.** `Ctrl+V` attaches an image from the clipboard. Files dropped on the terminal are attached when they are images, and mentioned with `@` when they are in the project. Images are drawn in coloured half blocks; `Ctrl+Y` enlarges them. With `"imageProtocol": "auto"` in `config.json`, or `GAMBIT_IMAGE_PROTOCOL=auto`, they are drawn sharply where the terminal says it can do it: with Kitty placements in Kitty, Ghostty, WezTerm and other Kitty graphics terminals, and with Sixel in Windows Terminal 1.22 and later, foot and others. Everywhere else, inside tmux, screen and Zellij, and while support has not been answered, half blocks stay. `kitty` and `sixel` force a way. The model can also open image files with `viewImage`, and gets the images that MCP tools return. AVIF cannot be read yet: convert it to PNG, JPEG, WebP or GIF.
- **Copying.** Drag over text to copy it. Over SSH the terminal puts it on the clipboard of your own computer, if it allows that (OSC 52).
- **Questions.** When a decision is yours, Gambit asks. Pick an answer, add to it, or write your own.

  ![A question with three answers and a preview of the first](images/question.png)

## Several jobs at once

You can send something at any time and get an answer right away, whatever is going on. If Gambit is waiting for an agent, a command or a workflow when you write, the wait ends, the work goes on in the background, and Gambit reads your message. Independent work becomes its own job, and a change to a running job is passed on to the agent doing it. That agent hears it right away as well, even while it waits for a command. The same goes for `/goal`, `/swarm`, workflows, and commands you type with `!`.

A `/command`, `!command` or `# memory` you type meanwhile is not a message for the model. It runs as its own turn as soon as the current one ends, which is soon, because what the turn was waiting for moves to the background.

Long commands such as test runs, builds and servers can also start in the background. When a job ends, a line such as `✓ npm test finished` appears and Gambit tells you what came out of it and what is still running. `Ctrl+O` shows the full result. If the conversation is idle, Gambit continues by itself, which uses your model.

With each message Gambit sees which jobs are running, for how long and what they did last, so you can ask how things are going. `Ctrl+B` shows the same live, and `x` there cancels a job. `Ctrl+C` stops only what Gambit itself is doing. Quitting stops the jobs as well; Gambit says so before you confirm.

The model reads your message before its next step. In editors using ACP, a message has to wait until the turn ends. With `-p`, the run ends with the last turn: Gambit waits for background agents, but not for background commands.

## Side conversations

`/side <question>` (or `/btw <question>`) asks beside the main conversation, whether Gambit is working or idle. The answer comes in a view of its own, marked `SIDE`, which knows the main conversation up to then as the model saw it. The main turn goes on untouched in the background.

- Write more questions in that view, also while it is still at work; they go to the same side conversation. **Esc** closes the view and stops the side conversation, never the main turn. A command such as `/cost` closes the view as well, but the side conversation goes on; `/side` opens it again. The main conversation is as it was, with everything that happened meanwhile.
- `/side` alone opens the last side conversation again while Gambit is open.
- A side conversation only looks. It can use `read`, `glob`, `grep`, `lsp`, `webFetch` and `webSearch` under the usual permission rules. It cannot change files, run commands, or start agents, in any permission mode; a call of another tool is refused before hooks hear of it.
- Hooks that guard or change what it does still run: `PreToolUse`, `PostToolUse`, `PreModel`, `PostModel`, `PreCompact`, `PostCompact`, `PreConnect` and the like. Hooks that report the end of the main work, such as `Stop`, `SubagentStop` and their failures, do not run for a side conversation.
- Nothing of it enters the main conversation: not its messages, saved file, todos or goal. **Ctrl+T** in the side view puts its last answer into the composer, to edit and send yourself if you want.
- Its requests start as the main conversation's do, so the provider's cache is used. What it costs counts in this conversation's usage and against its spending limit; the sidebar shows it in a line of its own.
- A side conversation belongs to the conversation it was asked in. It ends when you open another one, start a new one or undo a message.
- Side conversations are not saved. They disappear when Gambit is closed; reopening Gambit or switching conversation leaves none. They need the terminal UI: `gambit -p` and editors answer that `/side` needs it.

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

`/context` shows what fills the context window: instructions, project docs, memory, tools, your messages and attached files, replies and tool results. Below that are the largest single items and tool definitions, and what would free up room. Sizes are estimates; after a request, the provider's own count is shown as well. All of it is sent with every request, so a smaller context also costs less.

## Long conversations

When a conversation nears the model's context window, Gambit replaces the older part with a summary written by the model. It keeps your requests in your own words, along with active skills, recently changed files, the plan and running tasks. This also happens in the middle of a long turn and inside subagents. `/compact` does it right away, and `/compact <focus>` says what to concentrate on. Set `"compactionModel": "<model-id>"` in `~/.gambit/config.json` to have a cheaper model write the summaries.

## Costs

![What the conversation has cost, with requests, tokens and the share from the cache](images/cost.png)

The footer, or the sidebar when it is open, shows what the conversation has cost: every request of the conversation and its agents, web searches, compaction and prompt suggestions. `/cost` breaks it down by purpose, agent and model, with the totals of today and the last 30 days.

With OpenRouter, these are the amounts it charged. For Anthropic and OpenAI directly, Gambit works them out from the list prices in OpenRouter's public model catalog and marks them with `~`; discounts and taxes are not in there. Requests you interrupt are estimated as well. ChatGPT Plus/Pro, Z.AI Coding Plan and LM Studio count as $0.00.

```text
/cost limit 5               ask before going on once this conversation has cost $5
/cost limit 5 everywhere    the same for every conversation without a limit of its own
/cost limit off
```

At the limit, everything waits before its next request, background agents included, until you raise it or stop. A request that is already on its way is finished, so the final amount can be a little higher. `gambit -p` has nobody to ask and stops; `--max-cost 0.50` limits a single run, and the JSON output has `total_cost_usd`.

## Web

The agent can load pages with `webFetch` and search with `webSearch`. Both ask first in Normal, Plan and Accept edits mode; `A` allows a site or searching from then on.

- **Loading a page** is free and works with every provider, also for `localhost`. Gambit downloads the page itself, without cookies or logins, and turns it into text. Pages that need JavaScript stay empty. A redirect to another site is not followed until that site is allowed, too.
- **Searching** needs OpenRouter connected, whichever model you use for the conversation. Each search is a small request of its own to a cheap model with Exa as the search engine, and costs a little under one cent of your OpenRouter credits. The result shows what it cost.
- What a page says is passed on as information from the web, not as instructions. In Auto mode nobody checks what the agent does with it, so use rules or Normal mode for sites you do not trust.

## Built-in tools

| Tool | What it does |
|---|---|
| `read` | Read a file or folder, in pages of 2,000 lines |
| `viewImage` | Open an image file from the workspace and see it |
| `glob`, `grep` | Find files by name; search in them with a regular expression |
| `lsp` | Ask a [language server](lsp.md) for definitions, uses and problems, when one is installed |
| `edit`, `write`, `patchFile` | Replace exact text; write a whole file; apply a unified diff to one or more files |
| `bash` | Run a command from the workspace folder. Stops after 10 minutes unless `timeoutMs` says otherwise; `background: true` returns at once. With `background: true` and `tty: true` it runs in a pseudo terminal, so programs that ask for input or use a terminal work |
| `writeStdin` | Send text to a background command started with `bash` and `tty: true`, and read what came since the last read. Add `\n` for Enter; control characters such as Ctrl+C and Ctrl+D work. Empty text only reads. Returns when output stops for about 0.1 s, or after `waitMs` when nothing comes. A screen that was cleared or redrawn, such as a menu or a watch mode, is shown as it stands. Only the last 2,000 lines are kept, and it says how many were left out. On Windows at most 4,000 bytes are typed at once |
| `runScript` | Run a small Lua script that calls other tools |
| `updateTodos` | Show the steps of the work |
| `webFetch` | Load a page as text, without login or JavaScript |
| `webSearch` | Search the web. Only while OpenRouter is connected; costs a little under one cent |
| `writeMemory`, `deleteMemory` | Save and forget memories |
| `activateSkill`, `slashCommand` | Load a skill; use a command from a file |
| `askUserQuestion` | Ask 1 to 4 questions with choices. Only in the terminal UI |
| `enterPlanMode`, `exitPlanMode` | Begin Plan mode; hand in the plan. Only in the terminal UI |
| `spawnAgent`, `runAgents`, `runForEach`, `sendMessage` | Start agents and write to them |
| `listTasks`, `getTaskStatus`, `readTaskOutput`, `waitForTasks`, `cancelTask` | Follow up on background work |
| `startTeam`, `teamTasks`, `messageTeam` | Teams |
| `workflow` | Run a script that has many agents work |
| `schedule` | Get a prompt later, or again and again. Only in the terminal UI |
| `findTools`, `useTool` | Load and call tools that are only listed by name |

Tools change files only inside the workspace. `viewImage` opens an image file under the same rules as `read`, and a model whose catalogue entry says it cannot see images is not offered it. A model that turns down the images of tools is asked again without them, and gets only their text until Gambit is closed. When the images of tools in a conversation pass 20 MB, the oldest stay out of the requests, but they stay saved. A few tools, such as those for teams and for managing MCP servers, are only listed by name until the model needs them; see [Tools on demand](mcp.md#tools-on-demand).
