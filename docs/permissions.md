# Permissions

Three things decide what Gambit may do. **Modes** say how much it asks. **Rules** allow, ask about or forbid single things, in every mode. The optional [sandbox](sandbox.md) confines what a command can do once it runs.

## Modes

Gambit starts in **Auto** in a folder you trust, and in **Normal** in any other. `Shift+Tab` goes through Auto, Normal and Plan. `/mode` changes to any of the four, and `--permission-mode` sets it at the start. `gambit -p` runs in Auto unless you set another, and refuses what it would have to ask. Editors start in Normal.

| Mode | Edits files | Runs commands | Name for `/mode` and `--permission-mode` |
|---|---|---|---|
| Normal | Asks | Asks | `Normal` |
| Accept edits | Without asking | Asks, except for those that just read | `acceptEdits` |
| Plan | No. Gambit looks around and hands you a plan first | Only those that just read, such as `git log` | `Plan` |
| Auto | Without asking | Without asking | `Auto-accept` |

Reading and searching files in the folder never asks. Outside of it, Normal and Accept edits ask first; see [Reading outside of the folder](#reading-outside-of-the-folder). Loading web pages, searching the web and tools of MCP servers ask in every mode but Auto.

![In Normal mode Gambit shows a change and asks before it edits the file](images/permission.png)

Commands that just read are those of which Gambit knows that they cannot change or start anything, such as `ls`, `grep`, `git diff` and pipes of them. When in doubt, a command does not count:

- A program counts by its name alone, as in `cat a.txt`, or from `/usr/bin` and `/bin`. `./cat` is a file of the project and does not count.
- `sort *` does not count, because a file can have a name that is an option. `sort -- *.txt` does.
- `git remote show` and `git fetch` do not count, because they connect to a server.

In Plan and Accept edits, these commands run with settings that keep `git` and `rg` from starting other programs. So `git` does not open a bare repository there, one without a working folder, and `rg` ignores a `RIPGREP_CONFIG_PATH` that is not a full path.

In Plan mode you read the plan before anything happens:

![A plan in four steps, to approve or reject](images/plan.png)

## Rules

Rules decide what may run without asking, what always asks, and what never runs. They come before the permission mode and also apply in Auto: deny first, then ask, then allow. Agents and `gambit -p` follow them, too.

When Gambit asks, press `A` to always allow that kind of call in this project. The prompt shows the exact rule it would add. Or manage them yourself:

| Command | Does |
|---|---|
| `/permissions` | List the rules |
| `/permissions deny Bash(git push:*) everywhere` | Forbid pushing in every project |
| `/permissions ask Bash(npm publish:*)` | Always ask about publishing in this project |
| `/permissions allow Edit(docs/**)` | Change files in `docs` without asking |
| `/permissions remove Edit(docs/**)` | Take a rule away |

A change counts from the next call on, also while Gambit works.

| Rule | Covers |
|---|---|
| `Bash(git push:*)` | The command with any arguments. `Bash(npm test)` allows exactly that. |
| `WriteStdin(rm:*)` | [Text typed into a program](#text-typed-into-a-program). `Bash(...)` rules cover it, too |
| `Edit(src/**)` | Every way to change files there, also `write` and `patchFile` |
| `Read(.env)` | Reading, `viewImage`, and results of `grep`, `glob` and `lsp`. Deny and ask rules also cover [commands that name the file](#files-in-commands). Searches leave such a file out, also with an ask rule. The model is told how many an ask rule kept back, and can name one to have you asked. Without a slash, the name counts in any folder; with one, the path starts at the workspace root, `~/` or the root of the disk. |
| `mcp__github`, `mcp__github__create_issue` | A server, or one of its tools |
| `plugin__jira`, `plugin__jira__find` | A plugin, or one of its tools |
| `Agent`, `Agent(reviewer)` | Starting agents, or that one |
| `WebFetch(docs.python.org)` | Loading pages of that site. `*.python.org` stands for the sites below it; deny and ask rules include those anyway. Addresses work, too, also with a port: `localhost:3000`, `[::1]:3000`. |
| `WebSearch` | Searching the web |

- **Allow is strict.** It covers a single simple command. `Bash(git add:*)` does not allow `git add . && rm x`, pipes, redirects, or what the shell first has to work out, such as `$(…)` and `${NAME:-x}`. A plain `$NAME` is fine.
- **Deny and ask are not.** They also find the command in chains, in `$(…)`, behind `sudo` and in `bash -c "…"`.
- **They are guard rails, not a sandbox.** A script can still do what a rule forbids typing, and `Read(.env)` stops `cat .env`, but not `grep -r KEY .`. Keys that Gambit knows are [hidden](#hidden-keys) in what the command prints. The [sandbox](sandbox.md) limits where commands write and whether they use the network, but they can still read everything you can. For code you do not trust, use a container or a separate account.
- **Leaving the sandbox always asks**, also in Auto, unless a rule names that command. See [Running a command outside](sandbox.md#running-a-command-outside).
- **No file tool gets past a deny or ask rule by another name of the file.** These rules also hold when a call names the file through a link, as `~/x`, or in other capitals, on Linux, too. One that begins with `**/`, such as `Read(**/private.md)`, also holds outside of the project. An allow rule covers no more than it says.
- Allow rules do not apply in Plan mode where it forbids something.
- For an agent in a worktree, deny and ask rules hold for its folder and for the project. Allow rules cover what they cover in the project.

### Files in commands

A deny or ask rule for `Read` with a file or folder in parentheses also holds for commands, in every mode. With `/permissions deny Read(.env)`, Gambit cannot run `cat .env`.

- **It counts that the file is named**, not what the command does with it. `git add .env`, `cp .env.example .env` and `git commit -m "ignore .env"` are stopped, too. To decide each time, use `ask` instead of `deny`.
- **Other ways to write the name count as well**: a link to the file, `~/x`, `$HOME/x`, other capitals, and `cd secrets && cat k.txt` with a rule for `secrets/**`.
- **A file that does not exist** only counts when the rule ends in a full name with a dot, such as `.env` or `id.pem`.
- **A command that goes through a folder is not stopped**, such as `grep -r`, `rg` or `tar c .`. Neither is one that does not write out the name, such as `cat .e*`.
- In a command longer than 10,000 bytes, only rules that end in a full name with a dot count.

### Paths on Windows

Rules and file tools take `/c/Users/me/x`, as Git Bash writes it, for `C:/Users/me/x`. File tools refuse a path that could get around a rule, in every mode:

- one on another computer, such as `//server/share/x`, unless the project or your home folder is there;
- a device, such as `CON` or `NUL`;
- a name that ends in a dot or a space or has a `:` in it: to Windows, `.env.` is the file `.env`;
- a link that leads to one of these.

The files of a project that Gambit reads by itself are not read through such a link either, also when you trust the folder. Opening it would connect to the other computer, which can give away your Windows login. A project that is itself on another computer can be used as usual. What happens with such a link:

- `AGENTS.md`, `system.prompt.md`, hooks and plugins behind such a link are not used, and a warning says why.
- Skills, agents, commands, prompt templates and the settings in `.env` are left out without a warning. A file named with `@` is not attached.
- When `.gambit/permissions.json` is behind one, its rules cannot be read, so Gambit [asks about everything](#where-rules-are).
- Keys in such a `.env` are [hidden](#hidden-keys) only once a tool or a command names the file.

### Text typed into a program

Gambit can start [a program in a terminal](guide.md#programs-that-ask-for-something) and type into it. The modes treat what it types like a command. Only reading what the program says never asks.

- `Bash(...)` rules see the whole line, also when it is typed in pieces. So `deny Bash(rm:*)` also stops `rm` in an open shell.
- Once there is a deny or ask rule about commands, only plain text, Enter, Ctrl+C and Ctrl+D pass without a question. Other keys, such as Tab or the arrows, and letters such as `é` ask, because each program makes something else of them.
- Deny and ask rules for `Read` stop typed text that [names the file](#files-in-commands). Gambit does not know which folder an earlier `cd` in that shell led to.
- **Rules see only what is typed.** In an open shell, `!!` runs the last command again, and an alias or a variable can stand for anything. The same goes for what Python does with its input. For a guarantee, use a container or a separate account.

### Where rules are

Your rules are in `~/.gambit/permission-rules.json`. A repository can share its own in `.gambit/permissions.json`, with `allow`, `ask` and `deny` lists. Its allow rules only count when you [trust the folder](#trusted-folders). Changing that file, or the project's hooks and plugins, always asks. If a rules file cannot be read, Gambit asks about everything until it is fixed.

## Auto-review

In Normal and Accept edits mode, Gambit asks about many calls that are plainly harmless. With auto-review, a model looks at each of them first, and only the doubtful ones reach you. It is off by default:

```text
/auto-review on
```

`/auto-review` shows whether it is on, and `/auto-review off` turns it off. Both choices are saved.

The reviewing model answers with **allow**, **ask** or **deny** and a reason. Allowed calls run, and denied ones do not. You see a line for each with the reason, and everything else asks you as before.

![Auto-review allows running the tests and a commit, and denies a push](images/auto-review.png)

- **It only stands in front of a question.** In Auto mode there are none, so it does nothing there. What a rule or a hook wants you to decide still comes to you, and so do [files outside of the folder](#reading-outside-of-the-folder) and everything in Plan mode. Text [typed into a program](#text-typed-into-a-program) is never judged by the reviewer either.
- **`/approve`** allows the call it denied last, once. It runs when the model tries exactly that call again.
- **When in doubt, you are asked:** when the answer makes no sense, the request fails or takes longer than 30 seconds, or the call is longer than 32 KB. After three denials in one turn you are asked as well. With `gambit -p`, where nobody can answer, such a call is refused.
- **What it sees:** the call with all its arguments, the working folder and your last five messages, without attached files. It looks for calls that delete things, leave the folder, send data out, change accounts or settings, publish something, or do what you did not ask for.
- **What it costs:** one request for each call it looks at. They count toward the conversation and its limit, under Auto-review in `/cost`. A cheaper model can do it, with `"autoReviewModel": "<model-id>"` in `~/.gambit/config.json`.

A model can be wrong. Forbid with a [rule](#rules) what must never happen.

## Hidden keys

Gambit looks for keys on your computer and keeps them from the model. Where a command, a file or a search would show one, the model gets a mark with its name, such as `[hidden: STRIPE_API_KEY]`. This is always on, in every mode, and for agents, `gambit -p` and editors as well.

![Gambit changes the port in a .env file. The key in it is shown as a mark, before and after the change](images/hidden-key.png)

It knows the keys in:

- your environment: variables with names such as `GITHUB_TOKEN` or `DB_PASSWORD`, and passwords in addresses;
- `.env` files of the project and of the folders in it, such as `.env.local`, and others when a tool or a command names them. For file tools, a link to one counts as well, whatever it is called. Samples such as `.env.example` do not count;
- the settings of Gambit and its MCP servers, the login of `codex`, `~/.aws`, and what an editor gives to its servers.

What happens then:

- **You are told once** for each key in a conversation. What you type and the files you attach with `@` are looked through, too.
- **Files keep their keys.** When the model changes a file that has a key, the key is put back in the place of its mark. If that is not clear, nothing is written, and the model is told why.
- **Some files stay closed.** No file tool shows or changes `config.json`, `mcp-servers.json` and the saved sign-ins of MCP servers in `~/.gambit`, a file given with `--mcp-config`, the login of `codex`, or `credentials` and `config` in `~/.aws`. Searches leave them out. Commands can still read them.
- **A mark is never used as a key.** A command, or a call of an MCP server or a plugin, that has one in it does not run. Commands can use the key through its variable or its file, as before.
- **Hooks and plugins** get marks, too, and so do saved conversations, exports, memories and `stream-json`. Conversations from before are shown without keys, but their files stay as they are.

**It prevents accidents, and is no protection against a program that wants to give a key away.** Gambit only finds keys it knows, as programs usually print them:

- A value with fewer than 12 characters, or one made of plain words, is not hidden. Neither is a key in any other file, such as `secrets.yml`.
- A key that a command changes, for example with `base64`, is not found.
- The copies of changed files that [undo](guide.md#undo) needs have their keys. They are in the folder of the conversation in `~/.gambit`.

## Trusted folders

![The question whether to trust a folder](images/trust.png)

The first time you open a repository, Gambit asks whether you trust it. Until you do:

- Gambit starts in Normal mode, which asks before edits and commands.
- Its hooks, plugins and allow rules do not count, and [language servers](lsp.md) do not start.
- An `AGENTS.md` or `system.prompt.md` that is a link to a file outside of the project is not read. On Windows, [some links](#paths-on-windows) are not followed in a trusted folder either.

The answer covers the whole repository and is stored in `~/.gambit/trusted-folders.json`; remove an entry there to be asked again. With `-p`, pass `--trust` to trust the folder for that run. Editors using `gambit acp` follow the stored answer.

### Folders inside a repository

Start Gambit in a folder of a repository you trust, such as `packages/web`, and its file tools also reach the rest of that repository. Searches still begin in your folder. For changes outside of it:

- Only Auto makes them without asking. Accept edits, and rules that allow edits, count for your folder alone.
- Auto asks as well where commands are not free: for an agent or a skill without `Bash`, or with a rule that denies or asks about all commands.
- With the [sandbox](sandbox.md) on, or with `--allowed-tools`, the rest of the repository is only read.
- `deny` and `ask` rules hold everywhere in the repository.

When you do not trust the repository, or when it contains your home folder or Gambit's own data, the rest of it counts as outside: file tools change nothing there, and read it as described below.

### Reading outside of the folder

`read`, `grep` and `glob` can also open files elsewhere on the disk, such as another project or a log in `/var/log`. Your folder, the rest of a repository you trust, installed skills and saved memories are free. For everything else:

- Auto and Plan read it without asking. Normal and Accept edits ask, and the question names the file or folder that would be opened, also when the model names a link to it.
- Auto and Plan ask as well where commands are not free: with a rule that denies or asks about all commands, where only some commands are allowed, or when the [sandbox](sandbox.md) is on but does not work. With the sandbox on, they also ask about `/proc`, `/run` and `/dev` on Linux.
- An agent without `Bash`, such as `explorer`, cannot read there, and you are not asked. The same goes for a run with `--allowed-tools` that does not list `Bash`.
- `gambit -p` refuses what it would have to ask about.
- `deny` and `ask` rules hold everywhere: `/permissions deny Read(~/private/**) everywhere`. An `allow` rule does not spare you the question.
- A search there ends after 30 seconds and leaves out files over 50 MB. The model is told about both. `/proc`, `/sys` and `/dev` are never searched.

What is read goes to the provider of your model. [Files with keys](#hidden-keys) stay closed. `edit`, `write` and `patchFile` change nothing there.

### Images outside of the folder

Commands often leave screenshots and plots in folders such as `/tmp`. `viewImage` can open images there, and anywhere else on the disk. An image it opens is sent to the provider of your model, so it asks more often than `read`:

- It asks about an image that is not in one of the places that are [free](#reading-outside-of-the-folder).
- The question names the file that would be opened, also when the model names a link to it.
- Only Auto opens it without asking, and it asks as well where commands are not free. Plan asks, too. `gambit -p` refuses what it would have to ask about.
- `deny` and `ask` rules hold everywhere: `/permissions deny Read(~/Pictures/**) everywhere`.
