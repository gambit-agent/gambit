# Gambit in editors (ACP)

`gambit acp` serves the Agent Client Protocol, version 1, over standard input and output. The editor starts it and names the folder. One process serves several folders and sessions at the same time, with one prompt at a time in each session.

Connect a provider first, with `/connect` in the terminal UI or a key in the environment.

## Zed

Open Agent Settings, External Agents, Add Agent, Add Custom Agent, or put this in `settings.json`:

```json
{ "agent_servers": { "gambit": { "type": "custom", "command": "gambit", "args": ["acp"], "env": {} } } }
```

If Zed does not find it, use the absolute path to `gambit` or `gambit.exe`. `dev: open acp logs` in Zed shows the messages.

## T3 Code

Settings, Providers, Add provider, Local ACP command: the absolute path to `gambit` or `gambit.exe`, with the argument `acp`.

## MCP servers

Those the editor names are connected for its session, next to those in `~/.gambit/mcp-servers.json`, and are never saved. Programs and streamable HTTP work, SSE does not. `/mcp` lists them, and `/mcp login <name>` signs in: the address comes into the conversation. Only the editor can change its own.

## Settings of a session

| Selector | Values |
|---|---|
| Model (`model`) | Models of all connected providers. The choice is kept for later sessions |
| Permission mode (`permission-mode`) | Normal (at the start), Accept edits, Auto-accept, Plan |
| Reasoning effort (`reasoning-effort`) | Default, or a level the model knows. For models of Ollama only Default |

## Commands

- Answer with text: `/help`, `/model [id]`, `/clear`, `/compact`, `/context`, `/cost`, `/tree`, `/memory`, `/agents`, `/permissions`, `/hooks`, `/mcp`, `/lsp`, `/plugins`, `/sandbox`, `/auto-review`, `/approve`, `/export`, `/rename`, `/recap`, `/import` (only lists).
- Start a turn: `/goal`, `/review`, `/skill`, `/swarm`, `/team`, `/workflow` and commands from files.
- Only in the terminal UI: `/connect`, `/side`, `/btw`, `/resume`, `/themes`, `/fork`, `/loop`, `/mode`, `/diff`, `/redo`, `/tasks`, `/sidebar`. Typed anyway, they say what to use instead.

New command files are offered after a session is opened or resumed again.

## What the editor shows

Text and thinking as they are written, tool calls with their output, edits as diffs, the todo list as a plan, how full the window is, the cost, and questions for permission (allow once, always allow, reject). At the spending limit it asks whether to raise it, lift it or stop. A prompt may hold text, links to files, text files and images.

## Limits

- Additional folders, audio and binary files are refused.
- `askUserQuestion` is not available: ask in the answer instead.
- Gambit reads and writes files and runs commands itself, not through the editor.
- A background agent that finishes after the turn is reported at the start of the next one.
