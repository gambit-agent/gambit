# Sandbox

[Permission modes and rules](permissions.md) decide whether a command may run. They do not limit what it does then: `npm install` can start scripts that write anywhere or send files away. The sandbox does. With it, the operating system confines every command that Gambit runs to your project and keeps it off the network.

| System | |
|---|---|
| Linux, WSL | Works, with [bubblewrap](https://github.com/containers/bubblewrap) |
| macOS | Hardly tested. Gambit's own tests of it pass on a Mac, but nobody has worked with it yet. `/sandbox` still calls it "not yet tested" |
| Windows | **There is none.** Leave the setting off there, or every command is refused until you allow it to run without the sandbox. Use WSL, a container or a separate account instead |

## Turn it on

It is **off by default**.

1. On Linux, install bubblewrap: `sudo apt install bubblewrap`, `sudo dnf install bubblewrap`, or the same with the package manager you have. macOS brings what it needs.
2. Put this into `~/.gambit/config.json`:

   ```json
   { "sandbox": true }
   ```

3. Start Gambit again and type `/sandbox`. It says whether the sandbox works, which folders commands may write, and if not, why.

To open more, write it like this:

```json
{
  "sandbox": {
    "enabled": true,
    "network": true,
    "writable": ["/var/build", "../sibling-project"]
  }
}
```

| Entry | Default | Meaning |
|---|---|---|
| `enabled` | `false` | `"sandbox": true` is the same as `"enabled": true` |
| `network` | `false` | Whether commands may use the network. It is all or nothing: there are no rules for single sites |
| `writable` | `[]` | More folders that commands may write, in full or from the project folder. One that does not exist is left out |

## What a command may do

- **Write** in the project folder, in temporary folders such as `/tmp`, and in the folders of `writable`. An agent in a [worktree](agents.md#batches-scripts-and-workflows) writes in its worktree instead of the project.
- **Read** everything you can read, also your home folder and keys in it. Without the network it cannot send them anywhere, but what a command prints goes to your provider. Only [keys that Gambit knows](permissions.md#hidden-keys) are hidden in it.
- **Use the network** only with `"network": true`.
- **Not change what runs code later:** `.gambit`, and in `.git` the hooks and settings (`hooks`, `config`, `info` and the like). `git add` and `git commit` work. `git init` does not, because a project without a repository must not get one from inside.
- **Not reach other programs:** it cannot stop them, and what it starts itself ends with it.

It holds for all commands of the model, also in the background, [in a terminal](guide.md#programs-that-ask-for-something), of agents, scripts and workflows, and for the shell commands in [your own commands](guide.md#your-own-commands).

It does **not** hold for:

- Commands you type after `!`, and your hooks and plugins.
- [MCP servers](mcp.md) and [language servers](lsp.md). They run with your account. A language server can run code of the project, such as build scripts; `"lsp": false` in `config.json` turns them off. While the sandbox is on, Gambit asks before it adds an MCP server, in every mode.
- Gambit's own tools for files. They change files only in the folder you started Gambit in, even when it is part of a larger repository, never change what is in `.git`, and ask before they change hooks, plugins or rules in `.gambit`.

## Running a command outside

Some commands cannot work inside, such as `npm install` without the network. Gambit is told that the sandbox may be the reason, and can ask to run that one command outside. You see the command and the reason.

This asks you in every mode, also in Auto. With `gambit -p` nobody can answer, so it is refused. To allow a command for good, name it in a [rule](permissions.md#rules):

```text
/permissions allow Bash(npm install:*)
```

A rule for all commands, such as `Bash` or `Bash(*)`, is not enough, and neither is the yes of a hook.

If the sandbox is on but cannot work on this computer, commands are refused in the same way. None ever runs unprotected without you knowing.

## What it is not

- It does not hide files or keys: commands can read them.
- It is not made for code you do not trust at all. Use a container or a separate account for that.
- What Gambit leaves in the project can still run later, when you or your tools run it: a changed `package.json`, a test, a `Makefile`. Look at the changes before you do.

## When it does not work

`/sandbox` names the reason. The usual ones on Linux:

| Reason | What to do |
|---|---|
| `bwrap` is not installed | Install bubblewrap |
| `bwrap` cannot start a command | The system may forbid user namespaces to normal users, which some distributions do. Allow them, or use a container |
| The only `bwrap`, `bash` or `git` on `PATH` is in a folder that commands may write | A command could replace it. Install it for the whole system |
| The disk finds `.git` also as `.GIT`, such as `/mnt/c` under WSL | Move the project to a disk of Linux |
| Gambit runs as root, and the project belongs to somebody else | Run Gambit as that user |

Two more things can go wrong with a single command:

- `.git`, `.gambit` or one of the protected files in them is a symbolic link. Gambit then refuses the command and names the link.
- The command is longer than 120,000 bytes. Put the long text into a file.

In a worktree of an agent, `git status` and `git diff` work, but `git add` and `git commit` need the main repository in `writable`, because git keeps the data of a worktree there.

If a command leaves files called `HEAD`, `objects` and `refs` in the project folder, the result warns you: together they look like a git repository, whose settings your own `git` would follow. Delete them unless you want them. Gambit does not notice this in subfolders.

## In detail

For those who want to know how it is built. The code is in `blood/sandbox/`.

### Linux

`bwrap` gets a read-only view of the whole disk, with the writable folders on top and the protected paths read-only on top of those.

- Commands have user, process, IPC and host name spaces of their own, and without the network also one for that. They have no capabilities, also as root, and `/proc/sys` is read-only.
- `/run` is empty, and `DBUS_SESSION_BUS_ADDRESS`, `SSH_AUTH_SOCK`, `XDG_RUNTIME_DIR` and `TMUX` are not set. A seccomp filter refuses new Unix and vsock sockets, `io_uring`, and system calls of other architectures. So systemd, D-Bus, tmux, the agents of ssh and gpg, Docker and Windows programs under WSL are out of reach, also with the network on.
- Protected in `.git` are `hooks`, `config`, `commondir`, `config.worktree` and `info`. `.git` itself cannot be renamed. In a folder without a repository, `.git` as a whole is protected.
- Where a protected path does not exist, Gambit puts an empty one there while the command runs and removes it afterwards. Several commands and several Gambits share these.
- Gambit's data folder is read-only when it lies in a writable folder. Only the worktree of an agent in it can be written.

### macOS

`/usr/bin/sandbox-exec` gets a profile that forbids everything but reading, starting programs, and writing in the folders above. Protected paths, hard links to them and renaming the folders above them are refused, and so are the services of macOS, which `launchctl` and `osascript` need.

- There is no seccomp filter and no hidden `/run`. Without the network, a command can make a Unix socket but not connect it. **With `"network": true`, expect that it also reaches services on your Mac that listen on such a socket, such as Docker or the ssh agent.**
- Most Macs have disks that ignore capital letters. Whether another spelling of a protected path gets around the profile there has not been tried.

### Programs that Gambit starts itself

With the sandbox on, Gambit looks for `bwrap`, `bash` and `git` once, when it starts, and uses their full paths from then on. Those in a folder that commands may write do not count. A command could otherwise put its own `git` into a folder on `PATH`, such as `.venv/bin`, for Gambit to run outside. Language servers and filters of git are still found along `PATH`.

### Gambit's own git calls

Gambit runs `git` for `/review`, `/diff` and to tell the model what has changed. These calls start nothing that a repository names in its settings, with the sandbox and without it:

| What | How |
|---|---|
| Monitor, hooks, pager | `core.fsmonitor=false`, `core.hooksPath=/dev/null`, `core.pager=cat` |
| Filters | `--attr-source` with git's empty tree, and `core.attributesFile=/dev/null` |
| External diff and textconv | `--no-ext-diff --no-textconv` on `diff` and `show` |
| Programs that check signatures | `log.showSignature=false` |
| Programs that connect to a remote | `GIT_ALLOW_PROTOCOL=none` |
| Settings of nested repositories | `--ignore-submodules=dirty` on `diff` and `status`. A new commit in a submodule is told, changed files in it are not |
| Files that look like a repository | `safe.bareRepository=explicit` (git 2.38) |

- When git does not know `--attr-source`, the call is made again without it and with every filter turned off through `GIT_CONFIG_COUNT` (git 2.31).
- In a partial clone (`git clone --filter`), `/review` of older commits can fail with `could not fetch ... from promisor remote`. Look at them once with your own git, which fetches what is missing.
- Making the worktree of an agent is the exception: `git worktree add` and `git add` follow your filters, or files of Git LFS would arrive as pointers. Hooks and monitors stay off there, too.

- `/review` of a pull request is the other one: `git ls-remote` and `git fetch` have to connect, with the programs and logins your settings name. That only happens when you ask for it, in a folder you trust. Hooks stay off, and git does not ask for a password in the terminal. Files from a fork are written without filters. When GitHub's `gh` is installed, it is asked about the pull request, unless it lies inside of the repository.

Git in `!` commands, hooks and the commands of the model is not changed, with one exception: in Plan and Accept edits, [commands that just read](permissions.md#modes) get the settings above for the monitor, the pager, signatures and files that look like a repository.
