# Repository Guidelines

Contributor notes for Gambit CLI—a Bun + TypeScript React CLI. Keep changes consistent, tested, and aligned with the architecture.

## Project Structure & Module Organization

Source lives in `src/` organized by feature:
- `acp/` - Agent Client Protocol (ACP) server and protocol mapping
- `agents/` - Agent definitions and runtime
- `app/` - Bootstrap, launch options, help, headless runner, install
- `App.tsx` - Root component: parses launch options, bootstraps the runtime, renders `AppShell`
- `config.ts` - Environment-driven configuration (paths, budgets, limits)
- `conversation/` - Conversation state and runner
- `hooks/` - Hooks: commands from `hooks.json`, and plugins
- `lib/` - Shared utilities
- `loops/` - Loops: prompts that run again at certain times
- `memory/` - Typed memory persistence
- `permissions/` - Permission system
- `plans/` - Plan mode storage
- `questions/` - AskUserQuestion engine
- `repl/` - Interactive REPL
- `review/` - `/review` orchestration, git targets, reviewer prompts and check pipeline
- `session/` - Session transcripts and model selection
- `tasks/` - Background tasks
- `teams/` - Agent teams: shared task list, member messaging, team runner
- `tools/` - Tool implementations, registry, MCP bridge
- `trajectory/` - ATIF trajectory export and validation
- `types/` - TypeScript definitions
- `ui/` - `@opentui/react` components
- `workboard/` - Work-item store (placeholder; nothing imports it yet)
- `workflows/` - Dynamic workflow parsing and runtime

See [`docs/architecture.md`](docs/architecture.md) for the runtime diagrams: entry points, one conversation turn, the tool pipeline, delegation/tasks, persistence, and known layering drift.

Entry points: `src/index.tsx` (dev UI) and `src/gambit.tsx` (CLI binary). Runtime data (conversations, tasks, memory, plans, usage, config) lives in the user-level `~/.gambit/`, overridable with `GAMBIT_DATA_HOME`; project-level `.gambit/` holds customization only (skills, prompts, commands, agents, plugins, hooks, permission rules). Committed project-scope Agent Skills live under `.agents/skills/` because `.gambit/` is gitignored. Configuration in `tsconfig.json` and `package.json`. Use `.env` for secrets (not committed).

## Build, Test, and Development Commands

- `bun install` — install dependencies
- `bun run src/index.tsx` — start dev UI/CLI
- `bun run src/gambit.tsx` — run standalone CLI
- `bun test` — run all tests; add a path to run a specific file, or `--parallel` for the fastest full run
- `bun run typecheck` — type-check without building (runs `tsc --noEmit`)
- `bun run lint` — lint `src/` with Biome (also `bun run format`)
- `make build` — type-check and test; `make compile` builds the native binary, `make install` installs it to `~/.local/bin`

## Coding Style & Naming Conventions

TypeScript strict mode. Conventions:
- 2-space indent; single quotes; trailing commas on multiline
- `camelCase` for variables/functions; `PascalCase` for components/types; `kebab-case` for files
- Imports: built-ins (`node:`), externals, then local (relative within `src/`)
- Prefer explicit type annotations on public APIs
- Prefer `async/await`; `try/catch` with clear errors
- Functional React components with hooks; use `@opentui/react`

## Testing Guidelines

Bun test runner with co-located `.test.ts` files.
- Use `beforeEach`/`afterEach` for setup/teardown
- Cover unit logic and tool/permission integrations
- Run tests locally before pushing

## Commit & Pull Request Guidelines

Follow Conventional Commits: `<type>(<scope>): <description>`
- Types: `feat`, `fix`, `refactor`, `test`, `chore`, `docs`
- Keep commits small and focused

PRs require:
- Clear description with linked issues (`Fixes #123`)
- Screenshots for UI changes
- Passing tests and type-check

## Security & Configuration Tips

- Never commit secrets; use `.env` (gitignored)
- Tools/agents must declare and honor minimal permissions
- Handle user data and network calls carefully; add tests when changing permission logic

Memory policy:
- Memory lives in `~/.gambit/memory/` as typed markdown files plus `MEMORY.md` index
- Save only non-derivable context that will matter in future turns
- Saved memories are always listed in the system prompt; read a file when its entry says there is more
- Prefer `user`, `feedback`, `project`, or `reference` memory types
