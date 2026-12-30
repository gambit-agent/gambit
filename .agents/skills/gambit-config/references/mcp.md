# MCP servers

`~/.gambit/mcp-servers.json`, or the file in `--mcp-config` for a `-p` run. There is none per project.

```json
{
  "servers": {
    "files": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/data"],
      "cwd": "/data",
      "env": { "LOG_LEVEL": "info" }
    },
    "tracker": {
      "type": "streamable-http",
      "url": "https://mcp.example.com/mcp",
      "auth": { "bearerToken": "..." },
      "enabled": false
    }
  }
}
```

| Field | Meaning |
|---|---|
| The key, such as `files` | The server's name. A `name` inside is not needed |
| `type` | `stdio` (a program, the default) or `streamable-http` |
| `command`, `args`, `cwd`, `env` | For a program. `env` adds to the environment Gambit has |
| `url` | For a server on the network |
| `auth` | `bearerToken`; or `apiKey` with `headerName` (`X-API-Key` unless set); `customHeaders` for more; `clientId` and `clientSecret`, or `clientMetadataUrl`, for a sign-in with a client registered by hand |
| `enabled` | `false` turns it off |

An entry that makes no sense is left out. A file that is not valid JSON is reported by `/mcp` and is not overwritten.

## Changing servers

Use the tools: `add-mcp-server` (adds or replaces), `remove-mcp-server`, `toggle-mcp-server`, `list-mcp-servers`. A changed entry, also one changed by hand, is used from the next message on. After a failure Gambit leaves a server alone for a minute.

`list-mcp-tools`, `list-mcp-resources`, `read-mcp-resource`, `list-mcp-resource-templates`, `list-mcp-prompts` and `get-mcp-prompt` look around in a server. All of these tools are only listed by name: load them with `findTools`, call them with `useTool`.

## Signing in

A server that wants a sign-in is shown as `needs sign-in`. `/mcp login <name>` opens the browser; over SSH, open the address by hand (it is copied, if the terminal allows that) and finish with `/mcp login <name> <address the browser was sent to>`. It waits three minutes. A server with a fixed key or header is not signed in to. `/mcp logout <name>` forgets the login or stops a sign-in. Logins are in `~/.gambit/mcp-oauth.json`: never show or edit that file.

## Tools of servers

They are called `mcp__<server>__<tool>`, and rules use the same names: `mcp__files` for a whole server, `mcp__files__read_file` for one tool. What a server says about its own tools, such as "only reads", never skips a permission question.

`auth` and `env` can hold keys. Never show them, and let the user enter them where possible.
