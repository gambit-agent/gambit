# Agent Skills

A skill is a set of instructions that the model loads when a task needs them, such as how to write your release notes. The model picks one by its description, or you do with `/skill <name> [task]`.

Agent Skills follow the [agentskills.io](https://agentskills.io) specification: each skill is a directory containing a `SKILL.md` file with YAML frontmatter (`name`, `description`) plus any supporting `scripts/`, `references/`, or `assets/`. Gambit uses progressive disclosure to keep the context window small:

1. **Catalog (~100 tokens per skill)** — discovered skills are listed with name, scope and description in the description of the `activateSkill` tool, where scope is `project`, `user` or `builtin`. The model sees the list up front. When there are only the built-in ones, they are loaded [on demand](mcp.md#tools-on-demand), and in a [small window](guide.md#small-windows) all are.
2. **Instructions** — calling `activateSkill({ name })` returns the full `SKILL.md` body wrapped in `<skill_content>` tags, plus the skill's directory path and a `<skill_resources>` listing of bundled files.
3. **Resources** — files inside the skill directory (scripts, references, assets) are loaded on demand via the existing `read` tool.

## Where they are found

Skills are discovered, in precedence order, from:

- `./.gambit/skills/` — project scope, Gambit-native.
- `./.agents/skills/` — project scope, cross-client convention.
- `~/.gambit/skills/` — user scope, Gambit-native.
- `~/.agents/skills/` — user scope, cross-client convention.
- Built-in skills — `gambit` (answers questions about Gambit itself) and `gambit-config` (inspects and safely changes Gambit's settings). They are embedded in the compiled binary, need no files next to it, and are available in every folder.

Project-scope skills shadow user-scope skills with the same `name`, and both shadow built-in skills with the same `name`. [`/import`](import.md) copies skills from Claude Code.

A skill in one of the two folders in your home can be a link to a folder elsewhere, such as the checkout you work on it in. `read`, `glob` and `grep` open the files in that folder without asking, but not what is around it. [Rules](permissions.md#rules) that deny or ask about the skill hold under both names. The files of a project's skill that is a link out of the project count as [outside of the folder](permissions.md#reading-outside-of-the-folder).

The files of a built-in skill are written to `~/.gambit/builtin-skills/<version>/` when it is first used, so that the `read` tool can open them.

## An example

`.agents/skills/pdf-processing/SKILL.md`:

```markdown
---
name: pdf-processing
description: Extract PDF text, fill forms, merge files. Use when handling PDFs.
license: Apache-2.0
---

# PDF Processing

Use pdfplumber for text extraction. For scanned documents, fall back to pdf2image + pytesseract.

See `references/pdf-spec-summary.md` and `scripts/extract.py`.
```

| Field | |
|---|---|
| `description` | Needed: what the skill does and when to use it. Without it the skill is left out. All descriptions together get about 2,000 characters. With more, each is shortened, and the last skills are only named, so say the most important thing first |
| `name` | The name of the folder unless set |
| `allowed-tools` | Limits the rest of the turn to these tools, agents included |
| `compatibility` | Shown to the model with the skill |

Other fields, such as `license`, have no effect. A new skill is found without a restart.
