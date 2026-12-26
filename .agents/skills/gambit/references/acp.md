# ACP Mode (Agent Client Protocol)

Verified against `src/acp/agent-server.ts`, `src/acp/protocol-mapper.ts`, `src/app/cli-entry.tsx`, `src/app/help.ts`.

## Starting

```bash
gambit acp            # serve ACP on stdin/stdout
gambit acp --help     # print ACP help
```

`gambit acp` speaks ACP v1 over newline-delimited JSON-RPC on stdin/stdout. It takes no other options; any extra argument exits with an error. The ACP client supplies the absolute workspace directory when it creates or resumes a session. Configure provider credentials in the Gambit TUI with `/connect` before starting the ACP process (ACP has no connect UI). Model selection is available inside ACP clients.

Zed setup (external agents): `agent_servers` entry with `"command": "gambit"`, `"args": ["acp"]`. If `gambit` is not on PATH, use the absolute binary path (`gambit.exe` on Windows) or, for source development, `bun run <repo>/src/gambit.tsx acp`.

## Session Configuration Options

Gambit advertises three select options and updates them with `config_option_update` notifications:

| Option id | Category | Values |
|---|---|---|
| `model` | `model` | Model catalog from the same fallback and live provider sources as the TUI |
| `permission-mode` | `mode` | `Normal` (ask before write/execute), `Auto-accept` (allow all), `Plan` (planning-safe only) |
| `reasoning-effort` | `thought_level` | `default` or a Gambit reasoning level: `ultra`, `max`, `xhigh`, `high`, `medium`, `low`, `minimal`, `none` |

- The model catalog is returned immediately with known models and refreshed after live provider discovery.
- Model selection is persisted in `~/.gambit/model-selection.json` (the same user-level model selection the TUI uses).
- `/model` reports the current model and `/model <model-id>` (or a unique case-insensitive match) changes it without a model turn.

## Slash Commands Over ACP

On new and resumed sessions Gambit publishes `available_commands_update` containing the built-in catalog plus project and user custom commands from `.gambit/commands`.

| Commands | ACP behavior |
|---|---|
| `/help` | Lists the commands advertised for the current workspace |
| `/model [model-id]` | Shows or changes the active model |
| `/clear`, `/reset` | Clears the conversation while keeping the ACP session identity |
| `/connect`, `/resume`, `/themes`, `/mcp`, `/fork` | Advertised for catalog parity; return ACP-specific guidance because their UI or session ownership belongs to the TUI or client |
| Other built-ins (`/goal`, `/workflow`, `/skill`, `/compact`, `/tree`, `/permissions`, `/hooks`, `/context`, `/cost`, `/agents`, `/memory`, `/team`, `/swarm`, `/redo`) and custom commands | Use the shared headless command path; commands that produce prompts continue as a normal model turn |

Command files added while a session is open are picked up when a session is created or resumed; open a new thread or resume the session after adding commands.

## Protocol Surface

- `initialize` with protocol version negotiation; capabilities: prompt `image`, session `list`, `resume`, and `close`; agent info `Gambit <version>`.
- Session create (`session/new`), list (`session/list`, no pagination), resume (`session/resume`), and close (`session/close`).
- Prompt turns (`session/prompt`) and cancellation (`session/cancel` notification). One prompt at a time per session; a second prompt is rejected until the first finishes.
- Prompt content: text, resource links (as Markdown links), embedded text resources, and images (base64). Audio blocks and binary embedded resources are rejected.
- Streaming session updates bridged from the conversation store (assistant message chunks, tool call lifecycle updates; tool outputs capped at 16,384 characters).
- Client-side permission requests for permission-gated Gambit tools (instead of a TUI prompt).
- Session config options and update notifications; slash-command discovery.
- Transport: stdio with newline-delimited JSON-RPC only.

## Limitations

- One ACP process binds to the first workspace it receives; another workspace in the same process is rejected. Start another process for a different workspace.
- Additional workspace directories (`additionalDirectories`) and client-supplied `mcpServers` are rejected. MCP servers already configured in Gambit remain available.
- `askUserQuestion` is disabled in ACP sessions (no interactive UI).
- No ACP authentication methods, client filesystem delegation, client terminals, agent-plan updates, or native ACP session modes are advertised.
- HTTP and WebSocket transports are not exposed by the CLI.
- Project plugins load only in folders trusted in the interactive Gambit; ACP follows the stored trust answer.
- A background agent that finishes after a turn has ended is reported at the start of the next turn, because the client starts each turn.
- Reasoning traces are not streamed as thinking content (`showReasoning: false`).
