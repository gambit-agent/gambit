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
| `imageProtocol` | `"blocks"` | How images are drawn. `auto` draws them sharply where the terminal says it can, `kitty` and `sixel` force a way. New, so it has to be asked for |
| `sandbox` | `false` | Confine commands the model starts with `bash`: `true`, or `{"enabled": true, "network": false, "writable": ["..."]}`; see [Sandbox](sandbox.md) |
| `spendingLimit` | none | US dollars a conversation may cost before Gambit asks, unless it has a limit of its own |
| `compactionModel` | none | Model that summarizes long conversations, instead of the one in use |
| `autoReview` | `false` | Have a model judge risky calls before you are asked; see [Auto-review](permissions.md#auto-review) |
| `autoReviewModel` | none | Model for that reviewer, instead of the one in use |
| `providers` | `{}` | Keys and logins, see below |

`providers` has the credentials that `/connect` writes. A key there comes before one from the environment. `maxDepth` and `animations` of version 0.25 have no effect any more.

![The list of themes](images/themes.png)

Environment variables, also from a `.env` file in the folder where Gambit starts. Those marked with ¹ count only in the environment itself.

| Variable | Meaning |
|---|---|
| `GAMBIT_DATA_HOME` ¹ | Folder instead of `~/.gambit` |
| `WORKSPACE_ROOT` ¹ | Workspace instead of the current folder |
| `GAMBIT_MODEL`, `OPENROUTER_MODEL` | Model when none was chosen |
| `GAMBIT_MAX_DIRECT_MCP_TOKENS` | How large the tools of MCP servers may be before they are only listed by name (2,000) |
| `GAMBIT_IMAGE_PROTOCOL` | The same as `imageProtocol`, and comes before it |
| `GAMBIT_LMSTUDIO_CONTEXT_LENGTH` | Window of models in LM Studio |
| `GAMBIT_OLLAMA_CONTEXT_LENGTH` | Window sent as `num_ctx` to Ollama (by default the `num_ctx` of its Modelfile, or else up to 32,768 tokens; more needs more memory). No model gets more than it can take |
| `PROJECT_DOC_MAX_BYTES` | Most that project docs add to the prompt (64,000) |
| `PROJECT_DOC_FALLBACK_FILENAMES` ¹ | Names to try where there is no `AGENTS.md`, separated by commas |
| `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ZAI_API_KEY` | Keys of providers |
| `OPENROUTER_BASE_URL`, `LMSTUDIO_BASE_URL` ¹ | Address of OpenRouter and LM Studio (`http://localhost:1234/v1`). Without encryption (`http://`), OpenRouter's has to be on this computer. LM Studio's and Ollama's may be anywhere, so that they can be in your own network; Gambit does not check that, and anybody on the way can read what is sent, a key included |
| `OLLAMA_HOST` ¹ | Address of Ollama: `localhost:11434`, `http://host:11434`, `https://host` and so on. Without a port it is 11434, or the usual one with `https://` |
| `AWS_BEARER_TOKEN_BEDROCK` ¹ | Bedrock API key. Without one, `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (and `AWS_SESSION_TOKEN`) ¹ sign requests |
| `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION` ¹ | AWS profile and region for Bedrock (an explicit region variable wins over the profile's) |
| `AWS_SHARED_CREDENTIALS_FILE`, `AWS_CONFIG_FILE` ¹ | Other locations of the AWS files |
| `AWS_ENDPOINT_URL_BEDROCK_RUNTIME`, `AWS_ENDPOINT_URL_BEDROCK`, `AWS_ENDPOINT_URL` ¹ | Other addresses for Bedrock's runtime and control plane |
| `AWS_CONTAINER_CREDENTIALS_RELATIVE_URI`, `AWS_CONTAINER_CREDENTIALS_FULL_URI`, `AWS_WEB_IDENTITY_TOKEN_FILE` ¹ | Roles of a container or instance. Gambit does not support them and says so |
| `OPENAI_CODEX_ACCESS_TOKEN`, `CODEX_AUTH_FILE` ¹ | Login of the `codex` program for `codex/` models (`~/.codex/auth.json`) |
| `GAMBIT_REPO`, `GAMBIT_BIN_DIR`, `VERSION` | For the installers and `gambit update`; see [INSTALL.md](../INSTALL.md) |

Variables marked with ¹ do not count in a `.env` file, and Gambit says so when it leaves one out: a folder must not decide where requests and keys go, which files are read, where your settings are, where Gambit works, or whose AWS or Codex account gets the conversation. Many projects keep the AWS keys of their own program in a `.env`. The AWS region, also the one of a profile, becomes part of the host's name and may hold only letters, digits and `-`.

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
