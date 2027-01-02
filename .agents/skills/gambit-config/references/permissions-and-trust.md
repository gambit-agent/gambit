# Permission rules and trust

## Files

`~/.gambit/permission-rules.json`, the user's own:

```json
{
  "everywhere": { "deny": ["Read(.env*)"], "ask": ["Bash(git push:*)"], "allow": ["Bash(git status:*)"] },
  "projects": {
    "/home/me/code/payments": { "allow": ["Edit"] }
  }
}
```

The keys of `projects` are absolute paths of the top folder of a repository.

`.gambit/permissions.json` in the top folder of a repository, shared with everyone:

```json
{ "deny": ["Bash(npm publish:*)"], "ask": [], "allow": ["Edit(docs/**)"] }
```

Its `allow` rules count only when the folder is trusted; `deny` and `ask` always do.

Rules are read again for every call. `/permissions` lists them and what is wrong with others. When a file cannot be read, Gambit asks about every call. Changing `.gambit/permissions.json`, `.gambit/hooks.json` or `.gambit/plugins/` always asks the user.

The user changes their own rules with a command, which is better than editing the file:

```text
/permissions deny Bash(git push:*)              in this project
/permissions allow Edit(docs/**) everywhere     in all projects
/permissions remove Edit(docs/**)               wherever it is
```

A rule that is there with another action is replaced. `A` in a permission question adds an `allow` rule for this project. Rules of a repository are only changed in the file.

## Order

`deny`, then `ask`, then `allow`, then the permission mode. `ask` asks even in Auto-accept. `allow` does not widen Plan mode.

## Forms

`Tool` or `Tool(limit)`, with names of Gambit or Claude Code.

| Rule | Covers |
|---|---|
| `Bash(npm test)` | Exactly that command |
| `Bash(git push:*)`, `Bash(git push *)` | It with anything after it |
| `WriteStdin(rm:*)` | Text typed into a running command. `Bash(...)` rules cover it, too |
| `Edit`, `Write`, `PatchFile` | All three tools that change files, whichever is named |
| `Read(...)` | `read`, `viewImage`, `grep`, `glob` and `lsp`; searches leave out files that a `deny` or `ask` rule is about, and say how many a rule asks about. With a limit, `deny` and `ask` also stop commands that name such a file, whatever they do with it. A command that goes through a folder, such as `grep -r` or `rg`, is not stopped. Keys that Gambit knows from `.env` files are hidden in its output; for other files add `deny Bash(...)` for such commands. The sandbox does not help: commands in it can read every file |
| `Agent`, `Agent(worker)` | `spawnAgent`, `runAgents` and `startTeam`; or only for that kind of agent |
| `WebFetch(docs.python.org)`, `WebFetch(*.python.org)`, `WebFetch(localhost:3000)`, `WebFetch([::1]:3000)` | Pages of a site |
| `WebSearch`, `writeMemory`, `mcp__github`, `mcp__github__create_issue` | That tool, or a whole server |
| `plugin__jira`, `plugin__jira__find` | A plugin, or one of its tools |

Only commands, typed text, files, agents and `WebFetch` take a limit.

- **Commands:** `allow` covers one simple command, without pipes, redirects, `&&`, `$(...)` or `${X:-y}`; a plain `$X` is fine. `deny` and `ask` also find the command in chains, behind `sudo` and the like, and in nested shells.
- **Files:** a pattern without a slash fits the name in any folder, as in `.gitignore`. Others start in the workspace, at `~/` or at the root of the disk. `**` is any depth, and a folder covers what is in it. `allow` needs every file of a call to fit; `deny` and `ask` need one. `deny` and `ask` hold for a file under each of its names: through links, and in any capitals. With `**/` at the start, as in `Read(**/private.md)`, they also hold outside of the workspace. On Windows, `/c/x` is `C:/x`.
- **Sites:** for `allow`, `example.com` is only that host and `*.example.com` only those below it. `deny` and `ask` always cover those below, too.
- **Several agents in one call:** `allow` needs all to fit, `deny` and `ask` need one.

Rules are guard rails, not a sandbox: a script can still do what a rule forbids to type.

## Modes

| Mode | Reading outside of the workspace | Changing files | Commands that only read | Other commands | Agents |
|---|---|---|---|---|---|
| Auto-accept | yes | yes | yes | yes | yes |
| Accept-edits | asks | yes | yes | asks | yes |
| Normal | asks | asks | asks | asks | asks |
| Plan | yes | only the plan | yes | no | yes |

In the workspace, the rest of a trusted repository, installed skills and saved memories, reading and searching never ask. Skills, the todo list and following up on background work never ask either. Elsewhere `read`, `grep`, `glob` and `viewImage` ask in Auto-accept and Plan, too, where commands are not free, such as with a rule about all of them; `viewImage` always asks in Plan. No file tool shows or changes the files with keys of Gambit, such as `config.json` and `mcp-servers.json`. Other tools, such as `webFetch`, ask in every mode but Auto-accept.

## Trust

`~/.gambit/trusted-folders.json`:

```json
{ "folders": ["/home/me/code/payments"] }
```

An entry is the real path of a repository's top folder and covers all of it, but not another repository inside. Trust turns on the project's hooks and `allow` rules, and lets the terminal UI start in Auto-accept. To take it back, remove the entry and restart Gambit. Add one only when the user asked for it.
