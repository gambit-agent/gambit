# Memory files

One Markdown file per memory in `~/.gambit/memory/`, for all projects together:

```markdown
---
name: Release checklist
description: Run the tests and deploy to staging before tagging a release
type: project
updated: 2026-12-27
project: /home/me/code/payments
---

Run `npm test`, deploy to staging, look at the dashboard, then tag.
```

| Field | Without it |
|---|---|
| `name` | The file name |
| `description` | The first line of the text. One line that can be acted on alone |
| `type` | `feedback` |
| `updated` | The day the file was changed |
| `project` | The memory applies everywhere |

- `user` (who they are) and `feedback` (how they want the work done) apply everywhere. `project` (goals, decisions) and `reference` (where to find things) belong to a project: set `project` to the absolute path of the repository's top folder.
- `user` and `feedback` memories are in the system prompt in full while there is room (16,000 characters for all), the others with one line and `(more in file)`.
- Changes apply from the next message on.
- `MEMORY.md` is a list for people that Gambit writes when it saves or forgets something. Editing it changes nothing.

Prefer `writeMemory` and `deleteMemory`, `# <note>`, and `/memory forget <name>`. Using the name of a memory that applies here replaces it. Never save secrets: memories are sent to the model.
