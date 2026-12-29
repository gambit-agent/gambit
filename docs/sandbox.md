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
- **Not create Unix domain sockets** (`socket(AF_UNIX)` gets `EPERM`; `socketpair` still works) and
  **not use `io_uring`** (`io_uring_setup`, `io_uring_enter` and `io_uring_register` get `EPERM`).
  `/run` is hidden, and `DBUS_SESSION_BUS_ADDRESS`, `SSH_AUTH_SOCK`, `XDG_RUNTIME_DIR` and `TMUX`
  are dropped, so systemd, D-Bus, tmux, ssh and gpg agents, docker and Windows programs under WSL
  are out of reach.
- **Not reach processes outside**, and leave nothing behind: commands get their own pid, IPC and
  UTS namespaces, so they cannot signal other processes, and children they start (including with
  `nohup ... &`) end with the command. A new terminal session keeps `/dev/tty` away. Time limits and
  stopping end the whole tree.
- **Use the network** only when `network` is true. It is off by default; when on, `/etc/resolv.conf`
  is bound back over the hidden `/run` so name resolution works.
- **Gambit's data folder is read-only** inside the sandbox whenever it lies in a writable folder
  (such as `/tmp`): settings, permissions, conversations and the sandbox's own bookkeeping stay
  out of reach. The one exception is an agent's own worktree folder when it lies inside the data
  folder, which stays writable with its own protected paths read-only on top.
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
sandbox; the file tools already stay within the workspace. In an agent's worktree, the worktree is
the writable folder; its git metadata lives in the main repository, outside the writable folders, so
`git status` and `git diff` work there while `git add` and `git commit` fail unless the main
repository is added to `writable`.

## By system

| System | How it is enforced | When it is not available |
|---|---|---|
| Linux (tested) | [bubblewrap](https://github.com/containers/bubblewrap) (`bwrap`), found on `PATH`: a read-only root with writable binds for the folders above, `/run` as an empty tmpfs, `.git` mounted on itself so it cannot be renamed, the protected paths read-only on top; a pid namespace, new terminal session and unset service variables; a network namespace when `network` is off; and a seccomp filter that refuses Unix sockets and foreign/x32 architectures | `bwrap` is not installed, or it is installed but cannot start a sandboxed command with the real arguments and filter (for example when unprivileged user namespaces are disabled). Install bubblewrap from your distribution |
| macOS (**not yet tested**) | `/usr/bin/sandbox-exec` with a generated seatbelt profile. Only that path counts, not one on `PATH`. The profile denies hooks, filters, external diff, `file-link` to protected paths, renaming the folders above them, and network when off; it allows no Mach lookups, so `launchctl` and `osascript` cannot reach services | `/usr/bin/sandbox-exec` is missing or cannot start a sandboxed command |
| Windows | Nothing. Windows cannot confine a command's writes, processes and network without replacing the user's token and folder permissions, so Gambit does not claim a sandbox there | Always |

`/sandbox` shows the state, the writable folders, the protected paths, the network setting, and why
the sandbox is not available on this machine. Gambit probes the sandbox program with the real
generated profile, flags and filter when it starts, and never shows a protection that is not in
force. macOS enforcement is marked as not yet tested there.

### Placeholders for missing protected paths

Bubblewrap mounts read-only paths over the real ones. For a protected path that does not exist
(`.git` in a folder without a repository, `.git/commondir` or `.git/config.worktree`, `.git/hooks`,
`.git/info`, `.gambit`), Gambit creates a temporary placeholder for the duration of the command and
removes it afterwards, so the workspace is left as it was. A missing `.git/commondir` placeholder
points at the repository's own `.git` folder, so git inside the sandbox behaves as usual while the
file stays read-only. With a `.git` file (a worktree), the file stays read-only and its real git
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

Gambit reads git with hardened calls (`gambit.sandbox.git_command_in` / `run_git_in`), whichever
sandbox setting is on: `-c core.fsmonitor=false`, `-c core.hooksPath=/dev/null`,
`-c core.attributesFile=/dev/null`, `-c core.pager=cat`, `--attr-source=4b825dc...` (Git's empty
tree), and `--no-ext-diff --no-textconv` on `diff` and `show` wherever their subcommand sits,
including after `-c` settings. There is no extra git process on the normal path.

When git refuses `--attr-source` itself — old git says `unknown option` and a SHA-256 repository
says `bad --attr-source` — the call is made once more without that option and with every configured
filter driver stopped through `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_n` and `GIT_CONFIG_VALUE_n`
(`filter.<name>.clean=`, `.smudge=`, `.process=`, `.required=false`). Passing these through the
environment keeps a driver name with `=` in it whole (git 2.31 or newer). Only error text naming
`attr-source` causes the second run; any other failure is returned as it is. Monitoring, hooks,
`diff.external`, textconv and `filter.*` commands therefore do not run during Gambit's own git
reads, and a new repository or `.git/commondir` cannot fool them.

Git checks `--attr-source` before changing anything for `add`, but `worktree add -b` creates the
new branch before it reads attributes and fails. The retry for that command uses `-B` on the same
branch, which resets the branch the failed run just made, so creating a worktree also works on old
Git and in SHA-256 repositories. What is left on older Git or SHA-256: attributes from
`.gitattributes` still apply to Git's non-command features such as `eol`, `ident` and
`working-tree-encoding`; they do not run programs.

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
- **macOS enforcement** has not been run on a Mac yet; only its generated profile and arguments are
  tested on every system, and `/sandbox` says so.
- **Code you run elsewhere.** Run untrusted code in a container or as a separate user.
