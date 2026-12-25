# Codebase audit — work notes

Date: 2026-12-25
Branch: `refactor/audit-cleanup` (stacked on `feat/session-zoom`, PR #29)

Coordinator: Gambit main agent. Five workers ran with disjoint file ownership;
each workstream below lists the files it owned so a follow-up swarm can see who
touched what. Nothing outside the listed files was edited.

## Status

| Workstream | Status | Commit |
| --- | --- | --- |
| A — dead code + config duplication | done | `chore: delete retired JSONL memory store…`, `refactor(config): collapse duplicate env integer parsers` |
| B — plugin hooks + tool lifecycle contract | done | `fix(hooks): isolate plugin load failures and fire tool hooks once` |
| C — discovery caching, shell result dedupe, trajectory helpers | done | `perf(discovery): …`, `fix(shell): …`, `refactor(trajectory): …` |
| D — persistence correctness | done | `fix(conversation): persist subagent trajectory refs and write JSONL atomically` |
| E — docs and script drift | done | `docs: align directory maps, env vars, and build scripts` |

## A — Dead code and config duplication

Owned files: `src/lib/memory.ts` (deleted), `src/lib/memory.test.ts` (deleted),
`src/lib/jsonl.ts`, `src/session/session-paths.ts`,
`src/session/session-paths.test.ts`, `src/config.ts`.

Done:
- Deleted the retired JSONL memory store and its test (no importers).
- Removed `getCurrentSessionDirectory` / `getSessionTranscriptPath` and their
  assertions; nothing else referenced them.
- Collapsed four near-identical env integer parsers in `config.ts` into
  `parseEnvInteger(value, fallback, minimum)`. `parseOptionalPositiveInteger`
  was left alone: it also accepts numbers and floors.
- `setWorkspaceRootForTesting` is now a const alias of `setWorkspaceRoot`.

Correction to the initial plan: `src/lib/jsonl.ts` is **not** dead. Worker A
deleted it, hit a `tsc` failure on `src/lib/interactive/sessionHistory.ts:7`,
and restored it. It stays as a small append helper used by history search.

## B — Plugin hooks and tool lifecycle contract

Owned files: `src/hooks/plugin-hooks.ts`, `src/hooks/plugin-hooks.test.ts`,
`src/tools/tool-execution-pipeline.ts`, `src/tools/tool-execution-pipeline.test.ts`,
`src/app/headless-runner.ts` and `src/repl/hooks/useReplSubmit.ts` (command
expansion sites only).

Done:
- `HookManager.load()` wraps each plugin file (collect, import, factory) in a
  try/catch and records `PluginLoadFailure { filePath, error }`, exposed via
  `listFailures()` and an optional `onPluginError` callback. One broken plugin
  can no longer take down TUI, headless or ACP startup.
- `command.execute.after` is now wired at both expansion sites
  (`headless-runner.ts`, `useReplSubmit.ts`): `runCommandBefore → runCommandAfter
  → emit('command.executed')`, and the after-hook's returned content feeds the
  prompt. `command.executed` stays a pure observer event.
- Named `tool.execute.before` / `tool.execute.after` hooks are the single
  delivery channel. The pipeline's duplicate `event` emits were removed, and
  the failure path now goes through `tool.execute.after` with
  `output: undefined` and `metadata: { status: 'failed', error }`, guarded by
  `afterHookRan` so a throwing hook is not replayed.

Tests added: per-plugin failure isolation, plugin without a hook map is skipped
silently, and a pipeline test asserting each lifecycle hook fires once.

## C — Hot-path caching and shared primitives

Owned files: `src/lib/skills.ts`, `src/lib/skills.test.ts`,
`src/lib/slash-command/loader.ts`, `src/lib/slash-command/loader.test.ts`,
`src/lib/shell-output.ts` (new), `src/lib/shell-output.test.ts` (moved),
`src/tools/builtins/utils.ts`, `src/tasks/shell-task-runner.ts`,
`src/trajectory/atif-agent.ts`, `src/trajectory/atif-conversation.ts`,
`src/trajectory/atif-validator.ts`.

Done:
- `loadSkills()` and `loadSlashCommands()` cache their directory scan for 5s
  (`SKILLS_CACHE_TTL_MS`, `SLASH_COMMANDS_CACHE_TTL_MS`), dedupe concurrent
  callers, return copies, and invalidate from the test directory overrides.
  Cache key includes the resolved directories (and `workspaceRoot` for
  commands, since definitions carry workspace-relative paths).
- `formatShellResult` now lives in `src/lib/shell-output.ts` (re-exported from
  `tools/builtins/utils.ts` for existing callers) so the task layer does not
  depend on the tool layer. A signalled process reports `exit_code: 128+N`,
  `signal: SIGxxx`, and `ShellTaskRunner` records `status: 'failed'` with
  `Shell terminated by signal SIGTERM` instead of `Shell exited with code null`.
- Trajectory modules reuse `isRecord` from `src/session/jsonl.ts`.

Note: worker C's edit to `src/tasks/shell-task-runner.ts` was lost from the
working tree mid-run (its new test is `skipIf(win32)` so the suite stayed green
on Windows). The coordinator re-applied it. Treat that file as coordinator-owned
from here.

## D — Persistence correctness

Owned files: `src/conversation/conversation-store.ts`,
`src/conversation/conversation-store.test.ts`, `src/session/jsonl.ts`,
`src/session/jsonl.test.ts`.

Done:
- `subagentTrajectoryRefs` added to the transcript metadata whitelist; round-trip
  test fails without the fix.
- `writeJsonlEntries` serializes before touching disk, then writes a sibling
  temp file and `rename`s it over the target, cleaning up on failure. Tests
  cover the inode change, serialization failure leaving the old file intact, and
  empty-entry / missing-parent behaviour.

## E — Documentation and script drift

Owned files: `AGENTS.md`, `CONTRIBUTING.md`, `README.md`, `src/app/help.ts`,
`Makefile`, `package.json`.

Done:
- Directory maps list every `src/` directory (verified against `ls src`), plus
  `config.ts` and `App.tsx`.
- `src/app/help.ts` documents the env vars actually read (`GAMBIT_DATA_HOME`,
  `GAMBIT_MAX_AGENT_STEPS`, `GAMBIT_MAX_DEPTH`, `PROJECT_DOC_*`,
  `SLASH_COMMAND_TOOL_CHAR_BUDGET`, `SKILL_CATALOG_CHAR_BUDGET`).
- `package.json` `build` is `bun run typecheck && bun test`, matching what
  `make build` documented; the Makefile delegates to package scripts and
  exposes `install-local` as an alias of `install`; docs use `bun run typecheck`.

## Verification (whole tree)

- `bun run tsc --noEmit` — clean.
- `bun run lint` — `Checked 374 files. No fixes applied.`
- `bun test` — 940 pass, 3 skip, 1 fail. The failure is pre-existing on `main`
  and unrelated: `MCP 2026-07-28 client > surfaces a clear error when a server
  requires unsupported elicitation` times out at 5s in
  `src/tools/mcp.integration.test.ts` (reproduced on a clean `origin/main`
  worktree). One skip is the POSIX-only signal test in
  `src/tasks/shell-task-runner.test.ts`.

## Backlog — verified findings NOT fixed in this pass

Each item was observed in this audit but deliberately deferred. Pick one per
worker; keep ownership disjoint as above.

Correctness / security:
- `src/tools/tool-execution-pipeline.ts`: permission gating is opt-in per tool
  (`if (!state.definition.getPermissionRequest …) return`). A plugin or MCP
  tool that forgets the callback bypasses plan-mode denial. Derive the gate from
  declared metadata instead of callback presence.
- `src/tools/builtins/command-tools.ts`: slash-command preview TTL is 60s from
  *creation*, checked at execute time; an approval taking longer re-reads the
  command file from disk, defeating the anti-TOCTOU guard. Arm the TTL at
  approval.
- `src/app/headless-runner.ts`: `/compact` calls `compact()` without
  `apiKey`/`modelId`, so compaction falls back to the hard-coded 80k token
  limit instead of the model's context window.
- `src/tools/builtins/file-tools.ts`: `patchFile` writes files in a loop with no
  rollback and asks for approval with `metadata.path: null` for multi-file
  patches, so the user cannot see the targets.
- `src/app/bootstrap.ts`: `saveMemoryEntry` hardcodes `type: 'feedback'` and
  derives the slug from the first six words, so two different `#` entries with
  the same prefix overwrite each other.
- `src/agents/agent-tool-policy.ts`: child agents get neither `activateSkill`
  nor MCP tools, but do get `askUserQuestion` (a background agent can block on
  a question).

Performance / architecture:
- `src/config.ts` exports a mutable `workspaceRoot` while
  `ToolExecutionContext.workspaceRoot` is threaded everywhere and ignored by
  tools (`lib/workspace.ts`, `file-tools.ts`, `skills.ts`,
  `slash-command/loader.ts`). Pick one source of truth.
- `src/lib/skills.ts`, `lib/slash-command/loader.ts`, `lib/promptTemplates.ts`
  and `session/user-config.ts` still build `~/.gambit` paths from `homedir()`,
  bypassing `getUserGambitDirectory()`.
- Tool identity and summaries are hardcoded across five places
  (`permissions/permission-rules.ts` sets, `lib/toolSummaries.ts` name chains,
  `ui/panels/tool-transcript.ts`, `agents/agent-tool-policy.ts`) plus
  copy-pasted alias definitions in `file-tools.ts` / `command-tools.ts`.
  Moving `category`/`readOnly`/`aliases` onto `ToolDefinition` is the first real
  OCP win; a plugin contribution API should sit on top of that, not before it.
- `src/lib/memory.ts` is gone, but `src/lib/interactive/sessionHistory.ts` still
  uses the small `lib/jsonl.ts` append helper; fold it into `session/jsonl.ts`
  when convenient.
- `src/workboard/*` is still a placeholder with no production importer.

Hygiene:
- `console.*` calls remain across `tools/mcp.ts`, `lib/skills.ts`,
  `lib/model-info.ts`, `lib/prompt.ts`, `lib/projectDocs.ts`,
  `lib/codex-model.ts`, `app/runtime-warnings.ts` consumers, etc. A single sink
  is needed because stderr writes corrupt the TUI alt-screen.
- Formatting drift: `src/config.ts`, `src/lib/skills.ts`,
  `src/lib/messages.ts`, `src/lib/workspace.ts`, `src/lib/interactive/*`,
  `src/lib/modelPicker.ts` use double quotes/semicolons against `biome.json`.
  A `biome format` commit was out of scope here.
- `AGENTS.md` still describes `src/workboard/` as a UI; it is a store.
