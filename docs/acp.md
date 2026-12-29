# Agent Client Protocol (ACP)

Gambit can work inside editors and other clients of the
[Agent Client Protocol](https://agentclientprotocol.com/), version 1. It speaks JSON-RPC over standard
input and output, one message per line. The server is `blood/acp/`.

## Start the server

```bash
gambit acp
```

Connect a provider first with `/connect` in Gambit's terminal UI, or set its key in the environment.
The editor names the folder when it opens a session. One process can serve several folders and several
sessions at the same time, with one prompt at a time in each session.

## Configure Zed

Open Agent Settings with `agent: open settings`, go to **External Agents**, choose
**Add Agent**, then **Add Custom Agent**. See Zed's
[External Agents documentation](https://zed.dev/docs/ai/external-agents). The same in `settings.json`:

```json
{
  "agent_servers": {
    "gambit": {
      "type": "custom",
      "command": "gambit",
      "args": ["acp"],
      "env": {}
    }
  }
}
```

If Zed does not find Gambit on the `PATH`, use the absolute path to `gambit` or `gambit.exe`. While
working on Gambit, build it with `blood build gambit.app.main -o out/gambit.exe` and name that file.

Start the agent again and open a new thread after changing the server. In Zed, `dev: open acp logs`
shows the messages.

## Configure T3 Code

In **Settings → Providers → Add provider**, choose **Local ACP command**. Enter the absolute path to
`gambit` or `gambit.exe` as the executable, and `acp` as its only argument.

T3 Code answers questions for permission by the mode of the thread, and brings its own tools along as an
MCP server.

## MCP servers

Gambit connects to the MCP servers the editor names when it opens or resumes a session, next to those in
`~/.gambit/mcp-servers.json`. They count for that session only and are never saved, because they can
hold keys. One of the editor comes before one of the same name in the file. `/mcp` lists them all, and
only the editor can change its own.

Programs and streamable HTTP work. A server that is only reached over SSE is not connected, and Gambit
says so once. `/mcp login <name>` [signs in](mcp.md#signing-in) to a server that needs it: Gambit writes the
address into the conversation and waits. Cancel the prompt to stop the wait.

## Settings of a session

- **Model** (`model`): the models of all connected providers. Known ones are there at once, the current
  lists follow when the providers have answered. The choice is kept for later sessions.
- **Permission mode** (`permission-mode`): Normal, Accept edits, Auto-accept or Plan. A session starts in
  Normal. See [Permissions](permissions.md#modes).
- **Reasoning effort** (`reasoning-effort`): Default, or a level the model knows. For models of Ollama there
  is only Default.

`/model` shows the model, and `/model <model-id>` changes it, without asking the language model.

Hooks of a project run only in folders you have trusted in the terminal UI.

## Slash commands

Gambit tells the editor which commands there are when a session is opened or resumed. Commands from
`.gambit/commands` and `~/.gambit/commands` are among them.

| Commands | In an editor |
| --- | --- |
| `/help` | Lists the commands. |
| `/model [model-id]` | Shows or changes the model. |
| `/clear` | Forgets the conversation so far. The session stays the same. |
| `/compact`, `/context`, `/cost`, `/recap`, `/rename`, `/export`, `/tree`, `/memory`, `/permissions`, `/auto-review`, `/approve`, `/sandbox`, `/agents`, `/hooks`, `/mcp`, `/lsp`, `/plugins` | Work as in the [terminal UI](guide.md#commands) and answer with text. |
| `/import` | Only lists what could be [taken from Claude Code](import.md). |
| `/goal`, `/review`, `/skill`, `/swarm`, `/team`, `/workflow` and your own commands | Start a turn. |
| `/connect`, `/side`, `/btw`, `/resume`, `/themes`, `/fork`, `/loop`, `/mode`, `/diff`, `/redo`, `/tasks`, `/sidebar`, `/quit` | Are not offered. Typed anyway, they say what to use instead. |

## What the editor gets

- Text and thinking while they are written.
- Tool calls with their kind, files and output; edits and new files as diffs.
- The todo list as a plan.
- How full the model's window is, and what the conversation has cost.
- Questions for permission, also for calls of background agents: allow once, always allow, or reject.
- A question at the spending limit: raise it, lift it or stop.

A prompt may hold text, links to files, text files and images.

## Limits

- Additional folders, audio and binary files are refused.
- The model cannot ask questions with choices; it asks in its answer instead.
- Gambit reads and writes files and runs commands itself, not through the editor.
- New command files are offered after a session is opened or resumed again.
- A background agent that finishes after the turn is reported at the start of the next one, because
  only the editor can start a turn.
- The only transport is standard input and output.
