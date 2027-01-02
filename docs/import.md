# Moving from Claude Code

`/import` brings what you have in Claude Code over to Gambit: MCP servers, commands, skills, hooks, permission rules, memories and recent chats. Your Claude Code setup stays as it is.

1. Open Gambit in the project whose things you want, and trust the folder.
2. Type `/import`. Gambit lists everything it has found, with what would happen to it and where it would go.
3. Read the list and press `Y` to take it, or `N` to leave everything as it is. Nothing is written before that.
4. Rules that *allow* something come last, with a question of their own.

![The list of what would be taken, before anything is written](images/import.png)

| Command | Looks at |
|---|---|
| `/import` | All of it |
| `/import setup` | MCP servers, commands, skills, hooks and rules |
| `/import memory` | Memories and `CLAUDE.md` |
| `/import chats` | Recent conversations of this project |

It needs the terminal UI. `gambit -p "/import"` and editors only show the list.

Gambit looks in `~/.claude` and `~/.claude.json`, or in the folder that `CLAUDE_CONFIG_DIR` names, and in the project (`.claude/`, `CLAUDE.md`, `.mcp.json`). What a project brings is only taken when you [trust the folder](permissions.md#trusted-folders).

**You can do it again.** Nothing that exists is overwritten. A second `/import` shows what is already there and offers what you left out.

## What is taken

| From Claude Code | To Gambit | |
|---|---|---|
| [MCP servers](#mcp-servers) | `~/.gambit/mcp-servers.json` | Yours, not those of a repository |
| Commands | `commands/` | With description, argument hint, `allowed-tools` and `disable-model-invocation` |
| Skills | `skills/` | The whole folder, up to 2 MB and 200 files. A skill needs a description |
| Hooks | `hooks.json` | Of the type `command`, for [events](hooks.md#events) that Gambit has |
| [Rules](#rules) | Your rules, or `.gambit/permissions.json` | Where they mean the same in Gambit |
| Memories, `CLAUDE.md`, `CLAUDE.local.md`, `.claude/rules/` | `~/.gambit/memory/` | As memories of this project. A file is cut after 100 KB. Rules for certain paths are left out |
| The last 20 chats of the project | `~/.gambit/conversations/` | Up to 8 MB each. `/resume` marks them as imported |

Commands, skills and hooks of yours go to `~/.gambit/`, those of the project to its `.gambit/`.

**Not taken:** the permission mode, variables under `env`, logins, and settings of an organization. The list names them. Neither are links that lead out of a folder.

**`CLAUDE.md`:** Gambit reads `AGENTS.md`. To use the same file for both, copy it to `AGENTS.md`, or set `PROJECT_DOC_FALLBACK_FILENAMES=CLAUDE.md` in your environment. Claude Code's agents in `.claude/agents/` work [without an import](agents.md#claude-code-agents).

## MCP servers

- Your own servers are taken, and those you added to this project alone. Gambit has no servers for a single project, so these start in every project, but always in the folder they belong to.
- Servers in a repository's `.mcp.json` are only listed. They would otherwise start in all your other projects.
- Programs and streamable HTTP work. SSE, WebSocket, `headersHelper` and entries with `${VAR}` do not.
- Logins are not taken. Sign in with [`/mcp login <name>`](mcp.md#signing-in).

## Rules

Rules in `deny` and `ask` are taken when Gambit then stops the same or more. For example, `WebFetch(domain:example.com)` becomes `WebFetch(example.com)`, and a denied `Read` also becomes a denied `Edit`, because Claude Code would not change such a file either.

Some have no counterpart: a `deny` or `ask` for one exact command, paths that begin with `/` or `!`, `Write` rules, rules for certain agents or skills such as `Agent(tester)`, wildcards in the names of tools, and tools that Gambit does not have. **The list says so when a rule that forbids something is missing. Add it by hand** with [`/permissions deny`](permissions.md#rules).

An `allow` rule is left out when it could let something through that a missing `deny` or `ask` rule was about. That is also why an `allow` for commands such as `cat` or `sed` is left out as soon as there is any `deny` or `ask` for files: Gambit only stops [commands that name a file](permissions.md#files-in-commands) a `Read` rule is about, and not those that reach it another way.

## Secrets in the list

The list shows commands in full, because you decide about what will run. Values of `env` and headers are never shown, only their names. What is plainly a key, such as the value after `--password` or a text that begins with `ghp_`, is shown as `[hidden: N chars]`, and the list names the file where the whole text is.

## Chats

Texts and finished calls of tools are taken, so you can go on with the conversation. Thinking is not, and neither are the conversations of agents. Long results of tools are cut after 16 KB. Lines that cannot be read are skipped and counted.
