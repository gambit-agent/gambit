# Sandbox

Gambit's permission rules and modes decide whether a call may run. They do not confine a program
that runs. The command sandbox does: when it is on, every command the model starts with `bash` runs
inside the operating system's sandbox, which limits where it can write, which other processes and
local services it can reach, and whether it reaches the network.

It is **off by default**. Turn it on in `~/.gambit/config.json` (or `$GAMBIT_DATA_HOME/config.json`):

```json
{
  "sandbox": true
}
```

Or set the folders and the network yourself:

```json
{
  "sandbox": {
    "enabled": true,
    "network": false,
    "writable": ["/var/build", "../sibling-project"]
  }
}
```

| Entry | Default | Meaning |
|---|---|---|
| `enabled` | `false` | `sandbox: true` is the same as `"enabled": true` |
| `network` | `false` | Whether sandboxed commands may use the network |
| `writable` | `[]` | More folders commands may write, absolute or from the workspace root |

## What a command may do

- **Write** in the workspace (for an agent in a worktree, its worktree), the system's temporary
  folders (`/tmp`, `/var/tmp`, `$TMPDIR` and the like on Linux; `/private/tmp`,
  `/private/var/tmp`, `/var/folders/...` and `$TMPDIR` on macOS), and the folders in `writable`.
- **Read** everywhere. Deny rules about reading are still guard rails of the tools, not of programs
  a command starts.
- **Never write** `.git/hooks`, `.git/config`, `.git/commondir`, `.git/config.worktree`,
  `.git/info` or `.gambit` inside the workspace: they hold hooks, git settings, attributes and
  project customization that run code outside the sandbox later. Links, hard links and other
  spellings of those paths do not get around this, and the folders above them (`.git`, and the
  workspace itself) cannot be renamed away to make a new one. In a folder without a repository,
  `.git` itself stays read-only, so `git init` fails. The rest of an existing `.git` stays
  writable, so `git add` and `git commit` work in the workspace.
- **Not create Unix domain or vsock sockets** (`socket(AF_UNIX)` and `socket(AF_VSOCK)` get `EPERM`;
  `socketpair` still works) and **not use `io_uring`** (`io_uring_setup`, `io_uring_enter` and
  `io_uring_register` get `EPERM`). `/run` is hidden, and `DBUS_SESSION_BUS_ADDRESS`,
  `SSH_AUTH_SOCK`, `XDG_RUNTIME_DIR` and `TMUX` are dropped, so systemd, D-Bus, tmux, ssh and gpg
  agents, docker, the host of a virtual machine and Windows programs under WSL are out of reach.
- **No capabilities, also for root.** Commands run in a user namespace of their own where the system
  allows one, without any capability, and `/proc/sys` is read-only. So root cannot mount the
  read-only folders writable. Root also loses its power over files of others: in a project that
  belongs to another user, the sandbox is not available, and Gambit says so.
- **Not reach processes outside**, and leave nothing behind: commands get their own pid, IPC and
  UTS namespaces, so they cannot signal other processes, and children they start (including with
  `nohup ... &`) end with the command. On macOS Gambit ends them itself, except those that move to a
  session of their own. A new terminal session keeps `/dev/tty` away. Time limits and
  stopping end the whole tree.
- **Use the network** only when `network` is true. It is off by default; when on, `/etc/resolv.conf`
  is bound back over the hidden `/run` so name resolution works.
- **Gambit's data folder is read-only** inside the sandbox whenever it lies in a writable folder
  (such as `/tmp`): settings, permissions, conversations and the sandbox's own bookkeeping stay
  out of reach. The one exception is an agent's own worktree folder when it lies inside the data
  folder, which stays writable with its own protected paths read-only on top.
- **One spelling only.** On a disk that finds `.git` also as `.GIT` or `GIT~1`, such as `/mnt/c` under
  WSL, read-only mounts protect one of the names and not the others. The sandbox is not available
  for a project there; move it to a disk of Linux. This was not tried on macOS, whose disks usually
  ignore case too.
- **A repository where there is none.** A folder with `HEAD`, `objects` and `refs` in it is a git
  repository even without `.git`, and its `config` can start programs. Gambit's own git calls do not
  take it for one, but your own `git status` in that folder would. When a command leaves one in the
  workspace folder, its result says so; nothing is deleted. The same goes for a nested repository in
  a subfolder, about which nothing is said: your own git runs in it what its config says.
- **Symlinked protected paths refuse the sandbox.** If `.git`, `.git/hooks`, `.git/config`,
  `.git/commondir`, `.git/config.worktree`, `.git/info` or `.gambit` is a symbol link, Gambit does
  not start the command and says which path is a link. A `writable` folder that does not exist is
  left out instead of making every command fail; the workspace itself is required.
- **Long commands:** one argument of a sandboxed command may hold at most 120,000 bytes; a longer
  one is refused with a clear message asking for the text to be put in a file, rather than hitting
  the system's 128 KiB argument limit inside the wrapper.

These rules cover everything the model starts with `bash`: foreground commands, `background: true`,
commands of agents (including agents in worktrees), and commands a `runScript` or workflow runs.
Commands you type after `!`, your own hooks, and Gambit's own file tools are not inside this
sandbox; the file tools already stay within the workspace, never change what is in `.git`, and ask
before they change hooks, plugins or rules in `.gambit`. In an agent's worktree, the worktree is
the writable folder; its git metadata lives in the main repository, outside the writable folders, so
`git status` and `git diff` work there while `git add` and `git commit` fail unless the main
repository is added to `writable`.

## By system

| System | How it is enforced | When it is not available |
|---|---|---|
| Linux (tested) | [bubblewrap](https://github.com/containers/bubblewrap) (`bwrap`), found on `PATH`: a read-only root with writable binds for the folders above, `/run` as an empty tmpfs, `.git` mounted on itself so it cannot be renamed, the protected paths read-only on top; a user namespace without capabilities, a pid namespace, a read-only `/proc/sys`, new terminal session and unset service variables; a network namespace when `network` is off; and a seccomp filter that refuses Unix and vsock sockets, `io_uring` and foreign/x32 architectures | `bwrap` is not installed; the only `bwrap`, `bash` or `git` on `PATH` is in a folder that commands may write; the project is on a disk that ignores case; or `bwrap` is installed but cannot start a sandboxed command with the real arguments and filter (for example when unprivileged user namespaces are disabled). Install bubblewrap from your distribution |
| macOS (**not yet tested**) | `/usr/bin/sandbox-exec` with a generated seatbelt profile. Only that path counts, not one on `PATH`. The profile denies hooks, filters, external diff, `file-link` to protected paths, renaming the folders above them, and network when off; it allows no Mach lookups, so `launchctl` and `osascript` cannot reach services | `/usr/bin/sandbox-exec` is missing or cannot start a sandboxed command |
| Windows | Nothing. Windows cannot confine a command's writes, processes and network without replacing the user's token and folder permissions, so Gambit does not claim a sandbox there | Always |

`/sandbox` shows the state, the writable folders, the protected paths, the network setting, and why
the sandbox is not available on this machine. Gambit probes the sandbox program with the real
generated profile, flags and filter when it starts, and never shows a protection that is not in
force. macOS enforcement is marked as not yet tested there.

### Programs on `PATH`

With the sandbox on, Gambit looks for `bwrap`, `bash` and `git` once, when it starts, and uses their
full paths from then on. Those in the workspace, in a temporary folder or in a `writable` folder do
not count: a project often has a folder on `PATH`, such as an active `.venv/bin`, and a command could
put its own `git` there for Gambit to run outside. `PATH` itself stays as it is for the programs that
Gambit starts. Language servers and filters of git are therefore still found along `PATH`.

### Placeholders for missing protected paths

Bubblewrap mounts read-only paths over the real ones. For a protected path that does not exist
(`.git` in a folder without a repository, `.git/commondir` or `.git/config.worktree`, `.git/hooks`,
`.git/info`, `.gambit`), Gambit creates a temporary placeholder for the duration of the command and
removes it afterwards, so the workspace is left as it was. A missing `.git/commondir` placeholder
says `.`, the repository's own `.git` folder, so git inside the sandbox behaves as usual while the
file stays read-only, and a copy of the project made meanwhile is a repository of its own. With a `.git` file (a worktree), the file stays read-only and its real git
folder is outside the writable roots.

Commands of one workspace, including those of another Gambit process, share their placeholders. A
short exclusive lock decides whether `.git` is a repository or a placeholder from an earlier command
(a `.git` listed in the `.made` file is a placeholder, not a repository) and creates placeholders; a
shared lock then keeps them until the last command ends. `finish` removes only the known placeholder
paths of this workspace, deepest first, and only when nobody else holds the shared lock. The `.made`
list, the locks, the seccomp filter and `resolv.conf` live in Gambit's data folder, which is mounted
read-only, and they are never treated as placeholders to create.

### When the setting is on but there is no sandbox

A command is never silently run unconfined. It is refused, and the model is told why. If the model
needs that one command without the sandbox, it calls `bash` again with `unsandboxed: true` and a
reason, which asks you.

## Gambit's own git calls

Gambit reads git with hardened calls (`gambit.sandbox.run_git_in`), whether the sandbox is on or not.
Nothing that the settings of a repository name is started:

| What | How |
|---|---|
| Monitor, hooks, pager | `core.fsmonitor=false`, `core.hooksPath=/dev/null`, `core.pager=cat` |
| Filters | `--attr-source` with Git's empty tree and `core.attributesFile=/dev/null` |
| External diff and textconv | `--no-ext-diff --no-textconv` on `diff` and `show` |
| Programs that check signatures | `log.showSignature=false` |
| Programs that connect to a remote | `GIT_ALLOW_PROTOCOL=none`: also an object that is missing is not fetched |
| Settings of nested repositories | `--ignore-submodules=dirty` on `diff` and `status`: a new commit in a submodule is told, changed files in it are not |
| Files that look like a repository | `safe.bareRepository=explicit` (git 2.38) |

Nothing Gambit does itself needs a remote. In a partial clone (`git clone --filter`), `/review` of
older commits can therefore fail with `could not fetch ... from promisor remote`; look at them once
with your own git, which fetches what is missing.

When git refuses `--attr-source` itself (older git says `unknown option`, and a SHA-256
repository says `bad --attr-source`), the call is made once more without that option and with every
configured filter driver stopped through `GIT_CONFIG_COUNT` (git 2.31 or newer), which keeps driver
names with a `=` in them whole. Settings you pass that way yourself are kept.

The worktree of an agent is the exception. `git worktree add` and `git add` for it follow attributes
and filters as your own git does, or files of Git LFS would arrive as pointers and scripts with the
wrong line ends. Neither a sandboxed command nor the file tools can change
`.git/config`, so these filters are your own.
Monitors and hooks stay off, also hooks that are named in the settings (git 2.54), and filters of
repositories nested in the worktree do not run. A filter is still found along `PATH`: if a folder of
the project is on it, give filters a full path.

Your own git commands (in `bash`, `!` or hooks) are not changed and keep your hooks. The sandbox
also makes `.git/info` read-only, so the model cannot write `.git/info/attributes`; an existing
`.git/info/attributes` is treated as the user's local configuration.

## Running one command outside the sandbox

When a sandboxed command fails, its result tells the model that it ran in the sandbox and how to ask
to run it outside. The model can call `bash` with `unsandboxed: true` and a `reason`.

That always asks you, in every permission mode including **Auto**: the question shows the reason.
It is allowed without asking only when a rule explicitly allows that command by naming it, such as
`Bash(npm install:*)` or `Bash(npm test)`. A broad rule is not enough: `Bash`, `Bash(*)`,
`Bash(*:*)`, `Bash(:*)` and `Bash(**)` all count as broad. A hook's allow is not enough either, and
with no user to ask (`gambit -p`) it is refused.

```text
/permissions allow Bash(npm publish:*)    # lets that one command run without asking, sandbox too
```

## What this does not cover

- **Per-site network rules or a proxy.** Network is only on or off. The place for a richer network
  policy is where the sandbox arguments and profile are built: `gambit.sandbox.invocation`
  (`blood/sandbox/lib.blood`).
- **Credential masking.** A command can read files you can read, including your home folder and
  `~/.gambit`. Reading is allowed everywhere by design; deny rules of `read` do not stop a program.
- **Commands outside the model's `bash`.** `!` commands and hooks run with your account, outside
  the sandbox.
- **MCP servers and language servers.** They run with your account, outside the sandbox. While the
  sandbox is on, the model can therefore only add an MCP server (`add-mcp-server`) after asking you,
  in every mode. A language server can run code of the project, such as the build script of a Rust
  crate with `rust-analyzer`; `"lsp": false` in `config.json` turns them off.
- **macOS enforcement** has not been run on a Mac yet; only its generated profile and arguments are
  tested on every system, and `/sandbox` says so.
- **Code you run elsewhere.** Run untrusted code in a container or as a separate user.
