# MCP servers

The [Model Context Protocol](https://modelcontextprotocol.io) lets other programs give Gambit more tools: for GitHub, a database, a browser, an issue tracker. Gambit starts such a server on your computer, or reaches it over the network, and the model can then use its tools.

## Add a server

The easiest way is to ask:

```
add the MCP server "files": npx -y @modelcontextprotocol/server-filesystem /home/me/notes
add the MCP server "tracker" at https://mcp.example.com/mcp
```

It works from your next message on. `/mcp` shows the servers and how they stand.

Or write it into `~/.gambit/mcp-servers.json` yourself:

```json
{
  "servers": {
    "files": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/home/me/notes"],
      "env": { "LOG_LEVEL": "info" }
    },
    "tracker": {
      "type": "streamable-http",
      "url": "https://mcp.example.com/mcp"
    }
  }
}
```

A server counts in all your projects; there is no file for a single one. `gambit -p --mcp-config PATH` uses another file for one run. Editors can [bring servers of their own](acp.md#mcp-servers), and [`/import`](import.md) takes those of Claude Code.

| Field | For | Meaning |
|---|---|---|
| The key, such as `files` | all | The name of the server |
| `type` | all | `stdio`, a program on your computer (unless you say otherwise), or `streamable-http`, a server on the network |
| `enabled` | all | `false` turns the server off |
| `command`, `args` | program | What to start |
| `cwd` | program | The folder to start it in |
| `env` | program | Variables, in addition to those Gambit has |
| `url` | network | The address |
| `auth.bearerToken` | network | Sent as `Authorization: Bearer <token>` |
| `auth.apiKey`, `auth.headerName` | network | A key, and the header for it (`X-API-Key` unless set) |
| `auth.customHeaders` | network | Other headers, as an object |
| `auth.clientId`, `auth.clientSecret`, `auth.clientMetadataUrl` | network | Only for a [sign-in](#signing-in) with a client you have registered yourself |

Fields that Gambit does not know stay in the file. Servers run with your account, outside of the [sandbox](sandbox.md), so add only those you trust.

## Signing in

Many servers on the network want you to sign in, in the browser. `/mcp` shows them as **needs sign-in**.

1. Type `/mcp login tracker`. Gambit opens the page in your browser and shows its address, in case it does not open.
2. Sign in there and agree. A page of Gambit then says that it worked, and Gambit connects.

   ![The page in the browser after signing in to a server](images/mcp-login.png)

You have three minutes, and can go on working meanwhile. `/mcp logout tracker` forgets the login, or stops the wait.

**Over SSH** the browser is on another computer than Gambit. Gambit puts the address on the clipboard of your own computer, if your terminal allows that (OSC 52). Open it by hand and sign in. The browser then cannot show the last page, whose address begins with `http://127.0.0.1`. Copy that address and finish with:

```
/mcp login tracker http://127.0.0.1:...
```

It holds a code that works once, and Gambit does not save this line with your other prompts.

- Logins are in `~/.gambit/mcp-oauth.json`, which only you can read. The model never sees them. They are renewed by themselves.
- A server that has a fixed key or header in its settings is not signed in to.
- The address of the server has to begin with `https://`, unless it is on this computer. Its sign-in page has to be on the internet: one that is only in your own or your company's network is refused.
- A server that waits for a sign-in has no tools. Another Gambit that is open uses the login, too.

[How signing in works](#how-signing-in-works) has the details.

## Using tools

The model uses the tools of a server when they fit; you need not name them. They are called `mcp__<server>__<tool>`, such as `mcp__github__create_issue`, also in [rules](permissions.md#rules):

```text
/permissions allow mcp__files
/permissions ask mcp__github__create_issue everywhere
```

They ask before they run, except in Auto mode. What a server says about its own tools, such as "only reads", never skips a question.

## Tools on demand

The definition of a tool is sent with every request, and a large server can add
tens of thousands of tokens that way. So the model gets some tools only by name:

- most of Gambit's own, such as those for agents, teams, workflows, loops, scripts,
  memory, Plan mode and managing MCP servers;
- all `mcp__` tools, when their definitions take more than 1,000 tokens together.
  `GAMBIT_MAX_DIRECT_MCP_TOKENS` changes that limit. With `0` they are always
  loaded on demand, and with a very high number never.

With a window of less than 40,000 tokens, more of them wait, and all `mcp__` tools do,
whatever that limit says; see [Small windows](guide.md#small-windows).

Moving tools out of the request only happens when the on-demand set is worth at
least 500 tokens, since the two loader tools would otherwise save nothing. What
you ask for by name is there from the start: tools in `--allowed-tools` or in the
`tools` of an agent. A command such as `/team`, or `@agent`, brings its tools along.

Two tools stand in for them. `findTools` says what there is and returns the
description and parameters of what is asked for, or of what matches a search.
Gambit's own tools come in groups, such as `teams`, with how to use them. `useTool`
calls one. What was loaded stays in the conversation, so the list of tools does
not change and the prompt cache stays intact.

A call made this way is the same as a direct one everywhere else: permission
prompts, rules such as `mcp__github__create_issue`, `allowed-tools`, hooks and
the transcript all see the real tool and its arguments. Tools that are not
allowed are not named. `/context` shows how much is left out.

## Agents

The built-in `default` and `worker` agents can use the tools of all connected
servers, and so can custom agents without a `tools` list. A custom agent with a
list gets the server tools it names, such as `mcp__github` or
`mcp__github__create_issue`; `disallowedTools` takes them away. `explorer` and
`reviewer` get none, because a server's word that a tool only reads cannot be verified.

An agent never gets a tool that whoever started it does not have. Its calls ask
for permission and follow your rules like those of the conversation. Adding,
removing or switching servers, and reading their resources and prompts, stays
with the conversation.

An agent with `isolation: worktree` works in its own checkout, but servers do
not know about that: one that edits files still sees the original folder. The
agent is told not to change project files that way.

## Results

- **Text.** `structuredContent` is preferred over the same in text.
- **Images.** The model sees up to 4 images of a result, at most 5 MB each and 10 MB together. Large ones are scaled down. It is told the type and size of what it cannot see. A model that cannot see images gets only that.
- **Audio and other files** are named with their size and not passed on.

## Changed tools

A program tells Gambit when its tools change, and Gambit asks for them again. A server on the network is asked again at the next use after five minutes, so a new tool appears then.

## Management tools

Eleven tools let the model manage servers and look around in them:

| Tool | Does | Asks |
|---|---|---|
| `list-mcp-servers` | List the servers, with `includeDisabled` also those that are off | no |
| `add-mcp-server` | Add or replace a server | yes |
| `remove-mcp-server` | Take one out of the file | yes |
| `toggle-mcp-server` | Turn one on or off | yes |
| `list-mcp-tools` | List the tools of a server with their parameters | no |
| `call-mcp-tool` | Call a tool, for a server that was added during the turn | yes |
| `list-mcp-resources`, `list-mcp-resource-templates` | List what can be read | no |
| `read-mcp-resource` | Read a resource | yes |
| `list-mcp-prompts` | List the prompts of a server | no |
| `get-mcp-prompt` | Get one prompt | yes |

"Asks" means in Normal, Accept edits and Plan mode. In Auto only `add-mcp-server` asks, and only while the [sandbox](sandbox.md) is on.

## Hooks and plugins

`PreConnect` can refuse a server or give it a fresh token, and `PostConnect` can hide some of its tools. See [hooks](hooks.md#events) and the example for [plugins](plugins.md#events).

## Protocol support

Gambit is a client for revision **2026-07-28** of the specification and also works with older servers. It asks a server with `server/discover` which it knows, and falls back to the `initialize` handshake of the versions `2024-11-05` to `2025-11-25`.

| | 2026-07-28 | Older |
|---|---|---|
| Beginning | `server/discover` | `initialize` |
| Sessions | none, each request has a `_meta` envelope | one for each connection |
| Tools, resources, templates, prompts | yes | yes |
| Lists in pages | up to 1,000 pages and 10,000 entries | the same |
| Changes of the tools | `subscriptions/listen` | `notifications/tools/list_changed` |
| Tasks (`io.modelcontextprotocol/tasks`) | yes | no |
| Several rounds (`requestState`) | yes | no |

- **Tasks.** A server can answer a long call with a task. Gambit asks for it with `tasks/get` as often as `pollIntervalMs` says, and the model gets the finished result. Stopping the turn sends `tasks/cancel`.
- **Several rounds.** When a server answers `input_required` with only a `requestState`, Gambit sends the request again with it, a few times if need be.

## Not supported

- Parameters as headers (`x-mcp-header`). Gambit sends them only in the message, so a server that insists on the headers `Mcp-Param-…` refuses the call.
- Elicitation, sampling and roots. Tools that need them fail with the server's error, such as `-32021`.
- The older transport HTTP with SSE. Such servers need an upgrade to `streamable-http`.
- The Events extension, MCP Apps and embedded UI, completions and logging levels.
- Enterprise authorization (SSO and policies of administrators), and the keyring of the system.
- Serving MCP to other clients.

## How signing in works

For those who run a server, or whose sign-in fails.

- **Flow.** Authorization code with PKCE `S256`, `state`, `iss` where the authorization server sends or requires it, and `resource`. The metadata of the protected resource and of the authorization server (OAuth 2.0 and OpenID discovery) is read first, and the issuer has to match.
- **Client**, in this order: `auth.clientId`; a Client ID Metadata Document from `auth.clientMetadataUrl`, when the authorization server takes them; a registration saved earlier for the same issuer and redirect address; dynamic registration.
- **Redirect.** `http://127.0.0.1:<port>/callback`. The port of the saved registration is tried first. If it is taken, Gambit registers a new client.
- **`resource`** is the address of the server, query included, so `https://host/mcp?tenant=a` and `?tenant=b` have logins of their own. The metadata may name a part of it: the same origin and the beginning of the path.
- **Refused:** authorization servers without PKCE `S256`, metadata for another resource or issuer, a wrong `state` or `iss`, and addresses that are not `https://`. A server that is not on this computer may only name addresses of the internet. A server on this computer may use `http://` on loopback.
- **Renewal.** A minute before a token runs out, and once after a `401`. Several calls, agents and Gambits together make one request. Only `invalid_grant`, `invalid_client` and `unauthorized_client` end a login. After any other failure a token that is still valid is used, and the next try is after half a minute. A token is taken to last 30 days at most, whatever the server says.
- **Tokens** are sent only to the address they were issued for, and never along with a redirect. They are in no log, error or transcript. When `mcp-oauth.json` cannot be read, Gambit says so and does not write over it.

`blood test gambit.mcp` tests all this against servers of its own. [`scripts/sdk-oauth-check`](../scripts/sdk-oauth-check/README.md) plays a sign-in against a server made with the official Python SDK.
