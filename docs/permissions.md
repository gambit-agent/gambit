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

Rules, below, come before the mode. Nothing here is a sandbox: a command that runs can do what you can do.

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
| `WriteStdin(rm:*)` | Text sent to a running terminal command with `writeStdin`. `Bash(...)` rules also apply to that text, so `deny Bash(rm:*)` stops `rm` typed into an open shell, also when it is typed in pieces before Enter. When a deny or ask rule concerns Bash, everything but plain text, Enter, and Ctrl+C or Ctrl+D sent alone asks. |
| `Edit(src/**)` | Every way to change files there, also `write` and `patchFile` |
| `Read(.env)` | Reading, and results of `grep`, `glob` and `lsp`. Without a slash, the name counts in any folder; with one, the path starts at the workspace root, `~/` or the root of the disk. |
| `mcp__github`, `mcp__github__create_issue` | A server, or one of its tools |
| `plugin__jira`, `plugin__jira__find` | A plugin, or one of its tools |
| `Agent`, `Agent(reviewer)` | Starting agents, or that one |
| `WebFetch(docs.python.org)` | Loading pages of that site. `*.python.org` stands for the sites below it; deny and ask rules include those anyway. |
| `WebSearch` | Searching the web |

- **Allow is strict.** It covers a single simple command. `Bash(git add:*)` does not allow `git add . && rm x`, pipes or redirects.
- **Deny and ask are not.** They also find the command in chains, in `$(…)`, behind `sudo` and in `bash -c "…"`.
- **They are guard rails, not a sandbox.** A script can still do what a rule forbids typing, and `Read(.env)` does not stop `cat .env`. Add a `Bash` rule for that, or use a separate account.
- **Text written to a shell is checked as far as it can be.** `writeStdin` is treated like `bash` by the modes, and only reading, with empty text, never asks. `Bash(...)` and `WriteStdin(...)` rules see the text that will be on the shell's current line, joined with the pieces sent before Enter. With a deny or ask rule about them, only plain text (printable ASCII), Enter, and Ctrl+C or Ctrl+D sent alone pass without a question; other keys, such as Backspace, Tab and arrows, and other letters ask, because each program makes something else of them. After Ctrl+C or Ctrl+D, the next text is checked with and without what was on the line before.
- **An open shell remembers.** Text such as `!!`, `!r` or `^old^new` runs an earlier command again, perhaps changed, and rules see only what is typed. The same goes for an alias, a variable (`x=r; ${x}m file`) and for what a program such as Python does with its input. For a guarantee, use a container or a separate account.
- Allow rules do not apply in Plan mode where it forbids something.

Your rules are in `~/.gambit/permission-rules.json`. A repository can share its own in `.gambit/permissions.json`, with `allow`, `ask` and `deny` lists. Its allow rules only count when you [trust the folder](#trusted-folders). Changing that file, or the project's hooks and plugins, always asks. If a rules file cannot be read, Gambit asks about everything until it is fixed.
