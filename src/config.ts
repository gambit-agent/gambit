import path from "node:path";

const DEFAULT_PROJECT_DOC_MAX_BYTES = 64_000;
const DEFAULT_SLASH_COMMAND_CHAR_BUDGET = 15_000;
const DEFAULT_SKILL_CATALOG_CHAR_BUDGET = 8_000;
const DEFAULT_MAX_AGENT_STEPS = 200;
const DEFAULT_MAX_DIRECT_MCP_TOKENS = 2_000;
export const DEFAULT_MAX_DELEGATION_DEPTH = 5;
const maxDelegationDepthEnv =
  Bun.env.GAMBIT_MAX_DELEGATION_DEPTH?.trim()
  || Bun.env.GAMBIT_MAX_DEPTH?.trim()
  || undefined;
const envMaxDelegationDepth = parseOptionalPositiveInteger(maxDelegationDepthEnv);

/**
 * Absolute path to the active workspace root. Defaults to `process.cwd()` but
 * can be overridden via the `WORKSPACE_ROOT` environment variable.
 */
export let workspaceRoot = computeWorkspaceRoot(Bun.env.WORKSPACE_ROOT);

/** Optional default LLM identifier supplied by environment configuration. */
export const defaultModel = Bun.env.GAMBIT_MODEL?.trim() || Bun.env.OPENROUTER_MODEL?.trim() || null;

/** HTTP Referer header sent to OpenRouter for attribution. */
export const refererHeader = Bun.env.OPENROUTER_REFERRER ?? "https://github.com/opentui/gambit";

/** X-Title header sent to OpenRouter. */
export const titleHeader = Bun.env.OPENROUTER_TITLE ?? "Gambit TUI Agent";

/** Presets shown when the user wants a free/cheap model option. */
export const freeModelPresets = ["qwen/qwen3.6-plus"] as const;

/** Presets shown when the user wants a Codex subscription model. */
export const codexModelPresets = ["codex/gpt-5.6", "codex/gpt-5.5", "codex/gpt-5.4"] as const;

/** Maximum characters to read from a single file before truncation. */
export const MAX_FILE_CHARS = 60_000;

/** Maximum characters of shell output to inline before truncation or artifact storage. */
export const MAX_SHELL_OUTPUT = 20_000;

/** Fallback context window when provider metadata is unavailable. */
export const DEFAULT_MODEL_CONTEXT_LENGTH = 128_000;

/** Maximum characters of tool output to inline before writing an artifact. */
export const MAX_INLINE_TOOL_RESULT_CHARS = 8_000;

/** Timeout for fetching model metadata from OpenRouter. */
export const MODEL_METADATA_TIMEOUT_MS = 10_000;

/** Parsed byte limit for the project-doc prompt fragment. */
export const projectDocMaxBytes = parseEnvInteger(
  Bun.env.PROJECT_DOC_MAX_BYTES,
  DEFAULT_PROJECT_DOC_MAX_BYTES,
  0,
);

/** Fallback filenames scanned for project docs when no explicit doc is provided. */
export const projectDocFallbackFilenames = parseProjectDocFallbacks(
  Bun.env.PROJECT_DOC_FALLBACK_FILENAMES,
);

/** Character budget for embedding slash-command definitions into the system prompt. */
export const slashCommandCharBudget = parseEnvInteger(
  Bun.env.SLASH_COMMAND_TOOL_CHAR_BUDGET,
  DEFAULT_SLASH_COMMAND_CHAR_BUDGET,
  0,
);

/** Character budget for the skill catalog embedded in the `activateSkill` tool description. */
export const skillCatalogCharBudget = parseEnvInteger(
  Bun.env.SKILL_CATALOG_CHAR_BUDGET,
  DEFAULT_SKILL_CATALOG_CHAR_BUDGET,
  0,
);

/** Definitions of MCP tools larger than this together are only loaded when needed. */
export const maxDirectMcpTokens = parseEnvInteger(
  Bun.env.GAMBIT_MAX_DIRECT_MCP_TOKENS,
  DEFAULT_MAX_DIRECT_MCP_TOKENS,
  0,
);

/** Maximum model/tool loop steps per agent turn. */
export const maxAgentSteps = parseEnvInteger(
  Bun.env.GAMBIT_MAX_AGENT_STEPS,
  DEFAULT_MAX_AGENT_STEPS,
  1,
);

/** Maximum nested delegated-agent launch depth. */
export const maxDelegationDepth = envMaxDelegationDepth ?? DEFAULT_MAX_DELEGATION_DEPTH;

/** Maximum inline characters for aggregated delegated-agent output. */
export const MAX_AGENT_BATCH_INLINE_OUTPUT_CHARS = 12_000;

/** Response spinner cadence used by the interactive REPL footer. */
export const RESPONSE_SPINNER_INTERVAL_MS = 80;

/** Maximum time between Esc presses before the interactive rewind is cancelled. */
export const DOUBLE_ESC_INTERVAL_MS = 400;

/** Frames used by the interactive REPL response spinner. */
export const responseSpinnerFrames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

/** Set the active workspace root for runtimes that bind it after process start. */
export function setWorkspaceRoot(newRoot: string) {
  workspaceRoot = computeWorkspaceRoot(newRoot);
}

/** Alias of {@link setWorkspaceRoot} for tests that override the workspace root. */
export const setWorkspaceRootForTesting = setWorkspaceRoot;

export function resolveMaxDelegationDepth(configMaxDepth: number | null | undefined): number {
  if (envMaxDelegationDepth !== null) {
    return envMaxDelegationDepth;
  }
  return configMaxDepth ?? maxDelegationDepth;
}

export function parseOptionalPositiveInteger(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string" && !value.trim()) {
    return null;
  }
  const parsed = typeof value === "number" ? value : Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || Number.isNaN(parsed)) {
    return null;
  }
  return Math.max(1, Math.floor(parsed));
}

function computeWorkspaceRoot(root: string | undefined): string {
  return path.resolve(root ?? process.cwd());
}

/** Parse an integer env var, falling back when it is unset or not numeric. */
function parseEnvInteger(
  value: string | undefined,
  fallback: number,
  minimum: number,
): number {
  if (!value) {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    return fallback;
  }
  return Math.max(minimum, parsed);
}

function parseProjectDocFallbacks(value: string | undefined): string[] {
  if (!value) {
    return [];
  }
  const unique = new Set(
    value
      .split(/[,;\n\r]+/)
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
  return Array.from(unique);
}
