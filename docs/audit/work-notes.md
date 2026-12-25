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

## F — Follow-up pass: review findings and backlog

Closes the nine findings from the review of A–E and most of the backlog.

Corrections to the notes above:
- The MCP elicitation failure was a **test** bug, not a pre-existing client bug.
  `expect(promise).rejects` waits without draining the child's stdout, so the
  reply was only read after the SDK's 60s timeout. The test now settles the call
  first; the file went from 62s to 2.5s. Avoid `expect(promise).rejects` when the
  promise depends on a child process.
- B removed the tool events from the generic `event` hook; they are back.
  `command.execute.after` now fires after the turn rather than after expansion.
- C's caches are bypassed (`{ fresh: true }`) wherever a skill or command is
  about to run, and both use `src/lib/catalog-cache.ts`.

Backlog items closed: permission gate, slash-preview approval window, `/compact`
context size, atomic `patchFile` and its approval prompt, memory slug collisions,
skills for child agents, workspace-root ownership, `homedir()` bypasses, alias
lists, `lib/jsonl.ts`, `console.*` sink, `AGENTS.md` workboard text, and the
command dispatch duplicated between the TUI and headless mode.

Found and fixed along the way: `$&`-style expansion in `edit`/commands/templates,
`gambit -p` hanging on `askUserQuestion`, `/swarm` ignored over ACP, debug output
on the protocol channel, and a plan-mode bypass through a patch that renames a
workspace file onto the plan file.

New shared modules: `src/app/turn-input.ts`, `src/lib/diagnostics.ts`,
`src/lib/catalog-cache.ts`, `src/tools/tool-aliases.ts`,
`src/tools/builtins/patch-file.ts`.

### Plugin system decision

Plugins stay hook-only. The prerequisites for plugin-contributed tools now exist
(gating that fails closed, declared `readOnly`), but nothing needs them yet. When
something does, add a `tools` entry to `GambitHookMap` and register it through
`ToolRegistry`; no other layer has to change.

## Verification (whole tree)

- `bun run typecheck` and `bun run lint` — clean.
- `bun test --parallel=10` — 969 pass, 4 skip, 0 fail in about 8s. The skips
  include the POSIX-only signal and symlink/permission tests, so those two paths
  have not been run on Windows; CI covers them on Linux.
- Compiled binary: version and swarm smoke tests, a headless shell command, a
  broken plugin, and an ACP `initialize` + `session/new` exchange.

## Backlog — open

- `src/workboard/*` has no production importer. Delete it or wire it up; it is
  part of the target architecture, so that is the owner's call.
- Formatting drift: `biome format` would touch 331 files. Do it as a single commit
  when no other branch is in flight.
- A background agent may still call `askUserQuestion`. The TUI shows the question,
  but the agent waits until it is answered.
- Child agents do not get MCP tools.
