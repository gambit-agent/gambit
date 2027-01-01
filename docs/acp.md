# Agent Client Protocol (ACP)

Gambit can work inside editors and other clients of the
[Agent Client Protocol](https://agentclientprotocol.com/). It speaks JSON-RPC over standard input and
output, one message per line. The server is `blood/acp/`.

Versions 1 and 2 are spoken, and the editor chooses when it connects. T3 Code uses version 2, in which
[agents are threads of their own](#agents-and-background-work). Version 2 is still a preview and may
change. If something goes wrong with it, set `GAMBIT_ACP_VERSION=1` in the environment of `gambit acp`.

## Start the server

```bash
gambit acp
```

Connect a provider first with `gambit acp login`, with `/connect` in Gambit's terminal UI, or by setting
its key in the environment. Without one, the editor is told that a sign-in is needed. Editors that can
show a terminal offer `gambit acp login` themselves.
The editor names the folder when it opens a session. One process can serve several folders and several
sessions at the same time, with one prompt at a time in each session. In version 2, a prompt that comes
during a turn waits for its end.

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

In the settings of the provider that this makes:

- **Sign in** opens the dialog to connect a provider of models. **Sign out** forgets every key and login
  that Gambit has saved, for the terminal as well.
- The list of providers there sets the address and the key of one: `Authorization: Bearer <key>` as header.
  ChatGPT and Amazon Bedrock are not in it, because they take more than that; use **Sign in**.
- **List sessions** shows the conversations of a project, those from the terminal too. One can be imported
  with its history, or deleted.
- **Custom models** takes ids that a provider does not list, such as `openai:some-model`.

In a thread:

- The model belongs to the thread. Choosing one there does not change the choice for the terminal.
- Every agent has a thread below yours, with its task, its work and its answer. Agents that an agent
  starts are shown within the thread of that one.
- When an agent or a command in the background ends, or the time of a `/loop` has come, Gambit starts a
  turn by itself.
- **Plan** puts Gambit in Plan mode, and the plan appears as a card to go on from.
- Your skills are in the menu that `$` opens. Commands are in the one of `/`.
- T3 Code answers questions for permission by the mode of the thread. Questions of the model, and the one
  at the spending limit, always reach you.
- The other folders of a project can be read and changed like the first. With the
  [sandbox](sandbox.md) on, commands cannot write there, only the file tools can.
- A Gambit model can write titles, commit messages and descriptions of pull requests. Such conversations
  are deleted when they are done.

T3 Code brings its own tools along as an MCP server. Its notes to the model are kept apart from what you
wrote, so that conversations look the same in the terminal.

## Agents and background work

In version 2 the editor sees what goes on beside the conversation:

- An agent is a session below whoever started it, also when it was started by another agent. It has its
  text, thinking, tool calls and questions for permission, and can be stopped by itself. This holds for
  the first 100 agents of a session; of a larger swarm, the others are only in the calls that started them.
- Commands that run in the background are listed with their output and exit code at the end. Workflows and
  loops are listed too. Each can be stopped by itself.
- Gambit starts turns by itself: when something in the background has ended and the model has to hear of
  it, and for `/loop` and what the model has scheduled. After you stop a turn, or after an error, it waits
  until you write again. Loops of a saved session go on with your first prompt.

Loops run only while the editor keeps the session open.

In version 1 only the editor can start a turn. There, agents are calls of tools, one that finishes after
the turn is reported at the start of the next, and nothing can be scheduled.

## MCP servers

Gambit connects to the MCP servers the editor names when it opens or resumes a session, next to those in
`~/.gambit/mcp-servers.json`. They count for that session only and are never saved, because they can
hold keys. One of the editor comes before one of the same name in the file. `/mcp` lists them all, and
only the editor can change its own.

Programs and streamable HTTP work. A server that is only reached over SSE is not connected, and Gambit
says so once. `/mcp login <name>` [signs in](mcp.md#signing-in) to a server that needs it: Gambit writes the
address into the conversation and waits. Cancel the prompt to stop the wait.

## Settings of a session

- **Model** (`model`): the models of all connected providers, Codex included where its program is signed in. Models of the other providers come first, then OpenRouter's most popular first, as its [model page](https://openrouter.ai/models?order=most-popular) sorts them. Each OpenRouter model has a second entry, `<id>:nitro`, for the host with the most tokens per second, which can cost more. An editor that keeps only the first 256 entries, as T3 Code does, so has those of the other providers and the OpenRouter models people use most; when the others have very many, fewer of OpenRouter's are left. Known ones are there at once, the current
  lists follow when the providers have answered. The choice is kept for later sessions,
  except in T3 Code.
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
| `/compact`, `/context`, `/cost`, `/recap`, `/rename`, `/export`, `/tree`, `/memory`, `/permissions`, `/auto-review`, `/approve`, `/sandbox`, `/settings`, `/agents`, `/hooks`, `/mcp`, `/lsp`, `/plugins` | Work as in the [terminal UI](guide.md#commands) and answer with text. |
| `/import` | Only lists what could be [taken from Claude Code](import.md). |
| `/goal`, `/review`, `/skill`, `/swarm`, `/team`, `/workflow` and your own commands | Start a turn. |
| `/loop` | Repeats a prompt or a command, lists loops or ends them. Only in version 2. |
| `/connect`, `/side`, `/btw`, `/resume`, `/themes`, `/fork`, `/mode`, `/diff`, `/redo`, `/tasks`, `/sidebar`, `/quit` | Are not offered. Typed anyway, they say what to use instead. |

## What the editor gets

- Text and thinking while they are written.
- Tool calls with their kind, files and output; edits and new files as diffs.
- The todo list as a plan.
- What a turn took in tokens, and the title of the conversation.
- How full the model's window is, and what the conversation has cost.
- Questions for permission, also for calls of background agents: allow once, always allow, or reject.
- A question at the spending limit: raise it, lift it or stop.
- Whether an error is a missing sign-in (`-32000`) or a limit of the provider (`-32003`).

Editors that say they can do so also get:

- Questions of the model with choices and a field for something else, and those of plugins (`elicitation.form`).
- Plan mode that the model enters by itself, with the plan to approve (`elicitation.form`, `plan`).
- Notices and warnings apart from the answer (`session.notices`), and the summary of older messages while
  it is written (`session.compaction`).
- The next step Gambit recommends, to send with one key (`session.promptSuggestions`).

Sessions can be listed, loaded with their history, resumed, copied, closed and deleted. A prompt may hold
text, links to files, text files and images.

## Limits

- Audio and binary files are refused.
- In an editor without forms the model cannot ask questions with choices; it asks in its answer instead.
- Gambit reads and writes files and runs commands itself, not through the editor.
- New command files are offered after a session is opened or resumed again.
- The only transport is standard input and output.
