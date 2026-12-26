# Architecture

Current runtime shape of Gambit CLI, verified against the source on
`refactor/audit-cleanup`. Diagrams render in terminals that support Mermaid
(`flowchart`, `sequenceDiagram`); the tables carry the same information.

Related docs: [`agent-orchestration.md`](agent-orchestration.md),
[`acp.md`](acp.md), [`mcp.md`](mcp.md),
[`audit/work-notes.md`](audit/work-notes.md) (known drift and backlog).

## System overview

```mermaid
flowchart TD
  subgraph Entry["Entry points"]
    CLI["src/gambit.tsx<br/>compiled binary"]
    DEV["src/index.tsx<br/>dev UI"]
    ACP["gambit acp<br/>src/acp/agent-server.ts"]
  end

  ENTRY["src/app/cli-entry.tsx<br/>launch-options"]

  subgraph Front["Front ends"]
    TUI["AppShell → ReplScreen<br/>@opentui/react"]
    HEAD["headless-runner.ts<br/>-p / json / stream-json"]
  end

  BOOT["src/app/bootstrap.ts<br/>bootstrapAppRuntime()"]

  subgraph Services["AppRuntime (shared)"]
    CS["ConversationStore + ConversationRunner"]
    MEM["MemoryStore<br/>typed markdown"]
    PERM["PermissionEngine"]
    QUES["QuestionEngine"]
    TASK["TaskRuntime"]
    HOOK["HookManager<br/>hooks.json, plugins"]
  end

  subgraph Tools["Tool plane"]
    REG["ToolRegistry"]
    PIPE["DefaultToolExecutionPipeline"]
    MCP["MCP bridge<br/>stdio + streamable-http"]
  end

  subgraph Workers["Task runners"]
    SHELL["ShellTaskRunner"]
    AGENT["AgentTaskRunner + AgentRunner"]
  end

  CLI --> ENTRY
  DEV --> ENTRY
  ENTRY -->|interactive| TUI
  ENTRY -->|"-p / --prompt"| HEAD
  ENTRY -->|"acp"| ACP
  TUI --> BOOT
  HEAD --> BOOT
  ACP --> BOOT
  BOOT --> Services
  BOOT --> Tools
  Services --> Tools
  Services --> Workers
  PIPE --> PERM
  PIPE --> QUES
  PIPE --> HOOK
  PIPE --> MCP
  Workers --> TASK
  HEAD --> PIPE
  TUI --> PIPE
```

`bootstrapAppRuntime` is the single composition root: it migrates legacy
project data, loads the system prompt and user config, builds the shared
services, and returns a flat `AppRuntime` consumed through
`AppRuntimeContext` (`src/app/providers.tsx`). ACP reuses the same bootstrap and
the headless input preparation.

## One conversation turn

```mermaid
sequenceDiagram
  participant U as User / front end
  participant CR as ConversationRunner
  participant ST as ConversationStore
  participant M as Model stream
  participant P as Tool pipeline
  participant H as Hooks / permissions

  U->>CR: runTurn(userInput, signal)
  CR->>ST: compact() if over threshold
  CR->>CR: list saved memories into the system prompt
  CR->>CR: createRuntimeToolSuite() (cached discovery)
  loop until final text or max steps
    CR->>M: streamText(system + transcript + tools)
    M-->>CR: text / reasoning deltas
    M-->>CR: tool calls
    CR->>P: execute(toolId, input, context)
    P->>H: tool.execute.before
    P->>H: permission + question gate
    P->>P: run tool (files / shell / tasks / workflow / MCP)
    P->>H: tool.execute.after (once, also on failure)
    P-->>CR: ToolExecutionResult
  end
  CR->>ST: persist turn messages (skips runtime notices)
  ST-->>U: snapshot listeners
  Note over CR,ST: On failure a runtime notice is appended so the stop<br/>survives resume and the next model step knows
```

Key files: `src/conversation/conversation-runner.ts`,
`src/conversation/turn-finalization.ts`, `src/conversation/compaction.ts`
(shared by `/compact`, turns and, through `step-compaction.ts`, running steps),
`src/conversation/steering.ts` (mid-turn input).

## Tool execution pipeline

```mermaid
flowchart LR
  IN["execute(toolId, input, ctx)"] --> EV["emit start event"]
  EV --> PARSE["parse input<br/>(tool.execute.before may mutate)"]
  PARSE --> SCHEMA["zod schema validation"]
  SCHEMA --> PERM["permission gate<br/>normal / plan / auto"]
  PERM --> RUN["definition.execute()"]
  RUN --> NORM["normalize output<br/>cap size, artifacts"]
  NORM --> AFTER["tool.execute.after<br/>summary + metadata"]
  AFTER --> OUT["ToolExecutionResult"]
  RUN -.->|throws| FAIL["fail event +<br/>tool.execute.after once"]
```

`DefaultToolExecutionPipeline` (`src/tools/tool-execution-pipeline.ts`) is the
only path from the model to a tool, including workflow `callTool(...)` calls
and child agents. Tool definitions are registered in `ToolRegistry`
(`src/tools/tool-registry.ts`); built-ins live in `src/tools/builtins/`, MCP
tools are adapted in `src/tools/mcp.ts`. Alias tools (`read`/`readFile`,
`bash`/`executeShell`, …) are separate registrations.

## Delegation and the task plane

```mermaid
flowchart TD
  subgraph Callers["Who delegates"]
    SA["spawnAgent"]
    RA["runAgents<br/>up to 20, concurrency 1-16"]
    WF["workflow script<br/>agent() / callTool()"]
    SWARM["/swarm<br/>3 explorers + coordinator"]
    GOAL["/goal<br/>autonomous run"]
  end

  SA --> ATR
  RA --> ATR
  WF --> ATR
  SWARM --> RA
  GOAL --> CR["ConversationRunner"]

  ATR["AgentTaskRunner"] --> AR["AgentRunner<br/>own tool map per child"]
  ATR --> RT["TaskRuntime<br/>tasks.jsonl + events"]
  AR --> PIPE["Tool pipeline"]
  PIPE --> AT["agent-tool-policy<br/>allowed tool ids"]

  BASH["bash / executeShell"] --> STR["ShellTaskRunner"]
  STR --> RT
  RT --> DRAWER["Ctrl+B Activity drawer<br/>＋ SessionZoom (read-only)"]
  RT --> NOTIFY["task notifications<br/>waited on by waitForTasks"]
  DRAWER --> ZOOM["agent-transcript.ts<br/>JSONL → ConversationPanel"]
```

- Background tasks live in `TaskRuntime` and do not resume after process exit.
- `ShellTaskRunner` captures exit code + signal; a signalled run records
  `failed` and formats `exit_code: 128 + N` via `src/lib/shell-output.ts`.
- Activity rows come from `src/repl/session-runs.ts` (goal/swarm slices of the
  main transcript) and `src/repl/task-activity-model.ts`; zoom reads an agent's
  transcript through `src/repl/agent-transcript.ts`.
- `runAgents` and `spawnAgent` share `agentToolIds` as the child allow-list.
  Workflow scripts run inside the CLI process (no OS isolation) and are capped
  at 64 direct tool calls.

## Persistence

```mermaid
flowchart LR
  subgraph UserData["~/.gambit (GAMBIT_DATA_HOME)"]
    CONV["conversations/&lt;id&gt;.jsonl"]
    TASKS["tasks/tasks.jsonl<br/>tasks/&lt;id&gt;/output + transcript"]
    MEMORY["memory/*.md + MEMORY.md"]
    PLANS["plans/*.md"]
    PERMS["permissions/requests.jsonl"]
    MODEL["model-selection.json"]
    WORK["workboard/work-items.jsonl<br/>(placeholder)"]
  end

  subgraph Workspace["&lt;workspace&gt;/.gambit (customization only)"]
    PLUG["plugins/*.ts"]
    CMDS["commands/*.md"]
    AGENTS["agents/*.md"]
    SKILLS["skills/&lt;name&gt;/SKILL.md"]
    PROMPTS["prompts/*.md"]
  end

  USER["~/.agents/skills<br/>user skills"]
  JSONL["src/session/jsonl.ts<br/>atomic rewrite + append"]
  CONV --> JSONL
  TASKS --> JSONL
  PERMS --> JSONL
```

- Path helpers: `src/session/session-paths.ts`,
  `src/session/conversation-paths.ts`, `src/memory/memory-paths.ts`,
  `src/session/user-data-paths.ts` (`GAMBIT_DATA_HOME`).
- `writeJsonlEntries` serializes first, writes a sibling temp file and renames
  it, so a crash cannot truncate a transcript.
- Transcript serialization keeps an explicit metadata whitelist
  (`src/conversation/conversation-store.ts`) because metadata is replayed to
  the model on resume.

## Bounded contexts: target vs current

| Context | Intended (`docs/plans/rewrite/gambit-target-architecture.plan.md`) | Current |
| --- | --- | --- |
| Model / providers | `src/model/` registry + capability matrix | split across `src/lib/providers.ts`, `model.ts`, `model-info.ts`, `modelPicker.ts`, `directProviderModels.ts`, `openrouterModels.ts`, `codex-*.ts` |
| Conversation | store + runner + `message-model.ts` | `src/conversation/*`; `UIMessage` (`src/types/chat.ts`) duplicates `ConversationMessage` |
| Tools | registry + pool + executor | registry + pipeline in `src/tools/*`; per-turn tool selection is a filter inside `createAiToolMap` |
| Commands | one command registry | `src/app/turn-input.ts` prepares and runs input for the TUI, headless mode and ACP; each front end keeps only the commands it owns |
| Tasks | runtime separate from durable work items | `src/tasks/*` plus placeholder `src/workboard/*` |
| Memory | typed markdown, always listed in the system prompt | implemented in `src/memory/*` |
| Extensions | plugins contribute hooks, later tools/providers | hooks only (`src/hooks/plugin-hooks.ts`), and commands from `hooks.json` (`src/hooks/command-hooks.ts`); plugin ecosystem is a non-goal for this phase |
| Frontends | shell + panels | `src/app/*` + `src/repl/*` + `src/ui/*`; ACP reuses bootstrap |

## Rules the code relies on

- **Workspace root:** `config.workspaceRoot` is the single source of truth, one
  per process. `bootstrapAppRuntime` binds it; `rootPath` arguments exist for
  storage helpers and tests.
- **Worktree scope:** tools resolve paths with `getActiveWorkspaceRoot()`
  (`src/lib/workspace-scope.ts`), which the pipeline sets from the call's
  `workspaceRoot`. Reading `config.workspaceRoot` in a tool would send an
  isolated agent's edits to the main checkout.
- **Tracked edits:** tools change workspace files through `fileHistory` in their
  context (`src/session/file-history.ts`), so that a rewind can undo them. A
  write that bypasses it cannot be undone, and blocks undoing earlier ones.
- **Stable prompt prefix:** providers cache a request from its start. Put what
  changes between turns in the message's `turnContext`
  (`src/lib/turn-context.ts`), which is saved with it, not in the system prompt.
- **Trust before code:** nothing from the project runs or is imported before
  `isWorkspaceTrusted()` (`src/permissions/workspace-trust.ts`) says so.
- **Shared stores:** several Gambit processes use `~/.gambit` at once. Rewrite a
  shared file inside `withFileLock` (`src/session/file-lock.ts`).
- **User directory:** everything under `~/.gambit` resolves through
  `getUserGambitDirectory()`, so `GAMBIT_DATA_HOME` moves all of it.
  `~/.agents/skills` and `~/.claude/agents` are shared with other clients and do
  not move. `~/.gambit/agents/` holds agent files directly and each agent run in
  a subdirectory.
- **Permissions fail closed:** a tool declares `readOnly` or
  `getPermissionRequest`. With neither, the pipeline asks with a generic request.
- **Diagnostics:** non-fatal problems go through `reportWarning`
  (`src/lib/diagnostics.ts`). Never use `console.*`: stderr corrupts the TUI and
  stdout is the ACP / `stream-json` channel.
- **Tool ids:** branch on `canonicalToolId(id)` (`src/tools/tool-aliases.ts`)
  instead of listing legacy aliases.
- **Memory** is never recalled by matching the user's words. Every memory that
  applies is rendered into the system prompt each turn, for subagents too. The
  text depends only on the saved memories, so the prompt stays cacheable.
- **Discovery caches** serve listings and autocomplete only. Anything about to be
  executed is loaded with `{ fresh: true }`.

Open items are tracked in `docs/audit/work-notes.md`.
