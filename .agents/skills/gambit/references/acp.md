# Gambit in editors (ACP)

`gambit acp` serves the Agent Client Protocol, versions 1 and 2, over standard input and output; the editor chooses the version, and `GAMBIT_ACP_VERSION=1` in the environment forces the first. The editor starts it and names the folder. One process serves several folders and sessions at the same time, with one prompt at a time in each session.

Connect a provider first, with `gambit acp login`, `/connect` in the terminal UI or a key in the environment. Without one, the editor says that a sign-in is needed.

## Zed

Open Agent Settings, External Agents, Add Agent, Add Custom Agent, or put this in `settings.json`:

```json
{ "agent_servers": { "gambit": { "type": "custom", "command": "gambit", "args": ["acp"], "env": {} } } }
```

If Zed does not find it, use the absolute path to `gambit` or `gambit.exe`. `dev: open acp logs` in Zed shows the messages.

## T3 Code

Settings, Providers, Add provider, Local ACP command: the absolute path to `gambit` or `gambit.exe`, with the argument `acp`.

- The provider's settings can sign in and out (out forgets all saved keys, for the terminal as well), set the address and key of a provider of models, take ids of models that are not listed, and list, import and delete conversations.
- The model belongs to the thread and does not change the choice for the terminal. T3 Code's Plan switch is Plan mode. Skills are in the `$` menu, commands in the `/` menu. The other folders of a project can be changed too.
- T3 Code uses version 2: each agent has a thread below the conversation. Agents started by an agent are shown within its thread.

## Agents and background work

- Version 2: agents are sessions of their own (the first 100 of a session), commands in the background are listed, and each can be stopped by itself. Gambit starts a turn by itself when something in the background ends or a loop is due, but not after a stop or an error until the user writes again. `/loop` and `schedule` work while the editor keeps the session open.
- Version 1: only the editor starts turns. Agents are calls of tools, one that finishes after the turn is reported at the start of the next, and there is no `/loop` and no `schedule`.

## MCP servers

Those the editor names are connected for its session, next to those in `~/.gambit/mcp-servers.json`, and are never saved. Programs and streamable HTTP work, SSE does not. `/mcp` lists them, and `/mcp login <name>` signs in: the address comes into the conversation. Only the editor can change its own.

## Settings of a session

| Selector | Values |
|---|---|
| Model (`model`) | Models of all connected providers, and of Codex where its program is signed in. Those of OpenRouter come last, the most used first, each also as `<id>:nitro` for the fastest host, which can cost more. The choice is kept for later sessions, except in T3 Code |
| Permission mode (`permission-mode`) | Normal (at the start), Accept edits, Auto-accept, Plan |
| Reasoning effort (`reasoning-effort`) | Default, or a level the model knows. For models of Ollama only Default |

## Commands

- Answer with text: `/help`, `/model [id]`, `/clear`, `/compact`, `/context`, `/cost`, `/tree`, `/memory`, `/agents`, `/permissions`, `/hooks`, `/mcp`, `/lsp`, `/plugins`, `/sandbox`, `/settings`, `/auto-review`, `/approve`, `/export`, `/rename`, `/recap`, `/import` (only lists).
- Start a turn: `/goal`, `/review`, `/skill`, `/swarm`, `/team`, `/workflow` and commands from files.
- `/loop`: only in version 2.
- Only in the terminal UI: `/connect`, `/side`, `/btw`, `/resume`, `/themes`, `/fork`, `/mode`, `/diff`, `/redo`, `/tasks`, `/sidebar`. Typed anyway, they say what to use instead.

New command files are offered after a session is opened or resumed again.

## What the editor shows

Text and thinking as they are written, tool calls with their output, edits as diffs, the todo list as a plan, how full the window is, the cost and tokens, the title, and questions for permission (allow once, always allow, reject). At the spending limit it asks whether to raise it, lift it or stop. A prompt may hold text, links to files, text files and images.

Editors that show forms, such as T3 Code, also let the model ask with `askUserQuestion`, enter Plan mode and have a plan approved. Sessions can be listed, loaded with their history, resumed, copied, closed and deleted.

## Limits

- Audio and binary files are refused.
- Without forms, `askUserQuestion` is not available: ask in the answer instead.
- Version 2 of the protocol is still a preview.
- Gambit reads and writes files and runs commands itself, not through the editor.
