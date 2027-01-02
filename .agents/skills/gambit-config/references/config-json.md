# config.json, the model and the environment

## `~/.gambit/config.json`

All entries may be left out. Unknown ones are kept when Gambit writes the file.

| Entry | Default | Meaning |
|---|---|---|
| `theme` | `"dark-blood"` | `dark-blood`, `gambit-dark`, `gambit-light`, `github-dark`, `github-light`, `dracula`, `one-dark`, `monokai-pro`, `solarized-dark`, `solarized-light`, `nord`, `tokyo-night`, `gruvbox-dark`, `catppuccin-mocha` |
| `sidebar` | `true` | Show the sidebar when there is room |
| `notifications` | `"desktop"` | How you are called when Gambit asks something, or has worked for 10 seconds or more and ended, while its window is not in front: `desktop`, `bell` (for tmux and terminals that show no notifications) or `off`. Only where the terminal tells whether it is in front: tmux needs `focus-events on` |
| `showThinking` | `false` | Show what the model thinks |
| `nextSteps` | `true` | End answers with what could come next |
| `lsp` | `true` | Use the language servers that are installed |
| `updateCheck` | `true` | Look for a newer release when the terminal UI starts, by asking GitHub |
| `trace` | `false` | Record every request to a model, so that `gambit trace` can show its prompt and tools, too. A trace holds everything the model was sent, also what it read in files, but not the keys that Gambit knows, and of `/side` only the numbers. It is kept in the folder of the conversation and deleted with it. Turned on, it counts from the next message. Turned off with `/settings` in the running terminal UI, it ends at once, otherwise with the next message. `GAMBIT_TRACE=1` does it for one run, whatever is set here, and does not count in `.env` |
| `spendingLimit` | none | US dollars a conversation may cost before Gambit asks, unless it has a limit of its own |
| `agentModels` | `{}` | Models for kinds of agents, see below |
| `compactionModel` | none | Model that summarizes long conversations, instead of the one in use |
| `compactAt` | `"85%"` | From when on older messages are summarized: tokens, such as `180000` or `"180k"`, or a share of the window, such as `"70%"`. At least 50,000 tokens or 10%, at most 95%; 16,000 tokens stay free, in small windows 15%, and below 10,000 tokens up to 1,500. `"off"` is the usual value. For one model: `"models": { "<id as in /model>": { "compactAt": "100k" } }` |
| `models` | none | The window of a model, by its id as in `/model`: `"models": { "custom:local-coder": { "contextWindow": 32768 } }`, at least 4,000 tokens. Below 40,000 a conversation begins with the tools for files and commands only, and `AGENTS.md` and memories are shortened when they are long; `/context` says what was left out. Below 128,000 one result takes at most a tenth of the window. It comes before what the server says, except when the model turns down a longer request, and with Ollama counts up to what the model can take. `/context` says which window counts. `compactAt` can be in the same entry |
| `autoReview` | `false` | Have a model judge risky calls before the user is asked. `/auto-review on` sets it |
| `autoReviewModel` | none | Model for that, instead of the one in use |
| `sandbox` | `false` | Confine the model's commands: `true`, or `{"enabled": true, "network": false, "writable": ["../other"]}`. Not on Windows: there is none, and commands would be refused |
| `imageProtocol` | `"blocks"` | How images are drawn: `blocks`, `auto`, `kitty` or `sixel` |
| `keepCacheWarm` | `"working"` | Send the last request again before Claude forgets what it has cached: `working` (while a turn or agents are at work), `always` (also for half an hour after an answer) or `off` |
| `providers` | `{}` | Keys and logins, see below |

`maxDepth` and `animations` of earlier versions have no effect in this one. `skippedUpdate` is written by Gambit: the release the user skipped. Take it out to be told about that one again.

```json
{
  "theme": "nord",
  "spendingLimit": 5,
  "providers": {
    "openrouter": { "apiKey": "...", "baseURL": null },
    "lmstudio": { "apiKey": null, "baseURL": "http://localhost:1234/v1" },
    "custom": { "baseURL": "https://api.kilo.ai/api/gateway", "apiKey": null }
  }
}
```

A key or address in `providers` comes before the environment. Bedrock also needs a region, from `AWS_REGION`, `AWS_DEFAULT_REGION` or the profile. The entries are read for every request, so a change applies at once. `chatgpt` also has `accessToken`, `refreshToken`, `expiresAt` and `accountId`; do not write those by hand, use `/connect chatgpt`. `custom` is any OpenAI-compatible server: `baseURL` connects it, `apiKey` is optional, and `"allowHttp": true` lets its address go without encryption away from this computer. Its models, windows and prices come from `GET <baseURL>/models`.

| Provider | Model ids | From the environment |
|---|---|---|
| `openrouter` | `vendor/model` | `OPENROUTER_API_KEY`, `OPENROUTER_BASE_URL` |
| `openai` | `openai:<model>` | `OPENAI_API_KEY` |
| `anthropic` | `anthropic:<model>` | `ANTHROPIC_API_KEY` |
| `chatgpt` | `chatgpt:<model>` | |
| `zai` | `zai:<model>` | `ZAI_API_KEY` |
| `lmstudio` | `lmstudio:<model>` | `LMSTUDIO_BASE_URL` |
| `ollama` | `ollama:<model>` | `OLLAMA_HOST` |
| `bedrock` | `bedrock:<model or profile id>` | `AWS_BEARER_TOKEN_BEDROCK`; `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`; or `AWS_PROFILE` |
| `custom` | `custom:<model>` | `GAMBIT_CUSTOM_BASE_URL`; `GAMBIT_CUSTOM_API_KEY` when the server wants one; `GAMBIT_CUSTOM_ALLOW_HTTP` |

`codex/<model>` uses the login of the `codex` program: `OPENAI_CODEX_ACCESS_TOKEN`, `CODEX_ACCESS_TOKEN`, or the file in `CODEX_AUTH_FILE` (`~/.codex/auth.json`).

## Models for agents: `agentModels`

```json
{ "agentModels": { "reviewer": { "model": "anthropic:claude-opus-5-6", "effort": "high" }, "explorer": { "model": "zai:glm-4.5-air" }, "worker": { "effort": "low" } } }
```

| Name | For |
|---|---|
| `reviewer` | `/review`: the agents that look for problems and those that check them |
| `explorer` | Searching and reading |
| `worker` | Changing files and running commands, also as members of teams and swarms |
| `default` | Agents without a kind |

The name of an own agent works, too. `model`, `effort` and `host` (OpenRouter only) can each be left out; without a model it is that of the conversation. The lead of a team or swarm is the conversation itself, so its model is the one of `/model`.

The safest way to change one is `gambit -p "/settings reviewer anthropic:claude-opus-5-6 high"` with `bash`: it checks the words, keeps everything else in the file, asks no model and costs nothing. `default` as the value takes the choice back. The same works for every other setting here except `providers` and `models`; `gambit -p "/settings"` lists them. If the running program is not `gambit` on the `PATH`, edit the file instead. It counts from the next message on, and agents that already run keep their model. Before you set a model, make sure that its provider is connected and that the id is one the user means.

## `~/.gambit/model-selection.json`

```json
{ "modelId": "anthropic:claude-sonnet-5-6", "reasoningEffort": "high", "providerSlug": null }
```

`reasoningEffort` is one of `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra`, as far as the model knows it. `providerSlug` is the only host OpenRouter may use. An OpenRouter `modelId` can end in `:nitro` for the fastest host, or `:floor` for the cheapest. `--model` comes before this file, and this file before `GAMBIT_MODEL` and `OPENROUTER_MODEL`.

## Environment

Read when Gambit starts, also from a `.env` file in the folder where it starts. Variables that are set already come first. `GAMBIT_DATA_HOME`, `GAMBIT_TRACE`, `WORKSPACE_ROOT`, `OPENROUTER_BASE_URL`, `LMSTUDIO_BASE_URL`, `OLLAMA_HOST`, `GAMBIT_CUSTOM_BASE_URL`, `GAMBIT_CUSTOM_API_KEY`, `GAMBIT_CUSTOM_ALLOW_HTTP`, `PROJECT_DOC_FALLBACK_FILENAMES`, the logins of `codex` and all `AWS_` variables do not count in a `.env` file: a folder must not say where keys go, where settings are, where Gambit works, which files are read, whose account is used or that requests are recorded.

| Variable | Meaning |
|---|---|
| `GAMBIT_DATA_HOME` | Folder instead of `~/.gambit` |
| `WORKSPACE_ROOT` | Workspace instead of the current folder |
| `GAMBIT_MODEL`, `OPENROUTER_MODEL` | Model when none was chosen |
| `GAMBIT_MAX_DIRECT_MCP_TOKENS` | How large the tools of MCP servers may be before they are only listed by name (1,000) |
| `GAMBIT_LMSTUDIO_CONTEXT_LENGTH` | Window of models in LM Studio |
| `GAMBIT_OLLAMA_CONTEXT_LENGTH` | Window asked of Ollama (at most 32,768 unless set) |
| `GAMBIT_IMAGE_PROTOCOL` | Same as `imageProtocol`, and comes before it |
| `GAMBIT_TRACE` | `1` records requests and `0` does not, whatever `trace` says |
| `PROJECT_DOC_MAX_BYTES` | Most that project docs add to the prompt (64,000) |
| `PROJECT_DOC_FALLBACK_FILENAMES` | Names to try where there is no `AGENTS.md`, separated by commas |
| Keys of providers | See the table above |
| `GAMBIT_REPO`, `GAMBIT_BIN_DIR` | For `gambit update`: from where, and where to |
