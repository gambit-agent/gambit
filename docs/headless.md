# Scripts and CI

`gambit -p` answers one prompt and exits. It runs in Auto mode unless you pass `--permission-mode`:

```bash
gambit -p "Summarize the README"                             # text output
gambit -p "Refactor this file" --output-format stream-json   # streaming JSON events
gambit -p "List the open TODOs" --permission-mode Plan
gambit -p "What is wrong with this UI?" --image ./screenshot.png
```

Flags:

| Flag | Meaning |
|---|---|
| `-p`, `--prompt`, `--print TEXT` | The prompt. One that looks like an option has to be in one word with it: `--prompt=--version` |
| `--output-format text\|json\|stream-json` | `text` is the default; `json` prints one result line, `stream-json` one line per event |
| `--events` | Same as `--output-format stream-json` |
| `--verbose` | Show thinking, and at the end steps, tokens and cost, with the input, how much of it was cached, and the output; with `stream-json`, also tool calls. The result of a command has its `exit_code`; `is_error` says that the call itself failed. Those of agents have `agent_id` and `agent`, the title of the agent, or its id when the title is not known any more |
| `--include-partial-messages` | With `--verbose` and `stream-json`, text as it arrives |
| `--allowed-tools`, `--allowedTools LIST` | Only these tools, such as `Read,Grep,Bash(git log:*)`. A call of any other is refused |
| `--image PATH` | Attach an [image](guide.md#images); may be repeated |
| `--system-prompt TEXT` | Replace the system prompt |
| `--append-system-prompt TEXT`, `--append-system-prompt-file FILE` | Add to it; may be repeated |
| `--effort LEVEL` | How hard the model thinks, agents included: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` or `ultra`. A model that does not know a level gets the nearest one |
| `--max-cost USD` | Stop when the run has cost this much |
| `--max-minutes N` | Stop after this many minutes: running commands end, and no new step begins, also for agents and teams. A [review](review.md) reports what it has by then. The model sees the remaining time at the start and at step boundaries near halfway, one fifth left and the last minute |
| `--max-steps N` | Most model steps, 200 unless set |
| `--mcp-config PATH` | [MCP servers](mcp.md) from this file instead of your own |
| `--trust` | [Trust the folder](permissions.md#trusted-folders) for this run |
| `-c`, `-r ID`, `--agent NAME`, `-m ID` (`--model`) | As without `-p`, but `-r` needs the id |
| `--permission-mode MODE` | `Normal`, `Plan`, `Auto-accept` (used unless you say otherwise) or `acceptEdits`. What would have to be asked is denied |

The prompt comes right after `-p`, and the other options after it or before `-p`. `gambit -p --help` lists them all. The exit code is 0 when it worked, and something else when it did not.

A model has to be chosen: with `--model`, with an earlier `/model` in the terminal UI, or with the variable `GAMBIT_MODEL`. In CI, set the key of its provider as a [variable](configuration.md#environment-variables), too.

## Plan mode

With `--permission-mode Plan`, Gambit looks around and changes nothing in your project. It can write its plan into a file in `~/.gambit/plans/` (or `plans/` in `GAMBIT_DATA_HOME`). Nobody is there to approve it, so the run ends with its answer. To get the plan itself in the output, ask for it in the prompt.

## Commands

The prompt can also be a command, such as `gambit -p "/review"`, `gambit -p "/swarm ..."` or `gambit -c -p "/export"`. Those that work here are `/agents`, `/auto-review`, `/compact`, `/context`, `/cost`, `/export`, `/goal`, `/hooks`, `/import` (only the list), `/lsp`, `/mcp` with `login` and `logout`, `/memory`, `/permissions`, `/plugins`, `/recap`, `/rename`, `/review`, `/sandbox`, `/settings`, `/skill`, `/swarm`, `/team`, `/tree`, `/workflow` and [your own](guide.md#your-own-commands). `!command` and `# note` work, too.

In Git Bash on Windows, a prompt that begins with `/` can turn into a path such as `C:/Program Files/Git/review`. Gambit turns it back.

## Commands that take long

After 2 minutes, or up to 10 when the model asks for that, a command [goes on in the background](guide.md#several-jobs-at-once). The run does not wait for it, unlike for agents: when the model is done, it ends, and the command with it. If a command that the model had wanted to wait for still runs then, the model is told once and can wait for the result, unless the run has less than a minute or no more than one step left, or its money is used up. Commands in the scripts of the model never go on in the background: they end after 10 minutes, unless the script sets another `timeoutMs`.

## What a run has cost

The last line of `json` and `stream-json` is the result. `total_cost_usd` and `usage` in it are those of the whole run: the conversation, its agents, workflows and teams, web searches, summaries and the reviews of [auto-review](permissions.md#auto-review). `usage.input_tokens` is all input, also what came from the cache. `steps` is how often the conversation asked the model, without its agents and summaries. What the conversation had cost before a run with `-c` or `--resume` is not in there. Neither is what another Gambit spends in the same conversation meanwhile, although `--max-cost` counts that.

For the parts, read `conversations/<session_id>/usage.jsonl` in `~/.gambit` (or `GAMBIT_DATA_HOME`). It has one line per request (and one for each change of a spending limit), over all runs of the conversation, with its `source`: `conversation`, `agent`, `search`, `summary`, `review`, `recap`, `cache` or `side`. `gambit -p "/cost" --resume <session_id>` shows the same as a table.

To see what was sent, set `GAMBIT_TRACE=1` for the run. At the end it says on standard error how many requests were recorded, and `gambit trace <session_id>` [shows them](guide.md#what-was-sent-to-the-model).
