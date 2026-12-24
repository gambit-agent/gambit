# Gambit Codebase Improvement Plan

Derived from review on 2026-09-10. Verified facts: `tsc --noEmit` clean, strict mode on
(`tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `noFallthroughCasesInSwitch`),
tests co-located (`*.test.ts` next to source), no TODOs. Style: single quotes with
as-needed semicolons (canonicalized by Biome; `biome.json` records the choice).

## Phase 1 — Guardrails — DONE 2026-09-11

Implementation notes (deviations from the draft, kept for the record):
- `biome.json`: formatter is exactly 2-space / single-quote / as-needed-semicolon /
  trailing-comma-all. Linter is a curated subset (`noUnusedImports` error,
  `noExplicitAny` warn + `biome-ignore` with rationale on the intentional
  boundaries, everything else off incl. `organizeImports`, `useConst`,
  `noNonNullAssertion`, `useExhaustiveDependencies`). Rationale: `recommended:true`
  emits ~750 diagnostics on the existing tree (199x `noNonNullAssertion` alone);
  gating CI on those blocks everything. Revisit rule-by-rule after Phase 3.
- `check` script = `biome lint src` (NOT `biome check`, which also runs the
  formatter gate — the tree is not format-clean and `bun run format` is deferred
  as its own isolated commit, still TODO).
- CI runs `typecheck -> lint -> test` (`bun run lint`, not `check`).
- `release:check` = `typecheck && check && test && compile && ./gambit --version`.
- `@biomejs/biome` pinned to `2.0.0` in devDependencies (lockfile updated).

- [x] **Add Biome (lint + format)** — `biome.json` (new), `package.json` scripts
  (`lint`, `format`, `check`). `bun run lint` passes clean.
- [x] **Add CI workflow** — `.github/workflows/ci.yml` (`oven-sh/setup-bun@v2`,
  `bun-version: '1.2.20'`): install -> typecheck -> lint -> test on push + PR.
  (PR-side confirmation still TODO on first PR.)
- [x] **Fix `build` / `release:check` scripts** — `release:check` now includes lint
  plus compile smoke (`bun run compile && ./gambit --version`). `.gitignore`
  already ignores the `gambit` binary. (Compile smoke not yet run locally.)

## Phase 2 — Break up god modules — DONE 2026-09-11 (partial, see gap note)

Implementation notes:
- New `src/repl/hooks/useTaskDrawer.ts` (drawer state + rows memo + copy/kill),
  `useMentionCompletion.ts` (file-mention + slash-completion request/response),
  `useReplOverlays.ts` (mcp/transcript/permission-explain/theme-picker),
  `useReplComposer.ts` (input/attachments/textarea/paste). `ReplScreen.tsx`
  922 -> 514 lines. `useReplKeyboard` `taskDrawer` prop now required.
- New `src/conversation/turn-finalization.ts` + 7 unit tests
  (`turn-finalization.test.ts`); runner delegates keep comments.
- HONEST GAP: screen is 514 lines (not <300) and runner is 544 lines (not ~400).
  Remaining screen lines are keyboard/controller/submit/JSX wiring needing a
  `useReplInteraction` + presentational-view follow-up; the runner's movable seam
  was only ~55 lines. Follow-ups, not blockers.

- [x] **Split `src/repl/ReplScreen.tsx`** — 4 hooks extracted, no behavior change.
- [x] **Split `src/conversation/conversation-runner.ts`** — 5 helpers extracted to
  `turn-finalization.ts` with unit tests; `conversation-runner.test.ts` passes.

## Phase 3 — Correctness / robustness — DONE 2026-09-11

- [x] **Eliminate empty `catch {}`**
  - `codex-auth.ts` (OAuth error-code parse): now `console.debug` + comment
    (never logs token material).
  - `codex-model.ts` (`reader.cancel()` / `releaseLock()` in `finally`): now
    `console.debug` with non-fatal comments.
  - `model-info.ts` (catalog fetch): now `console.debug` explaining the
    static-table fallback.
  - Out of scope (correctly left): `update.ts:318` is a codegen string for the
    generated installer script, not a real empty catch.
  - Done when: `grep -rn "catch {}" src` returns only `update.ts:318`. VERIFIED.
- [x] **Reduce load-bearing `any` in `src/tools/`**
  - `mcp.ts` unsupported-transport branch: `(config as any).type` -> narrow
    through `unknown` with comment; message identical.
  - `mcp.ts` discovery cache/management/discovered defs: `ToolDefinition<any,any>`
    -> `AnyToolDefinition`.
  - `index.ts` AI-SDK bridge: generics-free `tool({...})` + single documented
    `as unknown as ToolSet[string]` boundary cast.
  - `tool-execution-pipeline.ts`: `execute` via `as never`, `summarize`
    narrowing, all commented.
  - `builtins/workflow-tool.ts:286`: `schema as any` ->
    `schema as unknown as Record<string, unknown>`, commented.
  - `AnyToolDefinition` kept with heterogeneity-rationale comment.
  - Remaining non-test `any`: only the alias itself (`tool-types.ts:115`,
    `biome-ignore`d) plus intentional boundaries in `workflows/` and
    `HoverClipboardBox.tsx` (also `biome-ignore`d with rationale).
  - `bunx tsc --noEmit`: clean. VERIFIED.
- [x] **Typed test fixtures (kill `as any` in tests)**
  - New `src/tools/test-fixtures.ts`: `fakeAgentTaskRunner`, `fakeToolDefinition`,
    `fakeTask`, `fakeAgentTaskResult/BatchResult`, `fakeStructuredOutputTool`,
    `fakeWorkflowSnapshot`, `workflowSnapshotFromMetadata`, `fakeAgentRunner`,
    input builders, `fakeTaskRuntime`. Single documented `unknown` narrows inside.
  - Migrated: `workflowTool`, `spawnAgentTool`, `basicTools`, `patchFileTool`,
    `agent-task-runner` (plus `tool-hooks`). Intentionally-invalid inputs kept as
    `as unknown as T` with `// intentionally invalid:` comments.
  - `headless-runner.test.ts:43` `as any`: narrowed to
    `as unknown as AppRuntime` with comment.
  - `directProviderModels.test.ts:110`: hardcoded `client_version=0.144.0` now
    asserts against exported `CHATGPT_MODELS_CLIENT_VERSION` (exported for this).
  - Done when: zero uncommented `as any` in tests. VERIFIED (`grep` clean except
    `test-fixtures.ts` doc comments).

## Phase 4 — Syntax-colored diffs — DONE 2026-09-11

Background: full diffs render in `ToolDiffView`
(`src/ui/panels/ConversationPanel.tsx:168`) via OpenTUI `<diff view="unified"
filetype={...}>`, transcript-mode only. Normal mode renders a compact preview
(`extractChangePreview` -> `formatDiffRows` in `tool-message-line.ts`), rendered
single-color by `ToolDetailLine` (`ConversationPanel.tsx:362`).

API answer (verified against installed `@opentui/core@0.5.11`
`renderables/Diff.d.ts`): `<diff>` accepts ONLY `filetype` — no `language`, no
`onHighlight`/`onChunks` (those exist only on `CodeRenderable`). `<diff>`
forwards `filetype` into internal `CodeRenderable`s, so **Path A confirmed**:
`filetype` already drives tree-sitter highlighting under the existing
added/removed backgrounds. Bundled parsers: `javascript` (+`javascriptreact`
alias), `typescript` (+`typescriptreact`), `markdown`, `markdown_inline`, `zig`.

- [x] **Verify installed `<diff>` API** — Path A confirmed (see above).
- [x] **Syntax-highlight full diff view (`ToolDiffView`)** — no component change
  needed (Path A is automatic once `filetype` is correct). `inferFiletype`
  (`src/lib/change-diff.ts:86`) now emits `typescript` / `typescriptreact`
  (tsx) / `javascript` / `javascriptreact` (jsx) / `typescript` (mts/cts) to match
  OpenTUI's `extensionToFiletype`; unknown extensions return `undefined` (was:
  raw extension verbatim) for a clean no-highlighting signal. No theme changes.
- [x] **Syntax-tint compact preview lines (`ToolDetailLine`)** —
  `ToolMessagePresentationLine` gains optional `segments?: {text, tokenKind?}[]`
  + `filetype?`; `text` unchanged (grouping/clipboard/tests unaffected).
  `splitPreviewCodeTokens` (regex string/comment/number splitter) +
  `previewTokenFg` (maps to existing `codeBlockAccent`/`statusFg`/`codeBlockFg`,
  no new theme keys). `extractChangePreview` threads
  `inferFiletype(firstFile.path)`; unknown ext -> marker-only tint.
  `ToolDetailLine` renders segments when present (prefix in diff fg, tokens via
  `<span fg>`), else today's single-color path. Context rows stay dim.
- [x] **Diff highlighting tests** — `tool-message-line.test.ts`: existing diff
  test asserts `{text,kind}` projection + segment join-back; new tests for TS
  segments tint, unknown-ext marker-only, tokenizer/`previewTokenFg` units.
  (`test-utils` snapshot tests deliberately NOT added: render tests cannot pass
  in this env — missing `@opentui/core-linux-x64` native binding; coverage is
  via model-level assertions instead.)
- Gates: `bunx tsc --noEmit` clean, 15/15 `tool-message-line` tests pass. VERIFIED.

## Phase 5 — Small wins — DONE 2026-09-11

- [x] **Centralize `process.env` access**
  - New `src/lib/env.ts`: `getEnv`, `getEnvOr`, `getTrimmedEnv`,
    `getTrimmedEnvOr`, `getEnvObject`, `setEnv`, `deleteEnv`.
  - Migrated reads: `install.ts`, `update.ts` (`GAMBIT_REPO`/`INSTALL_REF`;
    `env: process.env` spawn passthroughs kept — inheriting env for children is
    correct), `production-env.ts`, `mcp.ts` spawn env, `model-info.ts`,
    `codex-auth.ts`, `provider-credentials.ts`. `config.ts` untouched (high level).
  - `withEnv(vars, fn)` test helper in `test-workspace.ts`; migrated
    `codex-auth.test.ts`, `provider-credentials.test.ts`, `model-info.test.ts`.
  - Remaining `process.env` in non-test src: only intentional spawn passthroughs
    (`update.ts` x2, via `getEnvObject` in `mcp.ts`) + doc comments. VERIFIED.
- [x] **Add `withTempWorkspace` test helper**
  - New `src/lib/test-workspace.ts`: `setupTempWorkspace` / `withTempWorkspace`
    (mkdtemp -> save env+value -> set both -> run -> rm -rf -> restore both, with
    the why-both comment in exactly one place).
  - Migrated all four: `basicTools`, `patchFileTool`, `skills`, `slashCommands`
    tests. Second temp dirs stay plain `mkdtemp` (must not move the global root).
  - `command-tools` / `task-tools` untouched (explicit `workspaceRoot`). VERIFIED.
- [x] **Unify CLI output writer**
  - New `src/app/output.ts`: `info`->stdout, `warn`/`error`->stderr over
    injectable streams (`createOutputWriter`, default `output`).
  - Routed `cli-entry.tsx` (new `out` option), `install.ts`, `update.ts`
    (incl. `patchInstallerScript` warn) through it. `headless-runner.ts`
    unchanged. New `src/app/output.test.ts`: usage-error -> injected stderr,
    routing test.
  - Existing CLI tests pass (`headless-runner`, `update`, `launch-options` in
    the 259-test scoped run). VERIFIED.

## Verification summary (2026-09-11, bun 1.3.8)

- `bunx --bun tsc --noEmit`: CLEAN.
- `bun run lint` (Biome, curated ruleset): CLEAN (0 errors; 6 `noExplicitAny`
  warns on intentional boundaries).
- Scoped `bun test src/tools src/conversation src/app <auth/model/cred/skill/
  slash/ui-panels/agent-task-runner tests>`: 259 pass / 0 fail.
- Full `bun test`: 696 pass / 1 skip / 46 fail — ALL pre-existing environmental:
  44x missing `@opentui/core-linux-x64` native binding (render/`test-utils`
  tests), 2x `workspace-files` (`node:fs/promises` `glob` missing on node 18;
  code targets bun runtime).
- Incidental fixes (out of plan scope, kept minimal): exported
  `CHATGPT_MODELS_CLIENT_VERSION` + test asserts against it; one-line type
  import in `headless-runner.test.ts`; removed dead imports/vars flagged by
  the new lint (`flowchart-render`, `flowchart-parse`, `bootstrap`,
  `permission-engine`, `plan-store` unused fns, `controller`/`session`
  unused catches, `modelPicker` unused setter, `AskUserQuestionOverlay` test
  import).

## Remaining TODOs (follow-ups, not blockers)

1. `bun run format` isolated commit (will touch nearly every file).
2. First-PR confirmation that CI gates run and fail correctly.
3. `./gambit --version` compile-smoke run (in `release:check`, not yet executed).
4. `useReplInteraction` + presentational-view follow-up for the <300-line screen.
5. `test-utils` snapshot tests for diffs (needs Linux CI with native OpenTUI).
6. Revisit Biome rules rule-by-rule (`recommended` subset).

## Suggested order (was)

1. Biome + CI (Phase 1) — everything else is cheaper to review once formatted.
2. Syntax-colored diffs (Phase 4) — self-contained feature.
3. `ReplScreen.tsx` split (Phase 2).
4. Empty catches + `any` in `src/tools/` (Phase 3).
5. Remainder in listed order.

## Non-goals

- No behavior changes to agent runtime, permissions, or protocol mapping.
- No dependency upgrades beyond adding Biome.
- No changes to diff generation (`change-diff.ts` content logic, `file-tools.ts`),
  hunk parsing, or tool-grouping logic.
- No new highlighting dependencies (prefer OpenTUI's bundled tree-sitter).
- No `process.exit()` changes (OpenTUI rule: use `renderer.destroy()`; `cli-entry`
  is pre-renderer startup code and out of scope).
