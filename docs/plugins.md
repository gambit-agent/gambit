# Plugins

A plugin is one Lua file. It can react to what Gambit does, give the model a new tool, add slash commands, ask you something in a dialog, and bring themes.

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

What plugins often use:

| Event | For |
|---|---|
| `PreToolUse`, `PostToolUse` | Stop, change or approve a call; replace what it returned |
| `PreModel`, `PostModel` | Budgets, another model for some requests, records of tokens and cost |
| `SubagentStart`, `SubagentStop` | Stop an agent before it starts; replace its answer |
| `PreCompact`, `PostCompact` | Say what a summary has to keep, or add it again |
| `PreConnect`, `PostConnect` | Give an MCP server a fresh token, refuse it, or hide some of its tools |
| `Stop`, `StopFailure`, `SessionEnd` | Send the model back to work; clean up |

The function returns nothing, a text as a note for the model, or a table:

| Field | |
|---|---|
| `block = "why"` | Stops it. For `Stop`: what is still to be done. What already happened cannot be stopped, so there it is a note |
| `ask = "why"`, `allow = "why"` | `PreToolUse`: the user has to be asked, or need not be. A rule that denies still counts |
| `args = { … }` | `PreToolUse`: arguments to change. The others stay |
| `result = "…"` | `PostToolUse`, `PostToolUseFailure`, `SubagentStop`: what the model reads instead. Not for agents that answer with fields for a program, such as those of `/review` |
| `model = "…"`, `effort = "…"` | `PreModel`: the model to ask instead, as `/model` names it, and how hard it thinks |
| `env = { … }`, `headers = { … }` | `PreConnect`: variables for the program of a server, headers for one on the network |
| `hide = { "…" }` | `PostConnect`: tools nobody gets to see or call |
| `context = "…"` | A note for the model |
| `warn = "…"` | A message for the user |
| `finish = true` | `Stop`, `SubagentStop`: finish, whatever hooks still want done |

`PostModel`, `StopFailure`, `SubagentStopFailure`, `SessionEnd` and `Notification` can only return `warn`.

A token that does not have to stand in `mcp-servers.json`, and a server without its dangerous tools:

```lua
plugin.on("PreConnect", "github", function()
  return { headers = { Authorization = "Bearer " .. run("gh auth token") } }
end)

plugin.on("PostConnect", "github", function(event)
  local hide = {}
  for _, tool in ipairs(event.tools or {}) do
    if tool:find("delete") then hide[#hide + 1] = tool end
  end
  return { hide = hide }
end)
```

If the function fails or returns something else, Gambit warns you and goes on. So a guard with a mistake in it does not guard: try it out.

## Tools

`plugin.tool { name, description, parameters, run }` gives the model a tool. In rules and lists of tools it is called `plugin__<file>__<name>`, such as `plugin__house_rules__todo_comments`.

- `parameters` has a description for each parameter, or a table such as `{ type = "integer", description = "…", optional = true }`. A whole JSON Schema works, too.
- The function returns a text or a table. That is all the model gets to read.
- `call(name, arguments)` and `call_all` run Gambit's own tools, as in [scripts](agents.md#batches-scripts-and-workflows). Each call goes through your rules, hooks and the permission mode. `run` does not work here: use `call("bash", { command = "…" })`.
- In Normal and Plan mode Gambit asks before it uses the tool. Agents have it unless their file lists other tools. `explorer` never does.

## Commands

`plugin.command { name, description, run }` adds `/name`. The function gets what was typed after it and returns one of these:

- A text: the message for the model.
- `{ show = "…" }`: something for you alone, as Markdown. The model does not hear of it.
- Nothing: the command is done.

A command file of the same name comes first. The model cannot start these commands itself.

## Dialogs

`ask` puts a question on the screen and waits for the answer. It works in events, tools and commands:

```lua
plugin.command {
  name = "deploy",
  description = "Deploy to a server",
  run = function()
    local place, version = ask(
      { question = "Where to?", options = { "staging", { label = "production", description = "What customers use" } } },
      { question = "Which version?", default = "1.4.0" })
    if not place then return end
    if place == "production" and not confirm("Really deploy " .. version .. "?") then return end
    return { show = run("./deploy.sh " .. place .. " '" .. version:gsub("'", "") .. "' 2>&1") }
  end,
}
```

![A dialog of a plugin, in a theme of a plugin](images/plugin-dialog.png)

A question is a text, or a table. Up to four can be asked at once, and each gives one result.

| Field | |
|---|---|
| `question` | What you want to know |
| `options` | A list of texts, or of tables with `label`, `description` and `preview`. Without it there is a field for text |
| `multiple = true` | Any of the options may be chosen. The result is a list |
| `other = true` | A field for something else beside the options |
| `default` | The option to start on, or what is in the field at first |
| `header` | A word or two above the question |

- `confirm("Sure?")` asks for yes or no, and starts on no.
- The result is `nil` when the user presses Esc or nobody is there, as with `gambit -p`. So a guard should stop what it was not allowed: `if not confirm(…) then return { block = "…" } end`.
- Editors without forms only show questions with options of which one is chosen. For others the result is `nil`.
- `Notification`, `PostModel`, `StopFailure`, `SubagentStopFailure`, `SessionEnd`, `PreConnect` and `PostConnect` cannot ask.
- What is typed is visible. Do not ask for passwords.

## Themes

```lua
plugin.theme {
  name = "Deep Sea",
  base = "nord",
  colors = { background = "#04141c", accent = "#19d3c5", code_keyword = "#19d3c5" },
}
```

`/themes` lists it with the others. `base` is one of Gambit's themes, `gambit-dark` without it, and `colors` are those that differ. There are:

- **Areas:** `background`, `panel`, `header`, `border`, `input_border`, `divider`, `user_ground`, `selected_ground`, `error_ground`, `success_ground`
- **Text:** `body`, `strong`, `heading`, `user`, `reasoning`, `muted`, `status`, `description`, `selected`, `line_number`, `link`, `link_address`, `bullet`, `quote_border`
- **Signals:** `accent`, `logo`, `tool`, `info`, `success`, `warning`, `error`, `added`, `removed`
- **Code:** `inline`, `inline_ground`, `block`, `block_ground`, `block_border`, `block_accent`, `code_keyword`, `code_literal`, `code_name`, `code_type`, `code_mark`, `code_comment`

## Keeping things

Variables do not last from one call to the next. `store` does, also after a restart:

```lua
-- No more than 5 dollars a day.
plugin.on("PostModel", function(event)
  if event.usage then
    store.update(run("date +%F"), function(spent) return (spent or 0) + event.usage.cost_usd end)
  end
end)

plugin.on("PreModel", function()
  if (store.get(run("date +%F")) or 0) >= 5 then return { block = "Enough for today." } end
end)
```

- `store.get(key)` returns a value or `nil`, and `store.set(key, value)` keeps a text, number, boolean or table. `nil` removes it.
- `store.update(key, function(old) … return new end)` is for values that several agents change at the same time: nothing gets lost. The function may run more than once.
- Each plugin has a store of its own, of up to 1 MB, in `~/.gambit/plugin-data/`. It is a plain JSON file, so do not keep secrets in it.

## What a plugin can use

| | Events, commands | Tools |
|---|---|---|
| `run("command")` returns output, exit code and errors | Yes. Runs with `bash` in the project's folder, without asking, like a hook | No |
| `call`, `call_all` | No | Yes |
| `ask`, `confirm` | Yes | Yes |
| `store.get`, `store.set`, `store.update` | Yes | Yes |
| `lines(text)`, `from_json(text)`, `to_json(value)` | Yes | Yes |

It is Lua 5.1 with `string`, `table` and `math`, without files, network, clock or `require`. The file runs afresh for every call. When a function calls `run` or `ask`, Gambit may start the function over to go on with the answer. Each command still runs once, each question is asked once, and each change of the store is made once.

A plugin has your permissions: what it does with `run` is not checked. Read one before you install it.
