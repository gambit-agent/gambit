# Plugins

A plugin is one Lua file. It can react to what Gambit does, give the model a new tool, and add slash commands.

Put it in `~/.gambit/plugins/` for every project, or in `.gambit/plugins/` for one. A project's plugins only run in a [trusted folder](permissions.md#trusted-folders). `/plugins` lists them and says what is wrong with others. Changes apply after a restart.

## An example

`~/.gambit/plugins/house_rules.lua`:

```lua
-- Never push without me.
plugin.on("PreToolUse", "Bash", function(event)
  if event.tool_input.command:find("git push", 1, true) then
    return { block = "Leave pushing to the user." }
  end
end)

-- A tool for the model.
plugin.tool {
  name = "todo_comments",
  description = "Count the TODO comments in the files that match a pattern.",
  parameters = { pattern = "Files, such as src/**/*.ts" },
  run = function(args)
    local found = {}
    for _, file in ipairs(lines(call("glob", { pattern = args.pattern }))) do
      local count = select(2, call("read", { path = file }):gsub("TODO", ""))
      if count > 0 then found[file] = count end
    end
    return found
  end,
}

-- /standup
plugin.command {
  name = "standup",
  description = "Sum up what I did since yesterday",
  run = function(days)
    local log = run("git log --author=\"$(git config user.name)\" --since=yesterday --oneline")
    return "Sum this up in three sentences for my team:\n\n" .. log
  end,
}
```

## Events

`plugin.on(event, matcher, function)` runs the function when something happens. The matcher can be left out. Events, matchers and what the function is given are those of [hooks](hooks.md#events), and plugins hear of an event after the hooks do. That includes the calls of agents.

The function returns nothing, a text as a note for the model, or a table:

| Field | |
|---|---|
| `block = "why"` | Stops it. For `Stop`: what is still to be done. What already happened cannot be stopped, so there it is a note |
| `ask = "why"`, `allow = "why"` | `PreToolUse`: the user has to be asked, or need not be. A rule that denies still counts |
| `args = { … }` | `PreToolUse`: arguments to change. The others stay |
| `context = "…"` | A note for the model |
| `warn = "…"` | A message for the user |
| `finish = true` | `Stop`, `SubagentStop`: finish, whatever hooks still want done |

If the function fails or returns something else, Gambit warns you and goes on. So a guard with a mistake in it does not guard: try it out.

## Tools

`plugin.tool { name, description, parameters, run }` gives the model a tool. In rules and lists of tools it is called `plugin__<file>__<name>`, such as `plugin__house_rules__todo_comments`.

- `parameters` has a description for each parameter, or a table such as `{ type = "integer", description = "…", optional = true }`. A whole JSON Schema works, too.
- The function returns a text or a table. That is all the model gets to read.
- `call(name, arguments)` and `call_all` run Gambit's own tools, as in [scripts](agents.md#batches-scripts-and-workflows). Each call goes through your rules, hooks and the permission mode. `run` does not work here: use `call("bash", { command = "…" })`.
- In Normal and Plan mode Gambit asks before it uses the tool. Agents have it unless their file lists other tools. `explorer` never does.

## Commands

`plugin.command { name, description, run }` adds `/name`. The function gets what was typed after it and returns the message for the model. A command file of the same name comes first. The model cannot start these commands itself.

## What a plugin can use

| | Events, commands | Tools |
|---|---|---|
| `run("command")` returns output, exit code and errors | Yes. Runs with `bash` in the project's folder, without asking, like a hook | No |
| `call`, `call_all` | No | Yes |
| `lines(text)`, `from_json(text)`, `to_json(value)` | Yes | Yes |

It is Lua 5.1 with `string`, `table` and `math`, without files, network, clock or `require`. The file runs afresh for every call, so variables do not last. Keep what has to last in a file, with `run` or `call`. When a function calls `run`, Gambit may start the function over to go on with the answer. Each command still runs once.

A plugin has your permissions: what it does with `run` is not checked. Read one before you install it.
