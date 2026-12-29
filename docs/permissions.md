# Permissions

Gambit starts in **Auto** in a folder you trust, and in **Normal** in any other. `Shift+Tab` goes through Auto, Normal and Plan. `/mode` changes to any of the four, and `--permission-mode` sets it at the start. `gambit -p` runs in Auto unless you set another, and refuses what it would have to ask.

| Mode | Edits files | Runs commands |
|---|---|---|
| Normal | Asks | Asks |
| Accept edits | Without asking | Asks |
| Plan | No. Gambit looks around and hands you a plan first | Only those that just read, such as `git log` |
| Auto | Without asking | Without asking |

![In Normal mode Gambit shows a change and asks before it edits the file](images/permission.png)

In Plan mode you read the plan before anything happens:

![A plan in four steps, to approve or reject](images/plan.png)

Rules, below, come before the mode. Rules and modes decide whether a call may run; they do not confine the program. To limit where commands the model starts with `bash` may write and whether they use the network, turn on the optional [command sandbox](sandbox.md).

## Trusted folders

![The question whether to trust a folder](images/trust.png)

The first time you open a repository, Gambit asks whether you trust it. Until you do, its hooks and plugins do not run and the session starts in Normal mode, which asks before edits and commands. The answer covers the whole repository and is stored in `~/.gambit/trusted-folders.json`; remove an entry there to be asked again. With `-p`, pass `--trust` to run the hooks of a folder you have not trusted. Editors using `gambit acp` follow the stored answer.

## Rules

Rules decide what may run without asking, what always asks, and what never runs. They come before the permission mode and also apply in Auto: deny first, then ask, then allow. Agents and `gambit -p` follow them, too.

When Gambit asks, press `A` to always allow that kind of call in this project. The prompt shows the exact rule it would add. Or manage them yourself:

```text
/permissions                                     list the rules
/permissions deny Bash(git push:*) everywhere    in every project
/permissions ask Bash(npm publish:*)             in this project
/permissions allow Edit(docs/**)
/permissions remove Edit(docs/**)
```

| Rule | Covers |
|---|---|
| `Bash(git push:*)` | The command with any arguments. `Bash(npm test)` allows exactly that. |
| `Edit(src/**)` | Every way to change files there, also `write` and `patchFile` |
| `Read(.env)` | Reading, and results of `grep`, `glob` and `lsp`. Without a slash, the name counts in any folder; with one, the path starts at the workspace root, `~/` or the root of the disk. |
| `mcp__github`, `mcp__github__create_issue` | A server, or one of its tools |
| `plugin__jira`, `plugin__jira__find` | A plugin, or one of its tools |
| `Agent`, `Agent(reviewer)` | Starting agents, or that one |
| `WebFetch(docs.python.org)` | Loading pages of that site. `*.python.org` stands for the sites below it; deny and ask rules include those anyway. |
| `WebSearch` | Searching the web |

- **Allow is strict.** It covers a single simple command. `Bash(git add:*)` does not allow `git add . && rm x`, pipes or redirects.
- **Deny and ask are not.** They also find the command in chains, in `$(…)`, behind `sudo` and in `bash -c "…"`.
- **They are guard rails, not a sandbox.** A script can still do what a rule forbids typing, and `Read(.env)` does not stop `cat .env`. Add a `Bash` rule for that, the [command sandbox](sandbox.md) for confinement, or use a separate account.
- **Commands outside the sandbox always ask.** A model's `bash` call with `unsandboxed: true` asks in every mode, including Auto, unless a rule names that command and allows it, such as `Bash(npm install:*)`; a broad `Bash`, `Bash(*)`, `Bash(*:*)`, `Bash(:*)` or `Bash(**)` is not enough. With `-p` it is refused.
- Allow rules do not apply in Plan mode where it forbids something.

Your rules are in `~/.gambit/permission-rules.json`. A repository can share its own in `.gambit/permissions.json`, with `allow`, `ask` and `deny` lists. Its allow rules only count when you [trust the folder](#trusted-folders). Changing that file, or the project's hooks and plugins, always asks. If a rules file cannot be read, Gambit asks about everything until it is fixed.
