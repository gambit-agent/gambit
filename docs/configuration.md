# Configuration

## Providers

![The list of providers, with OpenRouter connected](images/connect.png)

Type `/connect` and pick one. `/model` then lists its models. `/connect <provider>` on one that is connected disconnects it.

- **To get a key**, press `Ctrl+O` or click the address in the dialog. The page with your keys opens in the browser.
- **To sign in to ChatGPT**, press `Enter` to open the page, and paste the code there: Gambit has already copied it. `C` copies it again, `L` copies the address. The dialog says how long the code is good, and closes by itself when you are done.
- **Over SSH** the browser is on your own computer, so Gambit copies the address instead of opening it, if your terminal allows that (OSC 52).

![Signing in to ChatGPT: the code is copied, and Enter opens the page](images/sign-in.png)

Without a model so far, `/model` opens right after you connect.

| Provider | It asks for | Models are called | Or set |
|---|---|---|---|
| OpenRouter | An API key | `anthropic/claude-sonnet-5.6` | `OPENROUTER_API_KEY` |
| OpenAI | An API key | `openai:gpt-6-astra` | `OPENAI_API_KEY` |
| ChatGPT Plus/Pro | A sign-in in the browser, with a code | `chatgpt:<model>` | |
| Anthropic | An API key | `anthropic:claude-opus-5-6` | `ANTHROPIC_API_KEY` |
| Z.AI Coding Plan | An API key | `zai:<model>` | `ZAI_API_KEY` |
| [LM Studio](#models-on-your-own-computer) | Its address, no key | `lmstudio:<model>` | `LMSTUDIO_BASE_URL` |
| [Ollama](#models-on-your-own-computer) | Its address, no key | `ollama:<model>` | `OLLAMA_HOST` |
| [Amazon Bedrock](#amazon-bedrock) | A Bedrock API key | `bedrock:<model or profile id>` | `AWS_BEARER_TOKEN_BEDROCK` |
| [Custom provider](#custom-provider) | Its address; a key when it wants one | `custom:<model>` | `GAMBIT_CUSTOM_BASE_URL` |

Models without a provider in front are OpenRouter's. `codex/<model>` uses the login of OpenAI's `codex` program, when you have that.

### Choosing a model

`/model` lists the models of all connected providers. Type to search, and `Enter` picks one. `/model <id>` takes one directly. For many models, a second dialog follows:

![The options of a model: how hard it thinks, and who runs it](images/model.png)

- **Reasoning effort**, with `Left` and `Right`: how hard the model thinks before it answers. More takes longer and costs more. Only the levels that the model knows are shown.
- **Provider**, with `Up` and `Down`, for models of OpenRouter: which company runs the model. `Auto routing` leaves that to OpenRouter. `Fastest (nitro)` takes the one with the most tokens per second, which can cost more; `:nitro` after the id does the same.

The choice is kept for later sessions. `-m <id>` sets the model for one start. Agents take the model of the conversation, unless you choose another one [for their kind](#models-for-agents) or in the file of a [custom agent](agents.md#custom-agents).

### Models on your own computer

Start [LM Studio](https://lmstudio.ai/docs/local-server) or [Ollama](https://ollama.com/download), get a model there, and use `/connect ollama` or `/connect lmstudio`. The address that Gambit offers is right when it runs on the same computer. It costs nothing, and the conversation stays on your computer. Web pages, MCP servers and commands still use the network.

- **The model has to be able to call tools**, and needs a window of at least 4,000 tokens; more is much better. With less than 40,000, a conversation [begins with less](guide.md#small-windows). The list of Ollama's models marks those that cannot.
- **Window of Ollama:** Gambit asks for what the model's Modelfile sets (`num_ctx`), and otherwise for up to 32,768 tokens. A larger one needs more memory: `GAMBIT_OLLAMA_CONTEXT_LENGTH=65536` in your environment asks for that. `contextWindow` in the [settings](#settings) does it for one model, and comes before the variable. A model never gets more than it can take.
- **Window of LM Studio:** Gambit asks with which window the model is loaded. `GAMBIT_LMSTUDIO_CONTEXT_LENGTH` sets another number for all models there.
- **On another computer** in your network, type its address, such as `http://192.168.1.20:11434`. Without `https://`, anybody on the way can read what is sent, a key included.
- How hard a model of Ollama thinks can be chosen with `/model` in the terminal UI, but not in editors.

Ollama support is new, and has only been tried with a server made for the tests, not with Ollama itself.

### Custom provider

Any server that speaks the OpenAI form — a gateway such as [Kilo](https://kilo.ai), a proxy, a local server — can be connected by its address: `/connect custom`, then type the base URL, for example `https://api.kilo.ai/api/gateway`. Its models are called `custom:<model>`, with the model's own name after the colon, slashes and all: `custom:kilo-auto/free`.

Gambit asks the server for its list of models (`GET <base URL>/models`) and takes from it what it says: the window (also as vLLM, SGLang and llama.cpp name it), prices, whether a model takes images, can call tools, and can be told how hard to think. A list that only names its models works too. Gambit then goes by the name for the window, and assumes 128,000 tokens when that says nothing. When your model takes in less, set its window with `contextWindow` (see [Settings](#settings)). When it turns a request down, Gambit [makes the conversation shorter](guide.md#long-conversations) and goes on. Some servers cut off the beginning without saying so: use `/compact` in time there. A model whose list says it cannot call tools is marked in `/model`. The list is kept for a day, and the last one is used when the server cannot be reached. The window is asked for again when a message is sent and the last answer is older than 10 minutes, because a server can be started anew with another one.

The key is optional — some gateways answer without one. When yours wants one, put it in `~/.gambit/config.json` or the environment:

```json
{
  "providers": {
    "custom": { "baseURL": "https://api.kilo.ai/api/gateway", "apiKey": "..." }
  }
}
```

```bash
export GAMBIT_CUSTOM_BASE_URL=https://api.kilo.ai/api/gateway
export GAMBIT_CUSTOM_API_KEY=...        # only when the server wants one
```

A conversation costs what the server itself reports, or else what the prices in its list make of it, so `spendingLimit` and `--max-cost` count. When the server reports nothing and its list has no price, or one that depends on the model behind it, **the requests add nothing to the total, so no limit stops them.** `/cost` lists them as without a known price, and those of free models as well. The prices cannot be set by hand yet.

An address has to start with `https://`, unless the server is on this computer. When yours is on another computer and has no encryption, say so in your own settings — `"allowHttp": true` beside `baseURL`, or `GAMBIT_CUSTOM_ALLOW_HTTP=true`. A project cannot say it for you: neither the address, the key nor `allowHttp` count in a `.env` file. Without encryption, anybody on the way can read the conversation and the key.

### Amazon Bedrock

Bedrock needs a **region** and a way to sign in:

```bash
export AWS_REGION=us-east-1
export AWS_BEARER_TOKEN_BEDROCK=...    # a Bedrock API key
gambit
```

Instead of setting the key, you can type it into `/connect bedrock`. Without a key, Gambit takes `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, or the profile in `AWS_PROFILE` (`default` unless set) from `~/.aws/credentials` and `~/.aws/config`. The region can be in the profile, too.

Not supported are SSO, assumed roles, credential processes, and the roles of an instance or container. Gambit says so when a profile needs one.

This is new, and has only been tried with a server made for the tests, not with Amazon's.

## Settings

`/settings` shows everything you can choose, and changes it:

![The settings: a model for each kind of agent, and how Gambit works and looks](images/settings.png)

- `Up` and `Down` move, and typing searches. `Enter` changes the chosen setting: it opens the list of models or themes, takes the next choice, or lets you type a value, for the spending limit and for when to summarize. `Left` and `Right` go through the choices, and `Del` takes yours back.
- `/settings <name> <value>` does the same without the dialog, also with `gambit -p` and in editors: `/settings reviewer anthropic:claude-sonnet-5-6 medium`. `/settings reviewer default` takes it back. `/settings` alone lists all of them there.
- Or tell Gambit what you want, such as "use Sonnet for reviews from now on". It knows these settings.

They live in `~/.gambit/config.json` (under `GAMBIT_DATA_HOME` when set), and every entry is optional. `agentModels`, `compactionModel`, `compactAt`, `models`, `keepCacheWarm`, `spendingLimit`, `trace` and `providers` count from the next message on, also when you change the file by hand, and `autoReview`, `autoReviewModel`, `notifications`, `sidebar`, `showThinking` and `theme` at once with `/settings`. The others count after a restart:

| Entry | Default | Meaning |
|---|---|---|
| `theme` | `"dark-blood"` | The colours. [Themes](themes.md) has all names, with a picture of each |
| `sidebar` | `true` | Show the sidebar when there is room |
| `notifications` | `"desktop"` | How you are called when Gambit asks something, or has worked for 10 seconds or more and ended, while its window is not in front: `desktop`, `bell` (for tmux and terminals that show no notifications) or `off`. Only where the terminal tells whether it is in front: tmux needs `focus-events on` |
| `showThinking` | `false` | Show what the model thinks |
| `nextSteps` | `true` | End answers with what could come next |
| `lsp` | `true` | Use [language servers](lsp.md) |
| `updateCheck` | `true` | Look for a [newer release](../INSTALL.md#update) when the terminal UI starts, by asking GitHub |
| `trace` | `false` | Record every request to a model, so that [`gambit trace`](guide.md#what-was-sent-to-the-model) can show its prompt and tools, too. A trace holds everything the model was sent, also what it read in files, but not the [keys that Gambit knows](permissions.md#hidden-keys), and of `/side` only the numbers. It is kept in the folder of the conversation and deleted with it. Turned on, it counts from the next message. Turned off with `/settings` in the running terminal UI, it ends at once, otherwise with the next message. `GAMBIT_TRACE=1` does it for one run, whatever is set here, and does not count in `.env` |
| `imageProtocol` | `"blocks"` | How [images](guide.md#images) are drawn: `blocks`, `auto` (sharp where the terminal can), `kitty` or `sixel` |
| `sandbox` | `false` | Confine the commands that Gambit runs: `true`, or `{"enabled": true, "network": false, "writable": ["..."]}`; see [Sandbox](sandbox.md) |
| `spendingLimit` | none | US dollars a conversation may cost before Gambit asks, unless it has a limit of its own |
| `agentModels` | `{}` | [Models for kinds of agents](#models-for-agents) |
| `compactionModel` | none | Model that summarizes long conversations, instead of the one in use |
| `compactAt` | `"85%"` | From when on older messages are summarized: tokens, such as `180000` or `"180k"`, or a share of the window, such as `"70%"`. At least 50,000 tokens or 10%, at most 95%; 16,000 tokens stay free, in small windows 15%, and below 10,000 tokens up to 1,500. `"off"` is the usual value. For one model: `"models": { "<id as in /model>": { "compactAt": "100k" } }` |
| `models` | none | The window of a model, by its id as in `/model`: `"models": { "custom:local-coder": { "contextWindow": 32768 } }`, at least 4,000 tokens. With less than 40,000 a conversation [begins with less](guide.md#small-windows), and with less than 128,000 results are shorter. It comes before what the server says, except when the model turns down a longer request, and with Ollama counts up to what the model can take. `/context` says which window counts. `compactAt` can be in the same entry |
| `autoReview` | `false` | Have a model judge calls before you are asked; see [Auto-review](permissions.md#auto-review) |
| `autoReviewModel` | none | Model for that reviewer, instead of the one in use |
| `keepCacheWarm` | `"working"` | Keep [what the provider has cached](#keeping-the-cache): `working`, `always` or `off` |
| `providers` | `{}` | Keys and logins, see below |

For example:

```json
{
  "theme": "nord",
  "spendingLimit": 5,
  "sandbox": true
}
```

### Models for agents

Agents run on the model of the conversation, and think as hard, unless you choose something else for their kind. For example, a fast model for searching, and a careful one for reviews:

```json
{
  "agentModels": {
    "reviewer": { "model": "anthropic:claude-opus-5-6", "effort": "high" },
    "explorer": { "model": "zai:glm-4.5-air" },
    "worker": { "effort": "low" }
  }
}
```

| `/settings` | Entry | For |
|---|---|---|
| Reviewer | `reviewer` | [`/review`](review.md): the agents that look for problems, and those that check what was found |
| Explorer | `explorer` | Searching and reading |
| Worker | `worker` | Changing files and running commands, also in teams and swarms |
| General agent | `default` | Agents without a kind |

- `effort` or `host` alone keeps the model of the conversation. `host` is the only host OpenRouter may use, and a model there can end in `:nitro` for the fastest one.
- A name of [your own agents](agents.md#custom-agents) works in the file as well, and comes before the `model` in the agent's own file. A workflow that names a model for an agent comes before both.
- Teams and swarms are led by the conversation, so their lead has its model.
- Agents that run already keep theirs.

### Keeping the cache

Claude forgets what it has cached of a conversation five minutes after it was used last, and the next request then costs many times as much. While Gambit waits for a long command or for agents, it therefore sends its last request again shortly before that, with an answer of one token. It does so only when that saves at least five cents, for an hour at most, and never past a spending limit.

- `working` does this while a turn or agents of the conversation are at work.
- `always` goes on for up to half an hour after an answer, in case you write again. That is a bet: in a long conversation it can cost some cents for each pause and saves more when you do come back in time.
- `off` never does it.

This is for Claude models since 4.6, connected directly or over Amazon Bedrock. Others keep their cache longer, or cost nothing by the token. It is left out when a hook for `PreModel` decides about requests. `/cost` shows it as "Keeping the cache".

`providers` has the keys that `/connect` writes. A key there comes before one from the environment. `maxDepth` and `animations` of version 0.25 have no effect any more. `skippedUpdate` is the release you skipped.

## Environment variables

They also count in a `.env` file in the folder where Gambit starts, except for those marked with ¹.

| Variable | Meaning |
|---|---|
| **Gambit** | |
| `GAMBIT_DATA_HOME` ¹ | Folder instead of `~/.gambit` |
| `WORKSPACE_ROOT` ¹ | Workspace instead of the current folder |
| `GAMBIT_MODEL`, `OPENROUTER_MODEL` | Model when none was chosen |
| `GAMBIT_MAX_DIRECT_MCP_TOKENS` | How large the tools of MCP servers may be before they are only [listed by name](mcp.md#tools-on-demand) (1,000) |
| `GAMBIT_IMAGE_PROTOCOL` | The same as `imageProtocol`, and comes before it |
| `GAMBIT_TRACE` ¹ | `1` records requests and `0` does not, whatever the setting `trace` says |
| `PROJECT_DOC_MAX_BYTES` | Most that `AGENTS.md` files add to the prompt (64,000) |
| `PROJECT_DOC_FALLBACK_FILENAMES` ¹ | Names to try where there is no `AGENTS.md`, separated by commas |
| `GAMBIT_ACP_VERSION` | `1` lets `gambit acp` speak only version 1 of its protocol; see [acp.md](acp.md) |
| `GAMBIT_REPO`, `GAMBIT_BIN_DIR`, `VERSION` ¹ | For the installers and `gambit update`; see [INSTALL.md](../INSTALL.md) |
| **Providers** | |
| `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ZAI_API_KEY` | Keys |
| `OPENROUTER_BASE_URL` ¹ | Another address for OpenRouter. It has to be `https://`, unless it is on this computer |
| `LMSTUDIO_BASE_URL` ¹ | Address of LM Studio (`http://localhost:1234/v1`) |
| `OLLAMA_HOST` ¹ | Address of Ollama: `localhost:11434`, `http://host:11434`, `http://[::1]:11434`, `https://host`. Without a port it is 11434, or the usual one with `https://` |
| `GAMBIT_LMSTUDIO_CONTEXT_LENGTH`, `GAMBIT_OLLAMA_CONTEXT_LENGTH` | Window of the models there, in tokens |
| `GAMBIT_CUSTOM_BASE_URL` ¹, `GAMBIT_CUSTOM_API_KEY` ¹ | Address and key of a [custom provider](#custom-provider); the key may be left out |
| `GAMBIT_CUSTOM_ALLOW_HTTP` ¹ | `true` lets the custom address go without encryption, away from this computer |
| `OPENAI_CODEX_ACCESS_TOKEN`, `CODEX_ACCESS_TOKEN`, `CODEX_AUTH_FILE` ¹ | Login of the `codex` program (`~/.codex/auth.json`) |
| **Amazon Bedrock** | |
| `AWS_BEARER_TOKEN_BEDROCK` ¹ | Bedrock API key |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` ¹ | Access keys, when there is no Bedrock API key |
| `AWS_PROFILE`, `AWS_REGION`, `AWS_DEFAULT_REGION` ¹ | Profile and region. A region here comes before that of the profile |
| `AWS_SHARED_CREDENTIALS_FILE`, `AWS_CONFIG_FILE` ¹ | Other places of the files in `~/.aws` |
| `AWS_ENDPOINT_URL_BEDROCK_RUNTIME`, `AWS_ENDPOINT_URL_BEDROCK`, `AWS_ENDPOINT_URL` ¹ | Other addresses of Bedrock: for requests, for the list of models, for both |

¹ Counts only in the environment itself. A `.env` file can come with a repository, and a folder must not decide where your keys go, whose account is used, which files are read, where your settings are, or that requests are recorded. Gambit says so when it leaves one out. Many projects also keep the AWS keys of their own program in a `.env`.

## Files

Gambit keeps its things in `~/.gambit/` (or `GAMBIT_DATA_HOME`), never in the repository. `config.json` and `mcp-oauth.json` hold keys, so do not share them:

- `config.json` — settings, including provider credentials (see [Settings](#settings)).
- `conversations/<id>/` — transcript, costs, and the agents and commands of a conversation. `output/` has the [long output](guide.md#long-output-of-commands) of its commands, which can contain secrets that are not [hidden](permissions.md#hidden-keys). `changes/` has copies of changed files for undo, with the keys in them. `trace/` has recorded requests, and `trace.html` is the last page of [`gambit trace`](guide.md#what-was-sent-to-the-model).
- `trace.html` — the last page of `gambit trace --project` or `--all`.
- `memory/` — memories as Markdown files; `MEMORY.md` there is a generated list.
- `plans/` — plans of Plan mode.
- `commands/`, `skills/`, `prompts/`, `agents/`, `plugins/` — your own additions.
- `builtin-skills/<version>/` — files of the built-in skills, written by Gambit.
- `mcp-oauth.json` — logins of [MCP servers](mcp.md#signing-in).
- `hooks.json`, `mcp-servers.json`, `lsp-servers.json`, `permission-rules.json`, `trusted-folders.json`, `model-selection.json` — hooks, MCP and language servers, permission rules, trusted folders and the chosen model.
- `usage/` — costs by day.
- `sessions/` — earlier prompts.
- `worktrees/` — git worktrees of agents.
- `plugin-data/` — what plugins keep, a file for each.
- `cache/`, `tmp/` — lists of models, and files on their way.

A project's `.gambit/` holds only what changes how Gambit works there: `skills/`, `agents/`, `commands/`, `prompts/`, `plugins/`, `hooks.json`, and `permissions.json`. Commit what the whole team should have, such as `permissions.json` or `agents/`, and ignore the rest.
