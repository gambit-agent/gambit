# Slash Commands, Prompt Templates, and Skills

Verified against `src/lib/slash-command/*`, `src/lib/slashCommands.ts`, `src/app/turn-input.ts`, `src/lib/slash-command-format.ts`, `src/lib/promptTemplates.ts`, `src/lib/skills.ts`, `src/lib/frontmatter.ts`, `src/tools/tool-restriction.ts`, `src/repl/slash-completions.ts`, `src/repl/help.ts`, `src/repl/command-router.ts`.

## Custom slash commands

### Discovery

- Project: `<workspace>/.gambit/commands/**/*.md`
- User: `$GAMBIT_DATA_HOME/commands/**/*.md` (default `~/.gambit/commands/**/*.md`)
- All `.md` files recursively (dotfiles included, symlinks not followed).
- The command id is the path relative to the commands directory without `.md`. A file in a subfolder gets a namespace: `review/security.md` -> id `review/security`, invoked as `/review/security`. A unique bare name (`/security`) also resolves; an ambiguous bare name errors and lists the full ids.
- Project commands shadow user commands by file name (`command.name`): a project command with the same base name hides the user command even if namespaces differ.
- Built-in command names take precedence over custom commands. Do not create custom commands named `help`, `clear`, `model`, `connect`, `themes`, `sidebar`, `mcp`, etc. - they will not be reachable.
- Loaded fresh when executed; listings/autocomplete use a 5-second cache.

### Frontmatter

```markdown
---
description: Review the current diff for security problems
argument-hint: "[path]"
allowed-tools: Read, Grep, Bash(git diff:*)
model: anthropic:claude-sonnet-4-5
disable-model-invocation: true
---
Review $1 for security issues. Focus: $ARGUMENTS.
```

| Key | Notes |
|---|---|
| `description` | Shown in `/help`, listings, and the model's `slashCommand` tool. If omitted, the first non-empty body line (leading `#` stripped) is used; a command with no usable description is left out of the model-facing tool list. |
| `argument-hint` | Hint text shown in listings/completions. |
| `allowed-tools` | Comma/space-separated tool list limiting the rest of the turn (same syntax as skills; for example `Read, Grep, Bash(git diff:*)`). `Bash(...)` matches only a single simple command (no pipes/chaining/redirects). Read-only/hand-back tools are always allowed (`activateSkill`, `askUserQuestion`, `enterPlanMode`, `exitPlanMode`, `listTasks`, `getTaskStatus`, `readTaskOutput`, `waitForTasks`, `cancelTask`, `updateTodos`). |
| `model` | Rendered as a "Preferred model" line in the command message (`Preferred model · <value>`). It does **not** switch the active model. |
| `disable-model-invocation` | `true` hides the command from the model's `slashCommand` tool and from the model-facing list; only the user can invoke it through the composer. |

Unknown frontmatter keys are ignored.

### Body

- The body is prompt text sent as the turn's content with a header (`Command`, `Scope`, optional `Arguments`, `Allowed tools`, `Preferred model`).
- Arguments: `$ARGUMENTS` = all arguments; `$1`, `$2`, ... = positional arguments (quoted values supported). Arguments are inserted literally and not re-expanded.
- Embedded shell directives run with bash in the workspace root before the prompt is sent, and their output is inlined:
  - inline: `` !`command` ``
  - whole line: `! command`
- Shell directives are permission-gated (shown to the user in the permission preview; Plan mode denies slash commands that contain shell directives). Only include directives when the user asked for them.

## Prompt templates

- Project: `<workspace>/.gambit/prompts/*.md`; user: `$GAMBIT_DATA_HOME/prompts/*.md` (default `~/.gambit/prompts/*.md`). Only top-level `*.md` files.
- Invoked from the composer as `@name [args]`. Project templates shadow user templates with the same name.
- Optional frontmatter with `description` (simple `key: value` lines).
- Variables in the body: `{{ARGUMENTS}}` or `{{arguments}}` (full argument string), `{{1}}`, `{{2}}`, ... (positional), and `{{name}}` from `key=value` arguments (keys lowercased).
- Loaded fresh on each invocation; no restart needed.

## Agent Skills

### Discovery

Skills live in `<skills-dir>/<name>/SKILL.md` and are discovered from, in order:

1. `<workspace>/.gambit/skills/` - project
2. `<workspace>/.agents/skills/` - project
3. `$GAMBIT_DATA_HOME/skills/` (default `~/.gambit/skills/`) - user
4. `~/.agents/skills/` - user (always the home directory, not moved by `GAMBIT_DATA_HOME`)
5. Built-in `gambit` and `gambit-config` - embedded in Gambit (also in the compiled binary), available in every folder. Their files are materialized under `$GAMBIT_DATA_HOME/builtin-skills/<version>/` for the `read` tool; copies from older versions are removed on load.

- The glob is `*/SKILL.md`: `SKILL.md` must be one directory level below a skills dir (skill directories do not nest further for discovery). Supporting files live inside the skill directory (`references/`, scripts, etc.).
- Project skills win over user skills with the same name, and both win over built-in skills with the same name; within a scope, the earlier directory wins (`.gambit/skills` before `.agents/skills`); duplicate names warn. The catalog is sorted by name. Listings show `(project)`, `(user)` or `(builtin)`.
- Listing/autocomplete uses a 5-second catalog cache. `/skill <name>` activation and `activateSkill` re-scan fresh.
- In this repository `.gambit/` is gitignored and `.agents/skills/` is committed (cross-client convention), so put shared project skills in `.agents/skills/<name>/SKILL.md`.

### SKILL.md format

```markdown
---
name: my-skill
description: When to use this skill. One sentence, <=1024 chars, states the trigger.
license: MIT
compatibility: Optional free text shown when activated
allowed-tools: Read, Grep, Glob, Bash(git diff:*)
---
# My Skill

Instructions loaded into the conversation when the skill is activated.
Read `references/details.md` (relative to this skill's directory) when needed.
```

| Field | Required | Behavior |
|---|---|---|
| `name` | No | Defaults to the directory name. If present and different from the directory name, a warning is logged and the frontmatter name is used; keep them equal. Must be non-empty. |
| `description` | **Yes** | Non-empty. Missing description skips the skill with a warning. Keep it under 1024 characters (agentskills convention); the whole catalog shares `SKILL_CATALOG_CHAR_BUDGET` (default 8000 chars). |
| `license` | No | Stored on the definition (not shown in activation). |
| `compatibility` | No | Shown in the activated skill content as `Compatibility: ...`. |
| `allowed-tools` | No | Comma/space-separated tools; parsed into a list (Bash rules with parentheses stay intact). When a skill is activated during a turn, this limits the rest of the turn's tools (read-only/hand-back tools stay allowed, a `Bash(...)` rule matches only a single simple command). Not applied when a skill is pre-loaded into a custom agent through its `skills` field - the agent's own `tools` decides. |

Unknown frontmatter keys are ignored by Gambit's parser (for example `metadata`). The frontmatter parser supports a `---` block at the start of the file, `|`/`>` block scalars, and block lists.

### Body and resources

- The markdown body after the frontmatter is the instruction text. Keep SKILL.md concise and put long schemas/examples in `references/*.md`.
- Activation returns the body plus a `<skill_resources>` list of every file in the skill directory except `SKILL.md` (up to 100 entries, depth 4; dot files/dirs and `node_modules`/`.git` skipped). Files are listed relative to the skill directory; read them with the `read` tool using the full absolute path (the activation output gives `Skill directory: <absolute path>`).
- Skill scripts can be run with `bash` by absolute path after inspecting them.
- Activation routes: `activateSkill` tool, or `/skill <name> [prompt]` from the composer. `/skill` suggests installed skills as arguments. Built-in skills activate the same way; their listed resource paths point at the materialized copy under `$GAMBIT_DATA_HOME/builtin-skills/<version>/`.

### Example layout

```
.agents/skills/gambit-config/
  SKILL.md
  references/
    config-json.md
    permissions-and-trust.md
```
