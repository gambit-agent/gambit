# Configuration

## Providers

![The list of providers, with OpenRouter connected](images/connect.png)

Run `/connect` to configure **OpenRouter**, **OpenAI**, **ChatGPT Plus/Pro**, **Anthropic**, **LM Studio** (local, no API key required), **Z.AI Coding Plan**, **Ollama** (local, no API key required), or **Amazon Bedrock**. API-key providers ask for a key, LM Studio and Ollama accept a base URL, and ChatGPT Plus/Pro starts an OAuth device-code login. Bedrock takes a Bedrock API key, or uses AWS credentials from the environment or a profile in `~/.aws/credentials` and `~/.aws/config` (SSO, assumed roles and instance roles are not supported, and a profile that needs one says so). OpenRouter remains the default routing path for bare model IDs like `anthropic/claude-sonnet-5.6`; direct providers show up in `/model` as `<provider>:<model>` entries such as `openai:gpt-6-astra` or `anthropic:claude-opus-5-6`. Re-run `/connect <provider>` on an already-connected provider to disconnect it. API-key credentials can also be supplied via `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ZAI_API_KEY`, `LMSTUDIO_BASE_URL`, or `OLLAMA_HOST`.

## Settings

Settings live in `~/.gambit/config.json` (under `GAMBIT_DATA_HOME` when set). `/connect`, `/themes`, `/sidebar` and `/cost limit` write to it, and every key is optional:

| Entry | Default | Meaning |
|---|---|---|
| `theme` | `"gambit-dark"` | `gambit-dark`, `gambit-light`, `github-dark`, `github-light`, `dracula`, `one-dark`, `monokai-pro`, `solarized-dark`, `solarized-light`, `nord`, `tokyo-night`, `gruvbox-dark`, `catppuccin-mocha`, `dark-blood` |
| `sidebar` | `true` | Show the sidebar when there is room |
| `showThinking` | `false` | Show what the model thinks |
| `nextSteps` | `true` | End answers with what could come next |
| `lsp` | `true` | Use [language servers](lsp.md) |
| `spendingLimit` | none | US dollars a conversation may cost before Gambit asks, unless it has a limit of its own |
| `compactionModel` | none | Model that summarizes long conversations, instead of the one in use |
| `providers` | `{}` | Keys and logins, see below |

`providers` has the credentials that `/connect` writes. A key there comes before one from the environment. `maxDepth` and `animations` of version 0.25 have no effect any more.

![The list of themes](images/themes.png)

Environment variables, also from a `.env` file in the folder where Gambit starts:

| Variable | Meaning |
|---|---|
| `GAMBIT_DATA_HOME` | Folder instead of `~/.gambit` |
| `WORKSPACE_ROOT` | Workspace instead of the current folder |
| `GAMBIT_MODEL`, `OPENROUTER_MODEL` | Model when none was chosen |
| `GAMBIT_MAX_DIRECT_MCP_TOKENS` | How large the tools of MCP servers may be before they are only listed by name (2,000) |
| `GAMBIT_LMSTUDIO_CONTEXT_LENGTH` | Window of models in LM Studio |
| `GAMBIT_OLLAMA_CONTEXT_LENGTH` | Window sent as `num_ctx` to Ollama (by default the `num_ctx` of its Modelfile, or else up to 32,768 tokens; more needs more memory) |
| `PROJECT_DOC_MAX_BYTES` | Most that project docs add to the prompt (64,000) |
| `PROJECT_DOC_FALLBACK_FILENAMES` | Names to try where there is no `AGENTS.md`, separated by commas |
| `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ZAI_API_KEY` | Keys of providers |
| `OPENROUTER_BASE_URL`, `LMSTUDIO_BASE_URL` | Address of OpenRouter and LM Studio (`http://localhost:1234/v1`) |
| `OLLAMA_HOST` | Address of Ollama (`localhost:11434`, `http://host:11434`, `https://host` and so on); process environment only, see below |
| `AWS_BEARER_TOKEN_BEDROCK` | Bedrock API key. Without one, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (and `AWS_SESSION_TOKEN`) sign requests |
| `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION` | AWS profile and region for Bedrock (an explicit region variable wins over the profile's); process environment only, see below |
| `AWS_SHARED_CREDENTIALS_FILE`, `AWS_CONFIG_FILE`, `AWS_ENDPOINT_URL_BEDROCK_RUNTIME`, `AWS_ENDPOINT_URL_BEDROCK`, `AWS_ENDPOINT_URL`, `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI`, `AWS_CONTAINER_CREDENTIALS_FULL_URI`, `AWS_WEB_IDENTITY_TOKEN_FILE` | Other locations of the AWS files, endpoints for Bedrock's runtime and control plane, and instance-role markers that produce a clear unsupported message; process environment only, see below |
| `OPENAI_CODEX_ACCESS_TOKEN`, `CODEX_AUTH_FILE` | Login of the `codex` program for `codex/` models (`~/.codex/auth.json`) |
| `GAMBIT_REPO`, `GAMBIT_BIN_DIR`, `VERSION` | For the installers and `gambit update`; see [INSTALL.md](../INSTALL.md) |

Variables that say where a provider is, which files to read or which region to use are read only from the process environment, never from a `.env` file: `OLLAMA_HOST`, `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION`, `AWS_ENDPOINT_URL`, `AWS_ENDPOINT_URL_BEDROCK`, `AWS_ENDPOINT_URL_BEDROCK_RUNTIME`, `AWS_SHARED_CREDENTIALS_FILE`, `AWS_CONFIG_FILE`, `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI`, `AWS_CONTAINER_CREDENTIALS_FULL_URI` and `AWS_WEB_IDENTITY_TOKEN_FILE`. The AWS region is put into the name of the host, so it may contain only letters, digits and `-`; anything else is refused rather than sent. `OPENROUTER_BASE_URL` and `LMSTUDIO_BASE_URL` still work as before.

## Files

Gambit writes runtime state under `~/.gambit/` (or `GAMBIT_DATA_HOME`), never in the repository:

- `config.json` — settings, including provider credentials (see [Settings](#settings)).
- `conversations/<id>/` — transcript, costs, and the agents and commands of a conversation.
- `memory/` — memories as Markdown files; `MEMORY.md` there is a generated list.
- `plans/` — plans of Plan mode.
- `commands/`, `skills/`, `prompts/`, `agents/`, `plugins/` — your own additions.
- `builtin-skills/<version>/` — files of the built-in skills, written by Gambit.
- `hooks.json`, `mcp-servers.json`, `lsp-servers.json`, `permission-rules.json`, `trusted-folders.json`, `model-selection.json` — hooks, MCP and language servers, permission rules, trusted folders and the chosen model.
- `usage/` — costs by day.
- `sessions/` — earlier prompts.
- `worktrees/` — git worktrees of agents.
- `plugin-data/` — what plugins keep, a file for each.
- `cache/`, `tmp/` — lists of models, and files on their way.

Project-level `.gambit/` holds customization only: `skills/`, `agents/`, `commands/`, `prompts/`, `plugins/`, `hooks.json`, and `permissions.json`. Commit what the whole team should have, such as `permissions.json` or `agents/`, and ignore the rest.
