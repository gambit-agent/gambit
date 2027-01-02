# Slash commands, templates and skills

## Slash commands

Markdown files in `.gambit/commands/` of the workspace and in `~/.gambit/commands/`, also in subfolders: `git/commit.md` is `/git/commit`, and `/commit` while only one has that name. A command of the project hides the user's with the same file name. Built-in commands come first, except that an own `review` replaces `/review`. Until the folder is trusted, a command of the project does neither.

```markdown
---
description: Look for security problems in the current change
argument-hint: "[path]"
allowed-tools: Read, Grep, Bash(git diff:*)
---
Changed files: !`git diff --name-only`

Check $1 for security problems. Look at: $ARGUMENTS
```

| Field | Meaning |
|---|---|
| `description` | Shown in lists. Without it, the first line of the text |
| `argument-hint` | What to type after it |
| `allowed-tools` | The only tools for the rest of the turn, agents included |
| `disable-model-invocation` | `true`: only the user can start it |

`$ARGUMENTS` is everything typed after the command, `$1`, `$2` single words; quotes hold words together. `` !`command` `` anywhere, or `! command` on a line of its own, puts the output of a shell command there. They run as soon as the user starts the command, without a permission question and whatever the rules say, so add them only when the user wants them, and never one that changes something. When the model starts the command, they do not run; it is told to run them with `bash`.

## Prompt templates

Markdown files in `.gambit/prompts/` and `~/.gambit/prompts/`. A message that starts with `@name` uses one. `{{ARGUMENTS}}`, `{{1}}`, `{{2}}` and named values such as `{{issue}}` from `issue=12` are filled in.

## Skills

A folder with a `SKILL.md`, in this order; the first with a name wins:

1. `.gambit/skills/<name>/` in the workspace
2. `.agents/skills/<name>/` in the workspace: best for a repository, other agents read it too
3. `~/.gambit/skills/<name>/`
4. `~/.agents/skills/<name>/`
5. Built into Gambit: `gambit`, `gambit-config`

In 3 and 4, `<name>` can be a link to a folder elsewhere: the file tools then read what is in that folder without asking, but not what is around it. In the workspace, the files behind a link that leads out of it count as outside: Normal and Accept-edits ask about them.

```markdown
---
name: release-notes
description: Writes release notes from the git history. Use when the user prepares a release.
allowed-tools: Read, Grep, Bash(git log:*)
---
# Release notes

1. Find the last tag.
2. Read `references/style.md` before you write.
```

| Field | Meaning |
|---|---|
| `description` | Needed: what it does and when to use it. The model chooses by it. Without it the skill is ignored |
| `name` | The folder's name unless set. Keep them equal |
| `allowed-tools` | The only tools for the rest of the turn. Leave it out unless a limit is wanted |
| `compatibility` | Shown when the skill is loaded |

- All descriptions together get about 2,000 characters in every request. With more, each is shortened, and the last skills are only named, so say the most important thing first.
- Keep `SKILL.md` short and put details into other files of the folder. Loading a skill lists up to 100 of them, 4 folders deep; the model reads what it needs.
- Try it with `/skill <name> [task]`. A new skill is found without a restart.
