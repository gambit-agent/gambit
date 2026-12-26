# config.json and Model Selection

Verified against `src/session/user-config.ts`, `src/config.ts`, `src/lib/providers.ts`, `src/lib/provider-credentials.ts`, `src/app/bootstrap.ts`, `src/conversation/summarizer.ts`, `src/session/model-selection.ts`, `src/lib/codex-auth.ts`, `src/ui/theme.ts`.

## Location and file behavior

- Path: `$GAMBIT_DATA_HOME/config.json` when `GAMBIT_DATA_HOME` is set, otherwise `~/.gambit/config.json`.
- There is no project-level `config.json`.
- Gambit writes 2-space JSON with a trailing newline and file mode `0600` (chmod best effort).
- Gambit's writers do read-modify-write and preserve unknown top-level keys, **except** the legacy top-level key `openRouterApiKey`, which is stripped on every write.
- Parsing is lenient: invalid JSON is treated as `{}` (all defaults) without an error; invalid values fall back to their defaults.
- Writers serialize in-process, but a manual edit made while Gambit is running can be overwritten by a concurrent app write (`/connect`, `/themes`, `/sidebar`, "always allow" rule, spending limit).

## Keys and defaults

| Key | Type | Default | Accepted shapes / notes | When read |
|---|---|---|---|---|
| `maxDepth` | number \| null | `null` (effective `5`) | Aliases accepted: `max_depth`, `maxDelegationDepth` (first present wins). Parsed as a positive integer (floored, minimum 1). Env `GAMBIT_MAX_DELEGATION_DEPTH` (legacy `GAMBIT_MAX_DEPTH`) overrides both config and default. | Startup (`resolveMaxDelegationDepth`) |
| `theme` | string \| null | `null` -> `gambit-dark` | Valid IDs: `gambit-dark`, `gambit-light`, `github-dark`, `github-light`, `dracula`, `one-dark`, `monokai-pro`, `solarized-dark`, `solarized-light`, `nord`, `tokyo-night`, `gruvbox-dark`, `catppuccin-mocha`. Unknown ID falls back to `gambit-dark` at apply time. | Startup; `/themes` applies live and writes |
| `showThinking` | boolean | `false` | Only literal `true` enables it. Alias `show_thinking` accepted. TUI has a session-only toggle (Tab when no next-prompt suggestion is shown); it does not persist. | Startup |
| `sidebar` | boolean | `true` | Only `false` disables it. `writeSidebarPreference` writes this key. | Startup; `/sidebar` toggles live and writes |
| `animations` | boolean | `true` | Only `false` disables it. Also disabled when `SSH_CONNECTION` is set. | Startup |
| `nextSteps` | boolean | `true` | Only `false` disables it. Replies end with what to do next; headless runs never offer next steps. | Startup |
| `spendingLimit` | number \| null | `null` (no limit) | US dollars. Only a number `> 0` is kept; `0`, negative, non-number -> `null`. Default limit for conversations without their own limit. `/cost limit <amount> everywhere` / `off everywhere` writes this key live; `/cost limit <amount>` without `everywhere` only sets a per-conversation limit in that conversation's `usage.jsonl`. | Startup |
| `compactionModel` | string \| null | `null` | Model id used to write compaction summaries; `null` uses the conversation's own model. Used as given (does not inherit the conversation's provider slug). | Each compaction (live) |
| `providers` | object | `{}` | Map of provider id -> credential. Unknown provider ids are dropped on read. See below. | Startup (primed into memory); `/connect` writes and updates live |

Recommended JSON (all keys optional; omit to keep a default):

```json
{
  "maxDepth": 5,
  "theme": "nord",
  "showThinking": false,
  "sidebar": true,
  "animations": true,
  "nextSteps": true,
  "spendingLimit": 5,
  "compactionModel": null,
  "providers": {}
}
```

### providers credential objects

Recognized provider ids: `openrouter`, `openai`, `chatgpt`, `anthropic`, `lmstudio`, `zai`. A credential object keeps `apiKey` / `baseURL` (string or null) plus optional `accessToken`, `refreshToken`, `expiresAt` (finite number, floored, >= 0; epoch milliseconds), and `accountId`. A credential with none of `apiKey`, `baseURL`, `accessToken`, `refreshToken` is dropped on read.

Example (values are placeholders - never echo real ones):

```json
{
  "providers": {
    "openrouter": { "apiKey": "sk-or-...", "baseURL": null },
    "openai": { "apiKey": "sk-...", "baseURL": null },
    "lmstudio": { "apiKey": null, "baseURL": "http://localhost:1234/v1" },
    "chatgpt": {
      "apiKey": null,
      "baseURL": null,
      "accessToken": "...",
      "refreshToken": "...",
      "expiresAt": 1799999999000,
      "accountId": "..."
    }
  }
}
```

Credential resolution (`getProviderCredential`): saved `providers[id]` first, then the provider's environment variable as fallback. Requirements:

| Provider id | Auth method | Routing / model ids | Env fallback |
|---|---|---|---|
| `openrouter` | api-key | Bare `vendor/model` ids (default route) | `OPENROUTER_API_KEY` |
| `openai` | api-key | `openai:<model>` | `OPENAI_API_KEY` |
| `chatgpt` | oauth | `chatgpt:<model>`; connected with `/connect chatgpt` device OAuth; tokens saved in `providers.chatgpt` | none |
| `anthropic` | api-key | `anthropic:<model>` | `ANTHROPIC_API_KEY` |
| `lmstudio` | local | `lmstudio:<model>`; default base URL `http://localhost:1234/v1` if none set | `LMSTUDIO_BASE_URL` |
| `zai` | api-key | `zai:<model>`; default base URL `https://api.z.ai/api/coding/paas/v4` if none set | `ZAI_API_KEY` |

- `api-key` providers need an `apiKey`; `oauth` needs `accessToken` or `refreshToken`; `local` needs a `baseURL`.
- Saved config values win over environment variables. Manual edits to `config.json` apply only after restart; `/connect` applies immediately.
- Codex subscription models (`codex/<model>` or `openai-codex/<model>`) do **not** use `config.json`. They use `OPENAI_CODEX_ACCESS_TOKEN` or `CODEX_ACCESS_TOKEN`, otherwise `CODEX_AUTH_FILE` or `~/.codex/auth.json` (`tokens.access_token`, `tokens.refresh_token`, `tokens.account_id`). Refreshed tokens are written back to that auth file.
- OpenRouter request headers: `OPENROUTER_REFERRER` (default `https://github.com/opentui/gambit`) and `OPENROUTER_TITLE` (default `Gambit TUI Agent`).

## model-selection.json

Path: `$GAMBIT_DATA_HOME/model-selection.json` (same user data home; flat, not per workspace).

```json
{
  "modelId": "codex/gpt-5.6-luna",
  "reasoningEffort": "low",
  "providerSlug": null
}
```

- `modelId` (required): non-empty trimmed string. If missing/invalid the file is treated as no selection.
- `reasoningEffort`: optional; kept only if it matches `^[a-z][a-z0-9_-]{0,31}$`, otherwise `null`. Known values: `ultra`, `max`, `xhigh`, `high`, `medium`, `low`, `minimal`, `none` (providers clamp what they support).
- `providerSlug`: optional OpenRouter provider preference; normalized to lowercase and must match `^[a-z0-9][a-z0-9._-]*(?:/[a-z0-9][a-z0-9._-]*)*$` (a leading `provider:` or `provider=` is stripped), otherwise `null`.

How it is used:

- The TUI writes it when the user picks a model in `/model` or changes reasoning effort. It loads the persisted selection at mount; an `--agent` session agent's own model wins until the user picks another.
- Headless `-p` and ACP read it at session start. If there is no selection, `GAMBIT_MODEL` (fallback `OPENROUTER_MODEL`) supplies the default model; if neither exists, headless exits with "no model selected".
- The supported TUI command is `/model` (opens the picker, or filters with `/model <query>`). ACP accepts `/model <model-id>`. A headless error message still mentions `:model <model-id>`, but `:model` is not routed as a command; use `/model` in the TUI or edit `model-selection.json`.
- Manual edits to `model-selection.json` apply at the next launch/session. Do not edit it while Gambit is running unless necessary.

## Environment variables (startup)

Read from the process environment when Gambit starts (`src/config.ts`, `src/app/help.ts`):

| Variable | Effect / default |
|---|---|
| `GAMBIT_DATA_HOME` | Overrides `~/.gambit` for all user-level data/config/skills/commands/prompts/plugins |
| `WORKSPACE_ROOT` | Overrides the workspace root (default `process.cwd()`) |
| `GAMBIT_MODEL`, `OPENROUTER_MODEL` | Default model id if no persisted selection (`GAMBIT_MODEL` wins) |
| `GAMBIT_MAX_DELEGATION_DEPTH`, `GAMBIT_MAX_DEPTH` | Max nested delegation depth; overrides `config.json` `maxDepth`; default `5` |
| `GAMBIT_MAX_AGENT_STEPS` | Max model/tool loop steps per agent turn; default `200` |
| `GAMBIT_MAX_DIRECT_MCP_TOKENS` | MCP tool definition token threshold for on-demand loading; default `2000` |
| `SLASH_COMMAND_TOOL_CHAR_BUDGET` | Budget for slash-command definitions in the system prompt; default `15000` |
| `SKILL_CATALOG_CHAR_BUDGET` | Budget for the skill catalog in the `activateSkill` description; default `8000` |
| `PROJECT_DOC_MAX_BYTES` | Byte limit for the project-doc prompt fragment; default `64000` |
| `PROJECT_DOC_FALLBACK_FILENAMES` | Fallback project doc filenames, separated by comma/semicolon/newline |
| `SSH_CONNECTION` | When set, animations are disabled (`showAnimations = config.animations && !SSH_CONNECTION`) |
| `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `ZAI_API_KEY`, `LMSTUDIO_BASE_URL` | Provider credential/base URL fallbacks (see provider table) |
| `OPENAI_CODEX_ACCESS_TOKEN`, `CODEX_ACCESS_TOKEN`, `CODEX_AUTH_FILE` | Codex subscription token / auth file (`~/.codex/auth.json` default) |
| `OPENROUTER_REFERRER`, `OPENROUTER_TITLE` | Outbound OpenRouter attribution headers |

Environment changes affect only new processes. They are not written to `config.json`.
