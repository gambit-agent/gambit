# Files and folders

## Of the user: `~/.gambit`, or `$GAMBIT_DATA_HOME`

```text
config.json                settings and provider keys
model-selection.json       chosen model
permission-rules.json      permission rules
trusted-folders.json       trusted repositories
hooks.json                 hooks for all projects
plugins/                   plugins for all projects, Lua files
mcp-servers.json           MCP servers
mcp-oauth.json             logins of MCP servers; mcp-oauth-pending.json has those underway
lsp-servers.json           language servers
agents/<name>.md           own agents
commands/**/*.md           slash commands
prompts/*.md               prompt templates
skills/<name>/SKILL.md     skills
memory/*.md                memories; MEMORY.md is a list for people
builtin-skills/<version>/  files of the built-in skills, written by Gambit
conversations/<id>/        transcript.jsonl, usage.jsonl, meta.json, tasks/, output/ (large results, possibly sensitive), changes/ (copies of changed files for undo, with the keys in them), trace/ (recorded requests), trace.html (the last page of gambit trace)
trace.html                 the last page of gambit trace --project or --all
plans/                     plans of Plan mode
sessions/                  earlier prompts
usage/<day>.jsonl          costs by day
worktrees/                 worktrees of agents
cache/                     lists of models
plugin-data/<name>.json    what plugins keep
tmp/                       files on their way, such as input of hooks
```

Gambit writes `mcp-oauth.json` and everything from `builtin-skills` on itself: do not edit those. Two folders stay in the home folder whatever `GAMBIT_DATA_HOME` says: `~/.agents/skills/` and `~/.claude/agents/`.

## Of a project

```text
AGENTS.md                         what every agent should know
REVIEW.md                         what /review should look at
system.prompt.md                  adds to the built-in instructions
.gambit/agents/*.md               own agents
.claude/agents/*.md               own agents, shared with Claude Code
.gambit/commands/**/*.md          slash commands
.gambit/prompts/*.md              prompt templates
.gambit/skills/<name>/SKILL.md    skills
.agents/skills/<name>/SKILL.md    skills, shared with other agents
.gambit/hooks.json                hooks, only in a trusted repository
.gambit/plugins/                  plugins, only in a trusted repository
.gambit/permissions.json          permission rules
```

## Which folder counts

- **Workspace:** the folder where Gambit runs, or `WORKSPACE_ROOT`. Agents, commands, templates, skills and `system.prompt.md` are looked for there and not further up.
- **Project:** the nearest folder upwards with `.git`, or the workspace when there is none. Counts for `.gambit/permissions.json`, `.gambit/hooks.json`, `.gambit/plugins/`, trust, rules for one project, and memories of a project.
- `AGENTS.md` is read in every folder from the project down to the workspace.

On Windows, none of these may be a link to another computer or a device: it is not followed, also in a trusted folder. Put a copy there instead.

Check which one you need before you write a file from a subfolder.
