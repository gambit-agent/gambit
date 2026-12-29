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
| `-p`, `--prompt`, `--print TEXT` | The prompt |
| `--output-format text\|json\|stream-json` | `text` is the default; `json` prints one result line, `stream-json` one line per event |
| `--events` | Same as `--output-format stream-json` |
| `--verbose` | Show thinking and token usage; with `stream-json`, also tool calls |
| `--include-partial-messages` | With `--verbose` and `stream-json`, text as it arrives |
| `--allowed-tools LIST` | Only these tools, such as `Read,Grep,Bash(git log:*)` |
| `--image PATH` | Attach an image; may be repeated |
| `--system-prompt TEXT` | Replace the system prompt |
| `--append-system-prompt TEXT`, `--append-system-prompt-file FILE` | Add to it; may be repeated |
| `--max-cost USD` | Stop when the run has cost this much |
| `--max-steps N` | Most model steps, 200 unless set |
| `--mcp-config PATH` | MCP servers from this file |
| `--trust` | Trust the folder for this run |
| `-c`, `-r ID`, `--agent NAME`, `-m ID` (`--model`) | As without `-p` |
| `--permission-mode MODE` | `Normal`, `Plan`, `Auto-accept` (used unless you say otherwise) or `acceptEdits`. What would have to be asked is denied |

`gambit -p --help` lists them all.

## What a run has cost

The last line of `json` and `stream-json` is the result. `total_cost_usd` and `usage` in it are those of the whole run: the conversation, its agents, workflows and teams, web searches, summaries and the reviews of [auto-review](permissions.md#auto-review). `usage.input_tokens` is all input, also what came from the cache. What the conversation had cost before a run with `-c` or `--resume` is not in there. Neither is what another Gambit spends in the same conversation meanwhile, although `--max-cost` counts that.

For the parts, read `conversations/<session_id>/usage.jsonl` in `~/.gambit` (or `GAMBIT_DATA_HOME`). It has one line per request (and one for each change of a spending limit), over all runs of the conversation, with its `source`: `conversation`, `agent`, `search`, `summary`, `review`, `recap` or `side`. `gambit -p "/cost" --resume <session_id>` shows the same as a table.
