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
