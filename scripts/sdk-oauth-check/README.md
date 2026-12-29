# Sign-in check against the official MCP Python SDK

Plays the whole MCP sign-in of the built `gambit` against a server made with the
official Python SDK (`mcp` 2.x), with its own authorization server. Nothing here
talks to a paid provider or opens a real browser.

```sh
uv run --no-project --with mcp python scripts/sdk-oauth-check/server.py 18473 /tmp/sdk-work
python3 scripts/sdk-oauth-check/drive.py 18473 /tmp/sdk-work ./gambit
```

`gambit` is the Linux build of the program.

`server.py` is the MCP server on `http://127.0.0.1:18473/mcp` with a tool, the
authorization server of the SDK, and a log (`events.jsonl` in the work folder).
`drive.py` runs on Linux only. It puts a fake `xdg-open` alone on the PATH, so no
real browser can be opened, and checks after each sign-in that the fake was the
only thing asked for the page. It uses a throwaway data folder and plays the
browser itself: an idle connection and a request
for `/favicon.ico` come before the redirect. It checks the sign-in, a tool call
with the token, a renewal after the server forgot the access token, a renewal
before a token runs out, a second sign-in on the registered port, and signing out.
The model is a fake chat-completions server on loopback that calls the tool once.

`control.json` in the work folder tells the server how long tokens last
(`expires_in`) and which access tokens it forgot (`revoke`).
