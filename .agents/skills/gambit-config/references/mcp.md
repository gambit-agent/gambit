# MCP Servers

Verified against `src/lib/mcp-config.ts`, `src/tools/mcp.ts`, `src/ui/overlays/MCPServerManagerOverlay.tsx`, `src/app/headless-runner.ts`, `src/session/user-data-paths.ts`.

## Location

- `$GAMBIT_DATA_HOME/mcp-servers.json`, otherwise `~/.gambit/mcp-servers.json`.
- No project-level MCP file. For headless runs, `--mcp-config <path>` points the process at another config file for that run.
- `/mcp` opens a read-only overlay listing configured servers (enabled/disabled and transport). It tells the user to manage servers with the MCP tools.

## Schema

```json
{
  "servers": {
    "github": {
      "name": "github",
      "type": "streamable-http",
      "url": "https://mcp.example.com/mcp",
      "auth": {
        "bearerToken": "...",
        "apiKey": "...",
        "headerName": "X-API-Key",
        "customHeaders": { "X-Team": "dev" }
      },
      "enabled": true
    },
    "filesystem": {
      "name": "filesystem",
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/dir"],
      "cwd": "/path/to/dir",
      "env": { "LOG_LEVEL": "info" },
      "enabled": true
    }
  }
}
```

- Top level: `{ "servers": { "<recordKey>": server } }`. Unknown top-level and per-server fields are preserved (schema uses passthrough).
- Server object:
  - `name` (string, required): config name; the record key is what tools and commands look up. Keep `name` equal to the key.
  - `type` (required): `"stdio"` or `"streamable-http"`.
  - `enabled` (boolean, default `true`): disabled servers are skipped for discovery and connections.
  - stdio: `command` (required to connect), `args` (string array), `cwd` (string), `env` (string map, merged over the inherited process environment).
  - streamable-http: `url` (required to connect), `auth` object:
    - `bearerToken` -> `Authorization: Bearer <token>`
    - `apiKey` -> header named `headerName` (default `X-API-Key`)
    - `customHeaders` -> additional headers (assigned last, so they can override the above)
- Invalid or unreadable file: Gambit logs a warning and uses `{ "servers": {} }` for that process. Because saving writes the parsed config back, a later add/edit through Gambit can overwrite the unreadable file with only the new server. Validate JSON/schema before finishing, and back up before editing.
- Saving writes 2-space JSON with no trailing newline.

## Managing servers

Prefer the tools over hand-editing when the session can call them:

- `list-mcp-servers` (`includeDisabled` optional) - list configured servers (never prints `auth`/`env` values; reports `hasAuth`).
- `add-mcp-server` - add or replace a server. Inputs: `name`, `type`, `command`, `args`, `cwd`, `url`, `env`, `headers` (stored as `auth.customHeaders`), `bearerToken`, `apiKey`, `apiKeyHeader` (stored as `auth.headerName`), `enabled`.
- `remove-mcp-server` - remove a server and close its cached client.
- `toggle-mcp-server` - enable or disable a server and refresh its cached client.
- Other meta tools (on demand): `list-mcp-tools`, `call-mcp-tool`, `list-mcp-resources`, `list-mcp-resource-templates`, `read-mcp-resource`, `list-mcp-prompts`, `get-mcp-prompt`.

Discovered tools from an enabled server are exposed as `mcp__<server>__<tool>` (characters outside `[A-Za-z0-9_-]` become `_`). Large tool sets may be loaded on demand (`GAMBIT_MAX_DIRECT_MCP_TOKENS`, default 2000).

## Live behavior

- The config file is read when servers are listed or looked up, so new servers are seen by list operations.
- Connections and discovered tool lists are cached per process. `add-mcp-server`, `remove-mcp-server`, and `toggle-mcp-server` invalidate that cache for the server immediately.
- Manual edits to a server that is already connected in the running session may not take effect until the cached client is refreshed (toggle it, remove/re-add it, or restart Gambit). Discovery failures have a 60 s cooldown.
- `/mcp` reflects config on open; reopening the overlay refreshes the list.

## Permissions and secrets

- MCP tool calls go through the normal permission gate. Rules can address them as `mcp__server__tool` or `mcp__server__*` (see `references/permissions-and-trust.md`). Server-provided annotation hints (readOnlyHint, etc.) are display-only and never bypass permissions.
- `auth.*` fields and `env` may hold secrets. Never echo them in a reply or command line; report `auth.bearerToken: (set)` or a masked tail. Prefer asking the user to enter credentials or adding via a tool call whose input is not repeated back.
