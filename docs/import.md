# Bringing Claude Code along

`/import` looks at what Claude Code has for you (`~/.claude`, `~/.claude.json`, or the folder and `.claude.json` in `CLAUDE_CONFIG_DIR`) and for this project (`.claude/`, `CLAUDE.md`, `.mcp.json`). It shows what it found and what would happen to each item. Nothing is written until you confirm in the terminal UI.

```text
/import                 setup, memory and chats
/import setup           MCP servers, commands, skills, hooks and permission rules
/import memory          project memory files
/import chats           recent conversations of this project
```

In `gambit -p` and editors the list is shown, and you are told to run `/import` in the terminal UI to confirm. Nothing is written there.

## Setup

| Claude Code | Gambit | Notes |
|---|---|---|
| MCP servers in `~/.claude.json` and project `.mcp.json` | `~/.gambit/mcp-servers.json` | Your own servers, and those you added to this project alone. Gambit has no servers for a single project, so the latter start in every project too, but always in the folder they belong to. Servers of a repository's `.mcp.json` are listed and not taken, because they would start in every other project. Full commands are shown; values of `env` and `headers` are never shown, only their names. What is surely a secret is shown as `[hidden: N chars]`, and the list names the config file where the whole text is: one plain value after a name such as `API_KEY`, `MY_TOKEN` or `--password`, in a header such as `Authorization`, as user information in an address, or that begins like a known key (`ghp_`, `sk-`). A path, several words in quotes and anything a shell acts on are shown as they are, because they can be what runs. Streamable HTTP and stdio are taken; SSE, WebSocket, SDK servers, `headersHelper` and `${VAR}` expansion are not. Of OAuth settings only `clientId` is taken, never a login or a client secret: sign in with `/mcp login <name>`. |
| `.claude/commands/**/*.md` | `~/.gambit/commands/` and `.gambit/commands/` | Keep description, argument hint, allowed tools and `disable-model-invocation`. Fields Gambit does not use are named in the list. |
| `.claude/skills/<name>/` | `~/.gambit/skills/` and `.gambit/skills/` | The whole folder is copied. Links are not followed. A skill without a description is not taken. Folders over 2 MB or 200 files are not taken. |
| Hooks in `.claude/settings.json`, `.claude/settings.local.json` and `~/.claude/settings.json` | `~/.gambit/hooks.json` and `.gambit/hooks.json` | Full commands are shown before the question; secrets are shown as `[hidden: N chars]` as above, and the list names the settings file where the whole command is. Only `command` hooks for events Gambit has are taken. `disableAllHooks` is respected. Hooks in skills are not supported. |
| `permissions.deny`, `permissions.ask` | User or project rules | Taken when Gambit stops the same or more. A denied `Read` is taken for `Edit` too, because Claude Code does not change such a file either. |
| `permissions.allow` | User or project rules | Listed, and taken only after a separate yes, and only when every `deny` and `ask` could be saved. |
| Managed settings of an organization | Nothing | Named in the list. An allow rule that they could deny is not taken. |
| `permissions.defaultMode`, including `bypassPermissions` | Nothing | Modes are never taken. |
| `env` in settings | Nothing | Only the variable names are shown. |
| `CLAUDE.md` | Not copied | Gambit reads `AGENTS.md`. Copy `CLAUDE.md` to `AGENTS.md`, or set `PROJECT_DOC_FALLBACK_FILENAMES=CLAUDE.md`. `/import memory` saves its content as a Gambit memory instead. |

Rules that mean something else in Gambit are listed as not supported and left out, and the list says that a `deny` or `ask` rule is missing. This includes exact Bash rules in `deny` or `ask` (Gambit matches them as prefixes), paths starting with `/`, `//` or `!`, `Write` (Gambit's `Write` rule also covers `edit` and `patchFile`), parameter rules such as `Agent(model:opus)`, wildcards in the names of tools, and tools Gambit does not have. `folder/**` in `deny` or `ask` becomes `**/folder/**`, as Claude Code matches it at any depth. `WebFetch(domain:example.com)` becomes `WebFetch(example.com)`, and `mcp__server__*` becomes `mcp__server`.

An `allow` rule is refused when a refused `deny` or `ask` rule could be about the same thing, also through a wildcard, for a tool of the same server, or under the other name of a tool; when that cannot be told, it is refused too. Gambit does not look at the files that a command reads. So when there is any `deny` or `ask` for `Read` or `Edit`, an `allow` for all commands or for one such as `cat`, `sed` or `tee` is refused.

Anything a project's `.claude/` or `.mcp.json` says is untrusted: it is listed, but taken only in a trusted folder, and project commands, skills, hooks and rules stay in that project's `.gambit/`.

## Memory

The project's `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` and `.claude/rules/**/*.md` become `project` memories in `~/.gambit/memory/`. Claude Code's auto memory topic files under `~/.claude/projects/<project>/memory/` are taken too. A path-scoped rule (`paths:` in its header) has no equivalent and is not taken. A file over 100 KB is cut and marked as truncated.

A memory with the same content already saved is shown as already there. A name already used gets a suffix, and a free file name is taken, so no existing memory file is ever replaced.

## Chats

The last 20 conversations of this project under `~/.claude/projects/<project>/*.jsonl` become Gambit conversations under `~/.gambit/conversations/`. Each is written in a folder of its own first and put in place without replacing another. `/resume` shows each with its Claude Code title when it has one (or its first prompt), and marks it as imported.

The model gets a valid history: texts, and tool calls only together with their results. Thinking blocks and their signatures, unknown record types and sidechain or meta records are dropped. A tool call without a result is dropped. Broken lines are skipped and counted, and the count is shown. Files larger than 8 MB are not taken, and links are not followed.

## Doing it twice

Existing things are never overwritten. A second `/import` reports them as already there and changes nothing more. Allow rules need their separate yes; if you skip them the first time, the next `/import` offers them again.
