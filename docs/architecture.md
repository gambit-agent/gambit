# Architecture

Current runtime shape of Gambit CLI, verified against the source at v0.21.0.
Diagrams render in terminals that support Mermaid (`flowchart`,
`sequenceDiagram`); the tables carry the same information.

Related docs: [`agent-orchestration.md`](agent-orchestration.md),
[`acp.md`](acp.md), [`hooks.md`](hooks.md), [`mcp.md`](mcp.md),
[`audit/work-notes.md`](audit/work-notes.md) (older audit notes and backlog).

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
    CS["ConversationStore + ConversationRunner<br/>+ SteeringBridge + UsageTracker"]
    MEM["MemoryStore<br/>typed markdown"]
    PERM["PermissionEngine"]
    QUES["QuestionEngine"]
    TASK["TaskRuntime"]
    TEAM["TeamRunner<br/>shared Team tasks"]
    HOOK["HookManager<br/>hooks.json, plugins"]
  end

  subgraph Tools["Tool plane"]
    REG["ToolRegistry"]
    PIPE["DefaultToolExecutionPipeline<br/>via ToolExecutor"]
    ONDEMAND["on-demand tools<br/>findTools / useTool"]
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
  ONDEMAND --> PIPE
  TEAM --> AGENT
  Workers --> TASK
  HEAD --> PIPE
  TUI --> PIPE
```

`bootstrapAppRuntime` (`src/app/bootstrap.ts`) is the single composition root:
when the folder is trusted it migrates legacy project data; it loads the system
prompt and user config, builds the shared services (including `TeamRunner`,
`SteeringBridge`, `UsageTracker` and `FileHistory`), and returns a flat
`AppRuntime` consumed through `AppRuntimeProvider` / `useAppRuntime`
(`src/app/providers.tsx`). ACP reuses the same bootstrap and the shared input
preparation in `src/app/turn-input.ts`. The `install`, `update`, `--help` and
`--version` commands are handled directly in `src/app/cli-entry.tsx` without
bootstrapping the runtime.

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
  CR->>CR: buildPrompt(): saved memories, goal, next steps<br/>and environment in the system prompt
  CR->>CR: createRuntimeToolSuite() and select tools<br/>(direct + on-demand split)
  CR->>ST: compact() if over threshold
  loop until final text or max steps
    CR->>M: streamText(system + transcript + tools)
    M-->>CR: text / reasoning deltas
    M-->>CR: tool calls
    CR->>P: execute(toolId, input, context)
    P->>H: tool.execute.before (plugin, may rewrite args)
    P->>H: PreToolUse hooks (block / ask / allow / updatedInput)
    P->>H: permission rules + permission gate
    P->>P: run tool (files / shell / tasks / workflow / teams / MCP)
    P->>H: tool.execute.after once + PostToolUse or PostToolUseFailure
    P-->>CR: ToolExecutionResult
    CR->>CR: stream runner pulls steering and reports between steps<br/>(drops a thinking-only step to take a message)
  end
  CR->>ST: persist turn messages (skips runtime notices)
  ST-->>U: snapshot listeners
  Note over CR,ST: On failure a runtime notice is appended so the stop<br/>survives resume and the next model step knows
```

Key files: `src/conversation/conversation-runner.ts`,
`src/conversation/turn-finalization.ts`, `src/conversation/compaction.ts`
(shared by `/compact`, turns and, through `step-compaction.ts`, running steps),
`src/conversation/steering.ts` (mid-turn input),
`src/conversation/agent-reports.ts` (background reports the model has not seen
yet), `src/conversation/goal.ts` (`/goal`), `src/conversation/tool-preamble.ts`
(a tool call's stated reason) and `src/conversation/exact-history.ts`
(reasoning that may be replayed to the same model).

**Next steps.** When `offersNextSteps` is on (the default unless `nextSteps` is
`false` in `config.json`; off for `gambit -p` via `endsWithTurn` and for
delegated agents), `ConversationRunner` adds `nextStepsPrompt`
(`src/conversation/next-steps.ts`) to the system prompt so replies end with a
short `**Next**` block of suggested user messages. When the composer is idle,
`findOfferedMessage()` reads the first offered message from the reply, and
`src/conversation/next-prompt.ts` (through `useNextPromptSuggestion`) asks the
model for a suggestion only when the reply offers none. The suggestion is put
in the composer with one key press. Offered steps are not suggested while
agents, teams or workflows run (a shell command left running, such as a dev
server, does not hold them back), or while the composer already has text.

## Tool execution pipeline

```mermaid
flowchart LR
  IN["execute(toolId, input, ctx)"] --> EV["emit start event"]
  EV --> BEFORE["tool.execute.before<br/>(plugin hook, may rewrite args)"]
  BEFORE --> SCHEMA["parse input +<br/>zod schema validation"]
  SCHEMA --> PRE["PreToolUse hooks<br/>block / ask / allow / updatedInput"]
  PRE --> PERM["permission rules + permission gate<br/>Normal / Plan / Accept-edits / Auto-accept"]
  PERM --> RUN["definition.execute()"]
  RUN --> NORM["normalize output<br/>cap size, artifacts"]
  NORM --> AFTER["tool.execute.after<br/>(plugin hook, summary + metadata)"]
  AFTER --> POST["PostToolUse hooks<br/>add context"]
  POST --> OUT["ToolExecutionResult"]
  RUN -.->|throws| FAIL["fail event + tool.execute.after once<br/>+ PostToolUseFailure hooks"]
```

`DefaultToolExecutionPipeline` (`src/tools/tool-execution-pipeline.ts`), exposed
through `ToolExecutor` (`src/tools/tool-executor.ts`), is the only path from the
model to a tool, including `findTools` / `useTool`, workflow `callTool(...)`
calls and child agents. Tool definitions are registered in `ToolRegistry`
(`src/tools/tool-registry.ts`); built-ins live in `src/tools/builtins/` and MCP
tools are adapted in `src/tools/mcp.ts`. `createAiToolMap` (`src/tools/index.ts`)
wraps tools for the AI SDK and, with `loadOnDemand`, moves tools marked
`onDemand` (MCP management and team tools) and all `mcp__*` tools over the
token limit behind `findTools` and `useTool` (`src/tools/on-demand-tools.ts`);
calls through `useTool` re-enter the same pipeline under the real tool id. Alias
tools (`read`/`readFile`, `bash`/`executeShell`, …) are separate hidden
registrations (`withLegacyAliases`).

## Delegation and the task plane

```mermaid
flowchart TD
  subgraph Callers["Who delegates"]
    SA["spawnAgent"]
    RA["runAgents<br/>up to 20, concurrency 1-16 (default 4)"]
    WF["workflow script<br/>agent() / callTool()"]
    TEAM["startTeam / teamTasks / messageTeam<br/>(/team asks for one)"]
    MSG["sendMessage"]
    SWARM["/swarm<br/>3 explorers + coordinator"]
    REVIEW["/review<br/>hidden review tool"]
    GOAL["/goal<br/>autonomous run"]
  end

  SA --> ATR
  RA --> ATR
  WF --> ATR
  MSG --> ATR
  TEAM --> TR["TeamRunner<br/>shared Team tasks + mailboxes"]
  TR --> ATR
  TR --> RT["TaskRuntime<br/>tasks.jsonl + events"]
  SWARM --> RA
  REVIEW --> ATR
  GOAL --> CR["ConversationRunner"]

  ATR["AgentTaskRunner"] --> AR["AgentRunner<br/>own tool map per child"]
  ATR --> RT
  AR --> PIPE["Tool pipeline"]
  PIPE --> AT["agent-tool-policy + agent-access<br/>role tools intersected with caller"]

  BASH["bash / executeShell"] --> STR["ShellTaskRunner"]
  STR --> RT
  RT --> DRAWER["Ctrl+B Activity drawer<br/>+ SessionZoom (view, write to agent)"]
  RT --> NOTIFY["task notifications<br/>waited on by waitForTasks"]
  DRAWER --> ZOOM["agent-transcript.ts<br/>JSONL → ConversationPanel"]
```

- Background tasks live in `TaskRuntime` and do not resume after process exit.
- `ShellTaskRunner` captures exit code + signal; a signalled run records
  `failed` and formats `exit_code: 128 + N` via `src/lib/shell-output.ts`.
- Activity rows come from `src/repl/session-runs.ts` (goal/swarm slices of the
  main transcript) and `src/repl/task-activity-model.ts`; zoom reads an agent's
  run transcript through `src/repl/agent-transcript.ts` and lets the user write
  to the agent (`AgentMessageInput` → `AgentTaskRunner.message` with
  `fromUser: true`).
- `/review` prepares its git target and rules in `src/review/review-command.ts`
  and `review-git.ts`, then the conversation executes the hidden `review` tool
  through the same pipeline and workflow engine (`runWorkflowInContext`) before
  its model turn. Findings are persisted as the `review` tool message; a
  message during the run detaches it and the result is reported later. After a
  `fix` turn, `review-verification-flow.ts` runs the hidden `reviewVerify` tool
  once. See
  [`agent-orchestration.md#reviewing-changes`](agent-orchestration.md#reviewing-changes).
- Child agents start from `agentToolIds` (`src/agents/agent-tool-policy.ts`),
  narrowed by role (built-in `explorer` is read-only) and by a custom agent
  file, then intersected with the caller's visible tool ids
  (`getAgentToolAccess` in `src/agents/agent-access.ts`). MCP tools are extra
  allowed tools and never reach read-only agents.
- Agent teams live in `src/teams/`: `Team` holds members, tasks and
  dependencies; `TeamRunner` starts members as background agents through
  `AgentTaskRunner`, connects their mailboxes to the task list, and sends one
  report when the team is done. See
  [`agent-orchestration.md#teams`](agent-orchestration.md#teams).
- Loops live in `src/loops/`: `LoopRunner` keeps the time of `loop` tasks, and
  `useIdleTurn` runs those that are due when the conversation is idle. See
  [`agent-orchestration.md#loops`](agent-orchestration.md#loops).
- `isolation: 'worktree'` gives a child its own checkout under
  `~/.gambit/worktrees/<repo>-<id>`; tools resolve paths through the active
  workspace scope. Workflow scripts run inside the CLI process (no OS
  isolation) and are capped at 64 direct tool calls.

## Persistence

```mermaid
flowchart LR
  subgraph UserData["~/.gambit (GAMBIT_DATA_HOME)"]
    CONV["conversations/&lt;id&gt;/<br/>transcript.jsonl + usage.jsonl"]
    TASKS["tasks/tasks.jsonl + archive.jsonl<br/>tasks/&lt;id&gt;/output/output.txt + transcript.jsonl"]
    AGENTS["agents/&lt;runId&gt;/<br/>agent.json, transcript.jsonl, output.md, messages.json"]
    MEMORY["memory/*.md + MEMORY.md"]
    PLANS["plans/*.md"]
    PERMS["permissions/requests.jsonl"]
    CFG["config.json<br/>permission-rules.json, hooks.json, mcp-servers.json"]
    MODEL["model-selection.json<br/>trusted-folders.json"]
    USAGE["usage/&lt;day&gt;.jsonl"]
    WORK["workboard/work-items.jsonl<br/>(placeholder)"]
    WORKTREES["worktrees/&lt;repo&gt;-&lt;id&gt;"]
  end

  subgraph Workspace["&lt;workspace&gt;/.gambit (customization only)"]
    PLUG["plugins/*.ts (+ .opencode/plugins)"]
    CMDS["commands/*.md"]
    AGENTFILES["agents/*.md (+ .claude/agents/*.md)"]
    SKILLS["skills/&lt;name&gt;/SKILL.md<br/>(+ .agents/skills/&lt;name&gt;/SKILL.md)"]
    PROMPTS["prompts/*.md"]
    HOOKS["hooks.json + permissions.json"]
  end

  USER["~/.agents/skills<br/>user skills"]
  JSONL["src/session/jsonl.ts<br/>atomic rewrite + append"]
  CONV --> JSONL
  TASKS --> JSONL
  PERMS --> JSONL
```

- Path helpers: `src/session/session-paths.ts`,
  `src/session/conversation-paths.ts`, `src/session/user-data-paths.ts`
  (`GAMBIT_DATA_HOME`), `src/agents/agent-paths.ts`,
  `src/memory/memory-paths.ts`.
- `writeJsonlEntries` serializes first, writes a sibling temp file and renames
  it, so a crash cannot truncate a transcript.
- Agent runs live in `~/.gambit/agents/<runId>/` (`agent.json`,
  `transcript.jsonl`, `output.md`, `messages.json`); agent task records point
  at those paths. Tool results too large to inline are written under
  `~/.gambit/tool-results/<toolCallId>.txt`.
- Transcript serialization keeps an explicit metadata whitelist
  (`src/conversation/conversation-store.ts`) because metadata is replayed to
  the model on resume.
- Workspace `.gambit/` holds customization only. Skills are discovered from
  `.gambit/skills` and `.agents/skills` per project, and from
  `~/.gambit/skills` and `~/.agents/skills` for the user. Agent files come
  from `.gambit/agents`, `.claude/agents`, `~/.gambit/agents` and
  `~/.claude/agents`. Legacy project runtime data is moved into `~/.gambit` by
  `bootstrapAppRuntime` when the folder is trusted.

## Bounded contexts: target vs current

| Context | Intended (`docs/plans/rewrite/gambit-target-architecture.plan.md`) | Current |
| --- | --- | --- |
| Model / providers | `src/model/` registry + capability matrix | split across `src/lib/providers.ts`, `model.ts`, `model-info.ts`, `modelPicker.ts`, `directProviderModels.ts`, `openrouterModels.ts`, `codex-*.ts` |
| Conversation | store + runner + `message-model.ts` | `src/conversation/*` (including `next-steps.ts` / `next-prompt.ts`, `steering.ts`, `agent-reports.ts`, `goal.ts`); `UIMessage` (`src/types/chat.ts`) duplicates `ConversationMessage` |
| Tools | registry + pool + executor | registry + pipeline in `src/tools/*`; per-turn tool selection is a filter inside `createAiToolMap`, and `splitTools` moves on-demand tools behind `findTools` / `useTool` |
| Commands | one command registry | `src/app/turn-input.ts` prepares and runs input for the TUI, headless mode and ACP; each front end keeps only the commands it owns (`src/repl/hooks/useReplSubmit.ts`, `src/acp/agent-server.ts`) |
| Tasks | runtime separate from durable work items | `src/tasks/*` and in-memory `src/teams/*`, plus placeholder `src/workboard/*` |
| Memory | typed markdown, always listed in the system prompt | implemented in `src/memory/*` |
| Extensions | plugins contribute hooks, later tools/providers | hooks only (`src/hooks/plugin-hooks.ts`), and commands from `hooks.json` (`src/hooks/command-hooks.ts`); plugin ecosystem is a non-goal for this phase |
| Frontends | shell + panels | `src/app/*` + `src/repl/*` + `src/ui/*`; ACP reuses bootstrap and `src/app/turn-input.ts` |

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
  write that bypasses it (an isolated worktree, the session plan file) cannot be
  undone, and blocks undoing earlier ones.
- **Stable prompt prefix:** providers cache a request from its start. Put what
  changes between turns in the message's `turnContext`
  (`src/lib/turn-context.ts`), which is saved with it, not in the system prompt.
- **Trust before code:** nothing from the project runs or is imported before
  `isWorkspaceTrusted()` (`src/permissions/workspace-trust.ts`) says so.
- **Long conversations:** `ConversationPanel` builds only the messages near the
  part in view (`src/ui/components/useVisibleItems.ts`) and leaves the rows of
  the others empty. A message is unmounted when it scrolls away, so what has to
  survive that, such as whether it is expanded, goes through `useExpanded`.
- **Shared stores:** several Gambit processes use `~/.gambit` at once. Rewrite a
  shared file inside `withFileLock` (`src/session/file-lock.ts`).
- **User directory:** everything under `~/.gambit` resolves through
  `getUserGambitDirectory()`, so `GAMBIT_DATA_HOME` moves all of it (including
  `config.json`, `mcp-servers.json`, `hooks.json`, `skills/`, `commands/`,
  `prompts/`, `plugins/`, conversation and agent runs). The shared
  `~/.agents/skills` and `~/.claude/agents` directories belong to other clients
  and do not move. `~/.gambit/agents/` holds agent files directly and each agent
  run in a subdirectory.
- **Permissions fail closed:** a tool declares `readOnly` or
  `getPermissionRequest`. With neither, the pipeline asks with a generic request.
- **Diagnostics:** non-fatal problems go through `reportWarning`
  (`src/lib/diagnostics.ts`). Do not add `console.*` calls: stderr corrupts the
  TUI and stdout is the ACP / `stream-json` channel.
- **Tool ids:** branch on `canonicalToolId(id)` (`src/tools/tool-aliases.ts`)
  instead of listing legacy aliases.
- **Memory** is never recalled by matching the user's words. Every memory that
  applies is rendered into the system prompt each turn, for subagents too. The
  text depends only on the saved memories, so the prompt stays cacheable.
- **Discovery caches** (`src/lib/catalog-cache.ts`) serve listings, tool
  descriptions and autocomplete only. Anything about to be executed (a skill,
  slash command or custom agent) is loaded with `{ fresh: true }`.

Open items are tracked in `docs/audit/work-notes.md`.
