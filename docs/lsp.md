# Language servers

A language server knows a project's code the way an editor does. Gambit uses the ones you have installed, for two things:

- **Errors after a change.** When Gambit edits a file, the server checks it, and the model hears of errors before its next step. If some turn up after it has finished, it goes back to work, twice at most.
- **Finding code.** The model gets the tool `lsp`: definitions, uses, implementations, types and docs of a name, the symbols of a file or project, and the problems in a file.

![An error found right after an edit, and fixed](images/language-server.png)

`/lsp` shows which servers there are and how they stand.

## Servers

Gambit does not install any. These work without setup as soon as the program is on your `PATH`:

| Language | Program | How to get it |
|---|---|---|
| TypeScript, JavaScript | `typescript-language-server` | `npm install -g typescript-language-server typescript` |
| Python | `pyright-langserver` | `npm install -g pyright` |
| Go | `gopls` | `go install golang.org/x/tools/gopls@latest` |
| Rust | `rust-analyzer` | `rustup component add rust-analyzer` |
| C, C++ | `clangd` | With LLVM |
| Blood | `blood lsp` | With Blood |

Others go in `~/.gambit/lsp-servers.json`, which can also change these:

```json
{
  "servers": {
    "php": {
      "command": "intelephense",
      "args": ["--stdio"],
      "extensions": [".php"],
      "rootFiles": ["composer.json"]
    },
    "rust": { "enabled": false }
  }
}
```

| Entry | |
|---|---|
| `command`, `args`, `env` | How to start it. It has to speak over standard input and output |
| `extensions` | The files it is for |
| `rootFiles` | One of these in the project, or in a folder right below, means that the server is of use there. Without it, it always is |
| `initializationOptions` | What the server's own docs call settings or initialization options |
| `enabled` | `false` turns it off |

`"lsp": false` in `config.json` turns all of them off. Changes apply after a restart.

## Good to know

- **Trust.** Servers run code of the project, such as build scripts, so they only start in a [trusted folder](permissions.md#trusted-folders).
- **When they run.** A server starts with the first change or question it is needed for, serves the conversation and all its agents, and ends after 10 minutes without use. Some take a lot of memory.
- **Speed.** After a change Gambit waits for the errors, for about a second at most. The wait gets shorter for a server that does not answer in time, and errors that come later are told with the next step.
- **Limits.** Only errors in the files that were changed are told, not warnings, and not what a change breaks in other files. Changes by commands are not noticed. Agents in a worktree of their own have no server, and files over 2 MB are left out.
- **Rules.** `Read` rules hold here, too: files that must not be read are neither asked about nor shown.
