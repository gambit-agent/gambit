# config.json, the model and the environment

## `~/.gambit/config.json`

All entries may be left out. Unknown ones are kept when Gambit writes the file.

| Entry | Default | Meaning |
|---|---|---|
| `theme` | `"gambit-dark"` | `gambit-dark`, `gambit-light`, `github-dark`, `github-light`, `dracula`, `one-dark`, `monokai-pro`, `solarized-dark`, `solarized-light`, `nord`, `tokyo-night`, `gruvbox-dark`, `catppuccin-mocha`, `dark-blood` |
| `sidebar` | `true` | Show the sidebar when there is room |
| `showThinking` | `false` | Show what the model thinks |
| `nextSteps` | `true` | End answers with what could come next |
| `lsp` | `true` | Use the language servers that are installed |
| `spendingLimit` | none | US dollars a conversation may cost before Gambit asks, unless it has a limit of its own |
| `compactionModel` | none | Model that summarizes long conversations, instead of the one in use |
| `providers` | `{}` | Keys and logins, see below |

`maxDepth` and `animations` of earlier versions have no effect in this one.

```json
{
  "theme": "nord",
  "spendingLimit": 5,
  "providers": {
    "openrouter": { "apiKey": "...", "baseURL": null },
    "lmstudio": { "apiKey": null, "baseURL": "http://localhost:1234/v1" }
  }
}
```

A key or address in `providers` comes before the environment. The entries are read for every request, so a change applies at once. `chatgpt` also has `accessToken`, `refreshToken`, `expiresAt` and `accountId`; do not write those by hand, use `/connect chatgpt`.

| Provider | Model ids | From the environment |
|---|---|---|
| `openrouter` | `vendor/model` | `OPENROUTER_API_KEY`, `OPENROUTER_BASE_URL` |
| `openai` | `openai:<model>` | `OPENAI_API_KEY` |
| `anthropic` | `anthropic:<model>` | `ANTHROPIC_API_KEY` |
| `chatgpt` | `chatgpt:<model>` | |
| `zai` | `zai:<model>` | `ZAI_API_KEY` |
| `lmstudio` | `lmstudio:<model>` | `LMSTUDIO_BASE_URL` |

`codex/<model>` uses the login of the `codex` program: `OPENAI_CODEX_ACCESS_TOKEN`, `CODEX_ACCESS_TOKEN`, or the file in `CODEX_AUTH_FILE` (`~/.codex/auth.json`).

## `~/.gambit/model-selection.json`

```json
{ "modelId": "anthropic:claude-sonnet-5-6", "reasoningEffort": "high", "providerSlug": null }
```

`reasoningEffort` is one of `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra`, as far as the model knows it. `providerSlug` is the only host OpenRouter may use. An OpenRouter `modelId` can end in `:nitro` for the fastest host, or `:floor` for the cheapest. `--model` comes before this file, and this file before `GAMBIT_MODEL` and `OPENROUTER_MODEL`.

## Environment

Read when Gambit starts, also from a `.env` file in the folder where it starts. Variables that are set already come first. `GAMBIT_DATA_HOME`, `WORKSPACE_ROOT`, `OPENROUTER_BASE_URL`, `LMSTUDIO_BASE_URL` and `PROJECT_DOC_FALLBACK_FILENAMES` do not count in a `.env` file: a folder must not say where keys go, where settings are, where Gambit works or which files are read.

| Variable | Meaning |
|---|---|
| `GAMBIT_DATA_HOME` | Folder instead of `~/.gambit` |
| `WORKSPACE_ROOT` | Workspace instead of the current folder |
| `GAMBIT_MODEL`, `OPENROUTER_MODEL` | Model when none was chosen |
| `GAMBIT_MAX_DIRECT_MCP_TOKENS` | How large the tools of MCP servers may be before they are only listed by name (2,000) |
| `GAMBIT_LMSTUDIO_CONTEXT_LENGTH` | Window of models in LM Studio |
| `PROJECT_DOC_MAX_BYTES` | Most that project docs add to the prompt (64,000) |
| `PROJECT_DOC_FALLBACK_FILENAMES` | Names to try where there is no `AGENTS.md`, separated by commas |
| Keys of providers | See the table above |
| `GAMBIT_REPO`, `GAMBIT_BIN_DIR` | For `gambit update`: from where, and where to |
