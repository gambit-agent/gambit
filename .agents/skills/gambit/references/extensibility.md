# Skills, commands, memory, MCP and project docs

The skill `gambit-config` has the file formats and all paths.

## Skills

A skill is a folder with a `SKILL.md`: instructions the model loads when a task needs them. Gambit looks in this order, and the first with a name wins:

1. `.gambit/skills/<name>/` in the project
2. `.agents/skills/<name>/` in the project, which other agents read as well
3. `~/.gambit/skills/<name>/`
4. `~/.agents/skills/<name>/`
5. The built-in ones: `gambit` and `gambit-config`

The model sees names and descriptions and loads a skill with `activateSkill`. The user does it with `/skill <name> [task]`. Other files of the skill are read only when needed. `allowed-tools` in a skill limits the rest of the turn, agents included.

## Own commands

A Markdown file in `.gambit/commands/` or `~/.gambit/commands/` becomes a command: `git/commit.md` is `/git/commit`, or `/commit` when only one has that name. `$ARGUMENTS`, `$1`, `$2` stand for what is typed after it. `` !`command` `` puts the output of a shell command in its place. The model can start commands, too, unless the file forbids it; shell commands in them are then not run for it, and it is told to run them with `bash`.

## Prompt templates

A Markdown file in `.gambit/prompts/` or `~/.gambit/prompts/` is used by starting a message with `@name`. `{{ARGUMENTS}}`, `{{1}}` and `{{issue}}` (from `issue=12`) are filled in.

## Memory

Gambit remembers things between sessions as Markdown files in `~/.gambit/memory/`.

- `user` and `feedback` memories apply in every project and count as standing instructions. `project` and `reference` memories apply in the repository where they were saved.
- Saved with `# <note>`, by asking for it, or by the model itself. `/memory` lists them, `/memory forget <name>` removes one.
- All that apply are listed in the system prompt. Changes apply from the next message on.
- What everybody working on a repository should know belongs in `AGENTS.md`.

## MCP servers

Gambit uses the tools of MCP servers, over stdio and HTTP. The older HTTP with SSE is not supported, and Gambit is no server itself.

- Servers are in `~/.gambit/mcp-servers.json`. The easiest way is to ask Gambit to add one. `/mcp` shows them and how they stand.
- Their tools are called `mcp__<server>__<tool>`. When they are large together, only their names are sent and the model loads what it needs with `findTools` and `useTool`. `GAMBIT_MAX_DIRECT_MCP_TOKENS` sets how large (2,000 tokens).
- `default`, `worker` and own agents without a list of tools can use them; `explorer` and `reviewer` cannot.
- Calls go through the same permissions as all others.

## Project docs and the system prompt

- `AGENTS.md` is read in every folder from the top of the repository down to where Gambit runs, up to 64,000 bytes (`PROJECT_DOC_MAX_BYTES`). `PROJECT_DOC_FALLBACK_FILENAMES` names other files to take where there is none.
- `system.prompt.md` in the folder where Gambit runs adds to the built-in instructions, or replaces them when its header says `mode: replace`.
