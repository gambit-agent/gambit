import { appVersion } from './version'

const HELP_TEXT = `gambit ${appVersion} — TUI coding agent

USAGE
  gambit [options]                          Launch the interactive TUI
  gambit -p <prompt> [options]              Run a single prompt headlessly
  gambit acp                                Serve Gambit over ACP on stdio
  gambit install [options]                  Install the gambit CLI
  gambit update [latest|VERSION]            Update the installed CLI from GitHub Releases
  gambit --help | -h                        Show this help
  gambit --version | -V                     Print the version

SESSION
  -c, --continue                            Continue this project's most recent conversation
  -r, --resume [id|query]                   Resume by conversation id, or open the session picker
                                              (optional query pre-filters the list)
  --agent <name>                            Run the conversation as an agent: its instructions, tools and model

HEADLESS
  -p, --prompt, --print <text>              Run a single turn non-interactively and print the result
  --output-format <text|json|stream-json>   Output format for headless mode (default: text)
  --events                                  Shortcut for --output-format stream-json
  --verbose                                 Include intermediate events in headless output
  --include-partial-messages                Emit in-progress deltas when streaming JSON events
  --image <path>                           Attach an image to the prompt (repeatable)
  --allowed-tools <a,b,c>                   Comma-separated tool ids permitted during the run
  --system-prompt <text>                    Replace the default system prompt
  --append-system-prompt <text>             Append text to the system prompt (repeatable)
  --append-system-prompt-file <path>        Append the contents of a file (repeatable)
  --permission-mode <mode>                  One of: Normal, Plan, Auto-accept, acceptEdits
  --max-cost <usd>                          Stop when this run has cost that much
  --trust                                   Load the project's plugins without having trusted the folder
  --mcp-config <path>                       Path to an MCP server config JSON

ENVIRONMENT
  OPENROUTER_API_KEY                        OpenRouter key override for /connect
  GAMBIT_MODEL                              Optional default model id
  OPENROUTER_MODEL                          Back-compat default model id override
  OPENAI_CODEX_ACCESS_TOKEN                 Optional Codex subscription access token
  CODEX_AUTH_FILE                           Optional path to Codex auth.json (default ~/.codex/auth.json)
  OPENROUTER_REFERRER                       HTTP-Referer header sent to OpenRouter
  OPENROUTER_TITLE                          X-Title header sent to OpenRouter
  OPENAI_API_KEY                            OpenAI key override for /connect (otherwise ~/.gambit/config.json)
  ANTHROPIC_API_KEY                         Anthropic key override for /connect (otherwise ~/.gambit/config.json)
  ZAI_API_KEY                               Z.AI Coding Plan key override for /connect
  LMSTUDIO_BASE_URL                         LM Studio server URL override (default http://localhost:1234/v1)
  GAMBIT_MAX_DELEGATION_DEPTH               Nested delegated-agent launch depth (default: 5)
  GAMBIT_MAX_DEPTH                          Legacy alias for GAMBIT_MAX_DELEGATION_DEPTH
  GAMBIT_MAX_AGENT_STEPS                    Maximum model/tool loop steps per agent turn (default: 200)
  GAMBIT_DATA_HOME                          Override the ~/.gambit user directory (data, config, skills, commands, prompts, plugins)
  SLASH_COMMAND_TOOL_CHAR_BUDGET            Character budget for slash commands in the system prompt (default: 15000)
  SKILL_CATALOG_CHAR_BUDGET                 Character budget for the skill catalog in the activateSkill tool (default: 8000)
  PROJECT_DOC_MAX_BYTES                     Byte limit for the project-doc prompt fragment (default: 64000)
  PROJECT_DOC_FALLBACK_FILENAMES            Comma-separated fallback project doc filenames
  WORKSPACE_ROOT                            Override the workspace root directory
`

const ACP_HELP_TEXT = `gambit acp — Agent Client Protocol server

USAGE
  gambit acp

Runs an ACP v1 agent over newline-delimited JSON-RPC on stdin/stdout. The ACP
client supplies the workspace directory when it creates or resumes a session.
Configure provider credentials in Gambit before connecting. ACP clients can select
the model through session configuration or with /model <model-id>.
`

export function printHelp(): void {
  process.stdout.write(HELP_TEXT)
}

export function printAcpHelp(): void {
  process.stdout.write(ACP_HELP_TEXT)
}
