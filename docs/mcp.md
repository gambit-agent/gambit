# Using MCP with Gambit

Gambit is a Model Context Protocol **client**. It connects to MCP servers over
`stdio` or `streamable-http` and exposes their tools, resources, and prompts to
the agent. Server configuration, protocol coverage, and current limitations are
described here.

## Protocol support

Gambit implements MCP specification revision **2026-07-28** on
`@modelcontextprotocol/client` 2.6.0, and keeps working with older servers.

Negotiation is automatic and happens on connect. Gambit probes the server with
`server/discover`; a server that answers with 2026-07-28 support is driven over
the stateless protocol (a per-request `_meta` envelope, `resultType`, and
`subscriptions/listen`). Servers that do not answer the probe fall back to the
legacy 2025-era `initialize` handshake. No user configuration chooses the era.

| Feature | 2026-07-28 | Legacy fallback |
|---|---|---|
| Era negotiation | `server/discover` | `initialize` handshake |
| Request envelope | per-request `_meta` | session-scoped, `initialize`-bound |
| Sessions | stateless, no transport session | session per connection |
| Tools | yes | yes |
| Resources and templates | yes | yes |
| Prompts | yes | yes |
| Pagination | SDK aggregates pages; more than 64 pages fails with `LIST_PAGINATION_EXCEEDED` | same |
| Caching hints | `ttlMs` / `cacheScope`, absent TTL treated as immediately stale | n/a |
| Tasks extension | yes (experimental in the 2.6.0 client) | not available (extension is 2026-07-28 only) |
| List-change subscriptions | `subscriptions/listen` | `notifications/*/list_changed` |
| MRTR (`requestState` retry) | yes | n/a |

The Events extension and client handlers for elicitation, sampling, roots, and
logging are not implemented; see
[Not supported or deprecated](#not-supported-or-deprecated).

## Configuration

Servers live in `~/.gambit/mcp-servers.json`. The path follows
`GAMBIT_DATA_HOME` when that variable is set, so custom data homes and tests do
not read the real user config. In headless mode, `--mcp-config <path>` points at
a different file.

```json
{
  "servers": {
    "filesystem": {
      "name": "filesystem",
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"],
      "cwd": "/workspace",
      "env": { "LOG_LEVEL": "info" },
      "enabled": true
    },
    "internal-api": {
      "name": "internal-api",
      "type": "streamable-http",
      "url": "https://api.example.com/mcp",
      "auth": {
        "bearerToken": "your-token-here",
        "customHeaders": { "X-Tenant": "acme" }
      },
      "enabled": true
    }
  }
}
```

The `servers` object is keyed by server name; each entry repeats its `name` so the
same document shape can be edited with tools. Fields:

| Field | Applies to | Notes |
|---|---|---|
| `name` | all | Server id shown in config; keep it equal to the object key, which connection lookup and permission subjects use (discovered tool ids use this `name`). |
| `type` | all | `stdio` or `streamable-http`. |
| `command`, `args` | stdio | Launch command and arguments. |
| `cwd` | stdio | Working directory for the spawned process. |
| `env` | stdio | Extra environment variables. |
| `url` | streamable-http | Endpoint of the MCP server. |
| `auth.bearerToken` | streamable-http | Sends `Authorization: Bearer <token>`. |
| `auth.apiKey`, `auth.headerName` | streamable-http | Sends a key in a named header. |
| `auth.customHeaders` | streamable-http | Static header map, also the storage for `headers` given to `add-mcp-server`. |
| `enabled` | all | Disabled servers are skipped at startup. |

Unknown fields are preserved when Gambit reads and re-saves the file, so
hand-written or tool-specific keys survive a round trip. Protocol 2026-07-28 has
no transport-level sessions, so HTTP auth headers are static and applied to
every request.

## Management tools

Eleven built-in tools manage servers and browse their surface:

| Tool | Purpose | Permission-gated |
|---|---|---|
| `list-mcp-servers` | List configured servers (enabled only unless `includeDisabled`), including `cwd` for stdio. | no |
| `add-mcp-server` | Add a server; accepts `cwd` and `headers`. | yes |
| `remove-mcp-server` | Remove a server from the config. | yes |
| `toggle-mcp-server` | Enable or disable a server. | yes |
| `list-mcp-tools` | Discover tools; returns `title`, `outputSchema`, and `annotations`. | no |
| `call-mcp-tool` | Invoke a server tool. | yes |
| `list-mcp-resources` | Discover resources; returns `title` and `annotations`. | no |
| `read-mcp-resource` | Read a resource; binary output includes `mimeType`. | yes |
| `list-mcp-resource-templates` | List parameterized resource templates. | no |
| `list-mcp-prompts` | List prompts exposed by a server. | no |
| `get-mcp-prompt` | Fetch one prompt with arguments. | yes |

Discovered tools are named `mcp__<server>__<tool>`. That is the preferred way to
call a server tool; `call-mcp-tool` remains for servers that were added or
changed their tools during a turn.

Permission subjects read like `Call MCP tool <server>:<tool>`. A permission
prompt is never skipped because of server-supplied metadata.

## Tools on demand

The definition of a tool is sent with every request, and a large server can add
tens of thousands of tokens that way. So the model gets some tools only by name:

- the management tools above, and those for agent teams, always;
- all `mcp__` tools, when their definitions take more than 2,000 tokens together.
  `GAMBIT_MAX_DIRECT_MCP_TOKENS` changes that limit. With `0` they are always
  loaded on demand, and with a very high number never.

Moving tools out of the request only happens when the on-demand set is worth at
least 500 tokens, since the two loader tools would otherwise save nothing; the
management and team tools alone already clear that bar.

Two tools stand in for them. `findTools` lists the names and returns the
description and parameters of the ones asked for, or of those that match a
search. `useTool` calls one. What was loaded stays in the conversation, so the
list of tools never changes and the prompt cache stays intact.

A call made this way is the same as a direct one everywhere else: permission
prompts, rules such as `mcp__github__create_issue`, `allowed-tools`, hooks and
the transcript all see the real tool and its arguments. Tools that are not
allowed are not named. `/context` shows how much is left out.

## Agents

The built-in `default` and `worker` agents can use the tools of all connected
servers, and so can custom agents without a `tools` list. A custom agent with a
list gets the server tools it names, such as `mcp__github` or
`mcp__github__create_issue`; `disallowedTools` takes them away. The `explorer`
gets none, because a server's word that a tool only reads cannot be verified.

An agent never gets a tool that whoever started it does not have. Its calls ask
for permission and follow your rules like those of the conversation. Adding,
removing or switching servers, and reading their resources and prompts, stays
with the conversation.

An agent with `isolation: worktree` works in its own checkout, but servers do
not know about that: one that edits files still sees the original folder. The
agent is told not to change project files that way.

## Tasks extension

The Tasks extension (`io.modelcontextprotocol/tasks`, experimental in the 2.6.0
client) lets a server answer an expensive `tools/call` with a task handle
instead of blocking. Gambit handles the polling transparently:

- A task handle is polled with `tasks/get` at the interval the server reports in
  `pollIntervalMs` (1 second when the server gives none).
- The completed task's result is returned to the model exactly like a direct
  tool result.
- Failed and cancelled tasks are surfaced as tool errors, not empty results.
- Aborting the run sends a cooperative `tasks/cancel` for the task.
- If a task needs client input Gambit cannot supply, the task is cancelled and
  the model gets a clear error rather than a hang.

## Multi round-trip requests and client capabilities

Gambit enables `inputRequired.autoFulfill` (the SDK default, up to 10 rounds),
so a server that needs another round trip can retry the request: when it answers
`input_required` with only `requestState`, Gambit waits briefly and resubmits
with the state echoed back; the model sees a single normal result.

Gambit deliberately does **not** declare elicitation, sampling, or roots client
capabilities. Sampling and roots are deprecated in 2026-07-28 (SEP-2577);
elicitation is still current, but Gambit registers no handler for it either.
Servers that require a missing capability fail with a capability error (for
example `-32021`, naming the missing capability) rather than prompting the user
or hanging, and an embedded input request that needs one fails with the SDK's
missing-handler `CAPABILITY_NOT_SUPPORTED` error. The fix is server-side: expose
the operation as a tool the client can drive with plain arguments.

## List-change subscriptions

Tools, prompts, and resources are subscribed for change notifications. On
2026-07-28 the client auto-opens `subscriptions/listen`; on legacy servers it
handles `notifications/tools/list_changed`, `prompts/list_changed`, and
`resources/list_changed`. A tools notification refreshes the discovery cache,
so a server can add or retract a tool mid-conversation and the next tool list
reflects it without reconnecting; prompts and resources are fetched on demand,
so their notifications only need to report errors.

## Tool result handling

- `structuredContent` is preferred over the mirrored text block whenever the
  server provides it. The SDK validates `structuredContent` against the tool's
  `outputSchema`; a mismatch is reported as a tool error instead of being passed
  along silently.
- Tool annotations - `title`, `readOnlyHint`, `destructiveHint`,
  `idempotentHint`, `openWorldHint` - are surfaced by `list-mcp-tools`.
- Display name precedence is `annotations.title` > `title` > `name`.
- Annotations are untrusted server metadata. They are passed to the permission
  layer and to display code only. A `readOnlyHint` on a server tool never
  suppresses Gambit's own permission check.

## Cancellation

The tool-execution `AbortSignal` is forwarded into MCP list, call, and read
requests, so pressing `Ctrl+C` or cancelling a background task aborts the
in-flight request instead of letting it run to completion. When a cancelled call
is a task, Gambit also sends `tasks/cancel` cooperatively.

## Transport notes

- `stdio` spawns the server as a child process with `command`, `args`, `cwd`,
  and `env` (the inherited environment plus overrides). Process lifetime follows
  the Gambit session.
- `streamable-http` posts JSON-RPC to `url` with static auth headers. There is
  no transport session to re-establish in 2026-07-28.
- HTTP+SSE is not supported. Servers that only offer it need an upgrade to
  `streamable-http`.
- Pagination is aggregated by the SDK; `listMaxPages` defaults to 64 and
  exceeding it fails the listing with `LIST_PAGINATION_EXCEEDED`.
- Caching hints (`ttlMs`, `cacheScope`) are handled by the SDK; an absent TTL is
  treated as immediately stale (the default TTL is 0), so those listings are
  re-fetched rather than reused.

## Not supported or deprecated

These are intentionally out of scope for now:

- The Events extension (`io.modelcontextprotocol/events`).
- MCP Apps and embedded UI.
- Completions (`completion/complete`).
- OAuth flows; use static tokens and headers instead.
- Client handlers for elicitation, sampling, roots, and logging (`logging/setLevel`).
- `ping` as a liveness check.
- MCP server mode: Gambit is a client only and never serves MCP to other clients.

## Testing

The MCP client has integration suites that spawn local servers and exercise both
protocol eras over stdio, plus an in-process Streamable HTTP server:

```bash
bun test src/tools/mcp.integration.test.ts
bun test src/tools/mcp-http.integration.test.ts
```

Both suites point the config at a temporary file with `setMCPConfigPathOverride`,
and Bun's test preload sets `GAMBIT_DATA_HOME` to a temporary root, so the real
`~/.gambit/mcp-servers.json` is never touched. Run `bun run typecheck` alongside
them when changing the MCP client bridge or the management tools.
