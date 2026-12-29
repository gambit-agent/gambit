# Sandbox

Gambit's permission rules and modes decide whether a call may run. They do not confine a program
that runs. The command sandbox does: when it is on, every command the model starts with `bash` runs
inside the operating system's sandbox, which limits where it can write and whether it reaches the
network.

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
- **Never write** `.git/hooks`, `.git/config` or `.gambit` inside the workspace: they hold hooks,
  git settings and project customization that run outside the sandbox later. Links and other
  spellings of those paths do not get around this, and the folders above them (`.git`, and the
  workspace itself) cannot be renamed away to make a new one; the rest of `.git` stays writable.
- **Use the network** only when `network` is true. It is off by default.

These rules cover everything the model starts with `bash`: foreground commands, `background: true`,
commands of agents (including agents in worktrees) and commands a `runScript` or workflow runs.
Commands you type after `!`, your own hooks, and Gambit's own file tools are not inside this
sandbox; the file tools already stay within the workspace.

## By system

| System | How it is enforced | When it is not available |
|---|---|---|
| Linux | [bubblewrap](https://github.com/containers/bubblewrap) (`bwrap`), found on `PATH`: a read-only root with writable binds for the folders above, then the protected paths read-only on top, and a private network namespace when `network` is off | `bwrap` is not installed, or it is installed but cannot start a sandboxed command (for example when unprivileged user namespaces are disabled). Install bubblewrap from your distribution |
| macOS | `/usr/bin/sandbox-exec` with a generated seatbelt profile. Only that path counts, not one on `PATH` | `/usr/bin/sandbox-exec` is missing or cannot start a sandboxed command |
| Windows | Nothing. Windows cannot confine a command's writes and network without replacing the user's token and folder permissions, so Gambit does not claim a sandbox there | Always |

`/sandbox` shows the state, the writable folders, the protected paths, the network setting, and why
the sandbox is not available on this machine. Gambit probes the sandbox program when it starts and
never shows a protection that is not in force.

### When the setting is on but there is no sandbox

A command is never silently run unconfined. It is refused, and the model is told why. If the model
needs that one command without the sandbox, it calls `bash` again with `unsandboxed: true` and a
reason, which asks you.

With bubblewrap, a missing `.gambit` folder, `.git/hooks` folder (only when `.git` is a folder) or
`.git/config` file is created empty in the workspace so it can be mounted read-only; nothing under
`.git` is created when there is no `.git` folder. A `.git` file, as in a worktree, is left alone: the
real git folder of a worktree is outside the writable roots.

## Running one command outside the sandbox

When a sandboxed command fails, its result tells the model that it ran in the sandbox and how to ask
to run it outside. The model can call `bash` with `unsandboxed: true` and a `reason`.

That always asks you, in every permission mode including **Auto**: the question shows the reason.
It is allowed without asking only when a rule explicitly allows that command by naming it, such as
`Bash(npm install:*)` or `Bash(npm test)`. A broad `Bash` or `Bash(*)` rule is not enough, a hook's
allow is not enough, and with no user to ask (`gambit -p`) it is refused.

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
- **Code you run elsewhere.** Run untrusted code in a container or as a separate user.
