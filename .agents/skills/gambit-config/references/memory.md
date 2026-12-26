# Memory Files

Verified against `src/memory/memory-files.ts`, `src/memory/memory-types.ts`, `src/memory/memory-paths.ts`, `src/memory/memory-store.ts`, `src/memory/memory-prompt.ts`, `src/tools/builtins/memory-tool.ts`, `src/app/turn-input.ts`, `src/conversation/conversation-runner.ts`, `src/repl/slash-completions.ts`.

## Location and layout

- Directory: `$GAMBIT_DATA_HOME/memory` (default `~/.gambit/memory`), shared by all projects.
- One markdown file per memory: `<slug>.md`, where the slug is the lowercased name with non-letter/digit runs replaced by `-`, capped at 80 characters (falls back to `note`).
- `MEMORY.md` is a generated human-readable index. It is excluded from the memory scan (case-insensitive); Gambit reads the individual `.md` files, not the index.
- Project-local `.gambit/memory` is legacy data; it is only moved into the user directory by the one-time legacy migration in a trusted workspace. Edit memory under the user data home.

## File format

```markdown
---
name: Prefer small focused commits
description: Keep commits small and focused on one change
type: feedback
updated: 2026-12-26
---
The user asked for small Conventional Commits, one concern per commit.
```

Frontmatter fields:

| Field | Behavior when missing/invalid |
|---|---|
| `name` | Defaults to the file name without `.md`. Case-insensitive matching is used by `/memory forget` and `deleteMemory`, and the same name in the same scope is replaced on save. |
| `description` | Defaults to the first non-empty content line (leading `#`, `>`, `*`, `-`, spaces stripped; whitespace collapsed). If there is no description and no content, the file is ignored. |
| `type` | One of `user`, `feedback`, `project`, `reference`. Anything else defaults to `feedback`. |
| `updated` | `YYYY-MM-DD` string; defaults to the file's modification date. Memories are sorted newest first by this field (then file path). |
| `project` | Optional absolute project root. Present on memories written by Gambit when the type is `project` or `reference`; omitted for global types. A record with `project` applies only in that project. |

- `user` and `feedback` are **global** (apply in every project, written without a `project` field).
- `project` and `reference` are **project-scoped** (written with `project: <git project root>`, the nearest ancestor with `.git`, else the workspace root).
- Body: the memory content after the frontmatter; if empty, the description is used as content.
- Frontmatter is parsed leniently, so hand-written files work: values are single-line (the parser strips one pair of surrounding quotes); `|`/`>` block scalar syntax and block lists are also parsed. Keep `description`/`name` on one line.

## How memories are used

- Before each model turn, Gambit lists the memories that apply (global ones plus those whose `project` matches the current project root) in the system prompt under "Saved memories" (budget about 16,000 chars; `user`/`feedback` bodies are included in full while they fit, otherwise entries are shown as one-liners marked `(more in file)` with a pointer to the memory directory).
- Changes to memory files apply on the **next turn** without a restart.
- Saving a memory writes the file and rewrites `MEMORY.md` (newest first). Deleting a memory removes the file and rewrites `MEMORY.md`.

## Changing memories

Preferred actions:

- **Save:** `writeMemory` tool with `name`, `description`, `type`, `content` (reusing the name of an applicable memory replaces it). Or start a message with `# <note>` in the TUI: it saves a `feedback` memory (global) named after the first 6 words (max 60 chars), taking the description from the content (max 200 chars).
- **List:** `/memory` shows the memories for the current project and the directory path.
- **Forget:** `/memory forget <name>` or the `deleteMemory` tool. Both match the memory name or the file name (`.md` optional) and delete the file plus refresh `MEMORY.md`.
- **Manual file edit:** allowed (the parser tolerates missing fields). Write valid frontmatter with `type` exactly one of the four values, set `project` to the absolute git project root only for project-scoped memories, then update `MEMORY.md` or note that it refreshes on the next save/delete. Never edit `MEMORY.md` expecting it to change behavior; it is only an index.
- Do not put secrets, tokens, or API keys in memory files; the memory content is included in model prompts.

## Example: project-scoped memory

```markdown
---
name: Release checklist
description: Steps to ship a Gambit release in this repository
type: project
updated: 2026-12-26
project: C:/Users/me/DEV/repo
---
Run `bun run release:check` before tagging; it runs typecheck, lint, tests, compile, and smoke checks.
```

The `project` value must match the repository root path used by Gambit (resolved path, case-insensitive on Windows); otherwise the memory will not appear for that project via `MemoryStore.list()`.
