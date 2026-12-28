# Agent Skills

Agent Skills follow the [agentskills.io](https://agentskills.io) specification: each skill is a directory containing a `SKILL.md` file with YAML frontmatter (`name`, `description`) plus any supporting `scripts/`, `references/`, or `assets/`. Gambit uses progressive disclosure to keep the context window small:

1. **Catalog (~100 tokens per skill)** — discovered skills are listed with name, scope and description in the description of the `activateSkill` tool, where scope is `project`, `user` or `builtin`. The model sees the list up front.
2. **Instructions** — calling `activateSkill({ name })` returns the full `SKILL.md` body wrapped in `<skill_content>` tags, plus the skill's directory path and a `<skill_resources>` listing of bundled files.
3. **Resources** — files inside the skill directory (scripts, references, assets) are loaded on demand via the existing `read` tool.

## Where they are found

Skills are discovered, in precedence order, from:

- `./.gambit/skills/` — project scope, Gambit-native.
- `./.agents/skills/` — project scope, cross-client convention.
- `~/.gambit/skills/` — user scope, Gambit-native.
- `~/.agents/skills/` — user scope, cross-client convention.
- Built-in skills — `gambit` (answers questions about Gambit itself) and `gambit-config` (inspects and safely changes Gambit's settings). They are embedded in the compiled binary, need no files next to it, and are available in every folder.

Project-scope skills shadow user-scope skills with the same `name`, and both shadow built-in skills with the same `name`. Built-in skills show as `builtin` in the catalog, `/help`, and slash-command completions.

Built-in reference files are written to `<user data>/builtin-skills/<version>/` (inside `~/.gambit` or `GAMBIT_DATA_HOME`) the first time skills are loaded, so the `read` tool can open them with the paths returned by `activateSkill`. Copies from older Gambit versions are removed.

## `SKILL.md` format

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

Supported frontmatter fields: `name` (optional; defaults to the directory name, a mismatch warns and the frontmatter name is used), `description` (required; keep ≤1024 chars per agentskills.io), `license`, `compatibility`, `allowed-tools` (limits the rest of the turn to those tools). Skills without a description are skipped.
