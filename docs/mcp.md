# Using MCP with Gambit

Gambit is a Model Context Protocol **client**. It connects to MCP servers over
`stdio` or `streamable-http` and exposes their tools, resources, and prompts to
the agent. Server configuration, protocol coverage, and current limitations are
described here.

## Protocol support

Gambit implements MCP specification revision **2026-07-28** in `blood/mcp/`, and
keeps working with older servers.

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
| Pagination | up to 64 pages | same |
| Tasks extension | yes | not available |
| Changes of the tools | `subscriptions/listen` | `notifications/tools/list_changed` |
| MRTR (`requestState` retry) | yes | n/a |

The Events extension and client handlers for elicitation, sampling, roots, and
logging are not implemented; see
[Not supported](#not-supported).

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
| `auth.clientId`, `auth.clientSecret` | streamable-http | A pre-registered OAuth client for this server. |
| `auth.clientMetadataUrl` | streamable-http | An HTTPS Client ID Metadata Document to use when the authorization server supports them. |
| `enabled` | all | Disabled servers are skipped at startup. |

Unknown fields are preserved when Gambit reads and re-saves the file, so
hand-written or tool-specific keys survive a round trip. Protocol 2026-07-28 has
no transport-level sessions. Fixed headers set by the user or by a `PreConnect`
hook are applied to every request; they come first, and when they are present
OAuth is not started.

## Signing in

For a `streamable-http` server without fixed headers, Gambit follows the MCP
authorization flow. A server that answers `401` is shown in `/mcp` as
**needs sign-in**; that does not hold up the start of Gambit or a turn.

- `/mcp login <name>` starts a sign-in. It reads the server's protected resource
  metadata and the authorization server's metadata (OAuth 2.0 and OpenID
  discovery, with the issuer checked), registers a client, and opens the
  authorization page only because you asked to sign in. The browser is started
  in the background without a shell (`rundll32 url.dll,FileProtocolHandler` on
  Windows, `open` on macOS, `xdg-open` elsewhere), and a failure over SSH is
  quiet.
- The redirect is a loopback address on `127.0.0.1`. Gambit tries the port of
  the saved registration first and registers a new client if the port is taken.
  A new registration is saved with the finished sign-in, so one that is given
  up leaves the login there is as it was. The address is also shown as text,
  for people over SSH: copy the address the browser was sent to and run `/mcp
  login <name> <address>` to finish. While it waits, idle browser connections
  and other requests such as `/favicon.ico` are answered and ignored; only
  `/callback` with the right `state` completes the sign-in, and the page says
  whether it worked. If an older login already exists, starting again does not
  mistake it for success.
- In the terminal UI the wait runs beside the conversation, so other work
  continues. `/mcp logout <name>` stops the wait and a second `/mcp login`
  replaces the first. In editors the address is written into the conversation
  before waiting, and cancelling the prompt stops the wait.
- `/mcp logout <name>` forgets the login and ends a sign-in that is underway,
  also while Gambit still looks for the authorization server and also from
  another Gambit. No page opens after that.
- An address given to `/mcp login` holds a one-time code, so that command is not
  saved with what you typed.

The sign-in uses authorization code with PKCE `S256`, a `state` value, the
`iss` parameter when the authorization server sends it or requires it, and the
`resource` parameter identifying the server: its canonical address, or a
metadata resource of the same origin whose path is a prefix on a segment
border, which is the value sent as `resource`. A client is chosen in this
order: `auth.clientId` from the server's settings, a Client ID Metadata
Document when the authorization server advertises one and
`auth.clientMetadataUrl` is set, a registration saved earlier for the same
issuer and redirect address, then dynamic registration. A sign-in is only
offered for HTTPS server addresses (plain HTTP only on loopback), and loopback
metadata, issuer and endpoints are only allowed when the MCP server itself is
on loopback. A server elsewhere may only name addresses of the internet: names
of this machine and addresses of private networks are refused, for the page the
browser opens too. The sign-in refuses an authorization server without PKCE
`S256`, metadata for another resource, a metadata issuer that does not match,
endpoints that are not HTTPS (loopback HTTP only for a loopback server), a
wrong `state`, and a wrong or missing `iss`. Changing issuer starts with an
empty token entry.

A file of sign-ins that cannot be read is never written over; Gambit says which
one it is.

Tokens and the client registration are kept in `~/.gambit/mcp-oauth.json`
(owner-only, like provider logins in `config.json`), keyed by the server's
canonical address. They are never written to `mcp-servers.json`, logs, errors,
the transcript, or anything the model sees. An access token is only asked for
over HTTPS (or loopback HTTP), is only sent to the server address it was
issued for over HTTPS (or loopback HTTP), and redirects are not followed with
it. JSON-RPC error messages in 4xx answers are shown, except that 401 and 403
mark the server as needing sign-in.

The token is renewed before it runs out and once after a `401`. Each server's
renewal has a lock of its own, so many calls at once, agents beside the
conversation and two Gambit processes make one request for the same token, and
a server that has no token or nothing to renew never waits for another server's
authorization server. The token file itself is locked only while it is read,
changed and written. A connected server's token is renewed by a task of the
connection; a call waits for it and can be stopped. Signing out during a
renewal wins: the renewed token is not written back. Only an answer that the
login itself is not valid (`invalid_grant`, `invalid_client`,
`unauthorized_client`) ends it. After any other failure, a token that is still
valid is used, and the authorization server is asked again after half a minute.
A token's life is cut to thirty days, whatever the server says.

A server is known by its address, query included: `https://host/mcp?tenant=a` and
`https://host/mcp?tenant=b` have sign-ins of their own, and the query is sent as
part of `resource`. Metadata may name the server without the query, or with the
same one.

When another Gambit signs in, a server that waited for sign-in is connected
again at its next use. `list-mcp-servers` says `hasAuth: true` for a server with
a sign-in. A server that needs sign-in has no tools for the model; a call of one
of its tools then says which server needs `/mcp login`.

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

With the Tasks extension (`io.modelcontextprotocol/tasks`) a server can answer an
expensive `tools/call` with a task instead of blocking. Gambit asks for it with
`tasks/get` as often as the server says in `pollIntervalMs`, and gives the model
the finished result like any other. Failed and cancelled tasks are errors.
Stopping the turn sends `tasks/cancel`.

## Several rounds, and what Gambit does not offer

When a server answers `input_required` with only a `requestState`, Gambit sends
the request again with that state, a few times if need be; the model sees one
result.

Gambit does **not** offer elicitation, sampling or roots. Tools that need them
fail with the server's error (for example `-32021`). The remedy is on the
server's side: a tool with plain arguments.

## Changed tools

For a `stdio` server, changes of the tools are learned at once: Gambit sends
`subscriptions/listen` to servers of 2026-07-28, listens for
`notifications/tools/list_changed` of older ones, and asks for the list again
when it hears one. A server on the network does not tell Gambit that way: its
tools are listed when the connection begins, and Gambit asks for the list again
on the next use after five minutes (`LIST_AGAIN_MS`), so a tool added during a
conversation appears then. Resources and prompts are asked for when they are
needed.

## Results

- `structuredContent` is preferred over the same in text.
- Up to 4 images of a result reach the model as pictures (each at most 5 MB, 10 MB
  together); larger images are scaled down, and what cannot be shown stays named
  with its size. Audio and other binary parts are named with their size, not
  passed on. A model that cannot see images, or turns them down, gets the names only.
- What a server says about its own tools, such as `readOnlyHint`, is shown by
  `list-mcp-tools` and never skips a permission question.

## Transports

- `stdio` starts the server as a program with `command`, `args`, `cwd` and `env`
  (added to the environment Gambit has). It ends with Gambit.
- `streamable-http` sends JSON-RPC to `url`, with fixed headers or with a sign-in (`/mcp login`).
- HTTP+SSE is not supported. Such servers need an upgrade to `streamable-http`.
- Lists are read up to 64 pages.

## Not supported

- The Events extension, MCP Apps and embedded UI, completions and logging levels
- Enterprise authorization (SSO and administrator-managed policies) and the OS keyring
- Serving MCP to other clients

## Hooks and plugins

`PreConnect` can refuse a server or give it a fresh token, and `PostConnect` can hide
some of its tools. See [hooks](hooks.md#events) and the example for
[plugins](plugins.md#events).

## Testing

`blood test gambit.mcp` starts a small server with Bash that repeats what servers
made with the official SDK answered, for the current protocol and the older one
(`blood/mcp/sample_tests.blood`). Signing in, metadata discovery, renewals and
refusals are tested against a fake MCP and authorization server on loopback
(`blood/mcp/oauth_tests.blood`, `blood/mcp/oauth_flow_tests.blood`). The whole
flow can also be run against a server made with the official Python SDK; see
[`scripts/sdk-oauth-check`](../scripts/sdk-oauth-check/README.md).

A server that needs sign-in has no tools for the model. A call of one of its
tools then says which server needs sign-in, so the model can ask the user to run
`/mcp login`.
