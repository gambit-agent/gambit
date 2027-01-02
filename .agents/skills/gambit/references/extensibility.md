# Skills, commands, memory, MCP and project docs

The skill `gambit-config` has the file formats and all paths.

## Plugins

One Lua file in `~/.gambit/plugins/`, or in `.gambit/plugins/` of a trusted project. `/plugins` lists them. Changes apply after a restart.

```lua
plugin.on("PreToolUse", "Bash", function(event)
  if event.tool_input.command:find("git push", 1, true) then return { block = "Leave pushing to the user." } end
end)

plugin.tool {
  name = "count_lines", description = "Count the lines of a file.",
  parameters = { path = "The file", limit = { type = "integer", optional = true } },
  run = function(args) return #lines(call("read", { path = args.path })) end,
}

plugin.command {
  name = "standup", description = "Sum up what I did",
  run = function(argument) return "Sum this up:\n" .. run("git log --since=yesterday --oneline") end,
}
```

- Events and matchers are those of hooks. A function returns nothing, a text (a note for the model), or a table with `block`, `ask`, `allow`, `args`, `result`, `model`, `effort`, `env`, `headers`, `hide`, `context`, `warn` or `finish`, as far as the event has a use for it. If it fails, the user is warned and Gambit goes on.
- Tools are called `plugin__<file>__<name>` in rules and in `tools` of agents. They use `call` and `call_all`, whose calls go through rules, hooks and the mode.
- `run("command")` returns output, exit code and errors. It works in events and commands, not in tools, and is not checked by rules.
- `ask("Question?")`, `ask { question = ..., options = { ... }, multiple = true, other = true, default = ... }` and `confirm("Sure?")` ask the user in a dialog; the result is `nil` when nobody answers. A command returns a text for the model, `{ show = "..." }` for the user alone, or nothing. `plugin.theme { name = ..., base = "nord", colors = { accent = "#19d3c5" } }` adds a theme to `/themes`.
- Lua 5.1 without files, network, clock and `require`. Variables do not last between calls: `store.get(key)`, `store.set(key, value)` and `store.update(key, function(old) return new end)` keep things in `~/.gambit/plugin-data/`.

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
- Their tools are called `mcp__<server>__<tool>`. When they are large together, only their names are sent and the model loads what it needs with `findTools` and `useTool`. `GAMBIT_MAX_DIRECT_MCP_TOKENS` sets how large (1,000 tokens). With a window of less than 40,000 tokens it is always so.
- `default`, `worker` and own agents without a list of tools can use them; `explorer` and `reviewer` cannot.
- Calls go through the same permissions as all others.

## Project docs and the system prompt

- `AGENTS.md` is read in every folder from the top of the repository down to where Gambit runs, up to 64,000 bytes (`PROJECT_DOC_MAX_BYTES`). `PROJECT_DOC_FALLBACK_FILENAMES` names other files to take where there is none. In a small window a long one is shortened to its beginning and headings, and the model is told to read the file.
- `system.prompt.md` in the folder where Gambit runs adds to the built-in instructions, or replaces them when its header says `mode: replace`.
