import type { AnyToolDefinition, ToolDefinition } from '../tool-types'
import {
  buildSlashCommandToolDescription,
  executeSlashCommand,
  executeSlashCommandFromPreview,
  previewSlashCommand,
  type SlashCommandDefinition,
  type SlashCommandExecution,
  type SlashCommandPreview,
} from '../../lib/slashCommands'
import {
  executeShellSchema,
  slashCommandSchema,
} from './schemas'
import {
  formatShellResult,
  runShellInDirectory,
  runShell,
  summarizeBuiltInToolCompletion,
  withLegacyAliases,
} from './utils'
import { relativeWorkspacePath, resolveWorkspacePath } from '../../lib/workspace'
import { getBackgroundCommandNote, getInterruptNote } from './job-notes'

/** Status of a command that goes on after a message interrupted the wait. */
export const MOVED_TO_BACKGROUND = 'still running, moved to the background'

export function createCommandTools(commands: SlashCommandDefinition[]): AnyToolDefinition[] {
  const bashTool: ToolDefinition<typeof executeShellSchema, string> = {
    id: 'bash',
    displayName: 'Bash',
    description:
      'Run terminal commands with bash -lc; prefer read/grep/glob/edit/write tools for file operations. Use background: true for anything that takes long, such as a full test run, a build or a server.',
    inputSchema: executeShellSchema,
    execute: async ({ command, background, timeoutMs, workdir, cwd }, context) => {
      if (typeof command !== 'string') {
        throw new Error('Parameter "command" must be a string.')
      }

      const trimmedCommand = command.trim()
      if (!trimmedCommand) {
        return 'No command provided.'
      }

      const requestedWorkdir = workdir?.trim() || cwd?.trim() || ''
      const resolvedCwd = requestedWorkdir ? resolveWorkspacePath(requestedWorkdir) : (context.cwd ?? context.workspaceRoot)
      const relativeCwd = relativeWorkspacePath(resolvedCwd)

      if (context.shellTaskRunner) {
        const result = await context.shellTaskRunner.run(trimmedCommand, {
          background: background ?? false,
          timeoutMs,
          cwd: resolvedCwd,
          sessionId: context.sessionId,
          startedBy: context.agentExecutionOptions?.agentTaskId,
          // Background tasks must outlive the turn: linking them to the turn's
          // cancellation signal would kill them on ESC or the next turn.
          signal: background ? undefined : context.signal,
          onInterrupt: context.onInterrupt,
          reportEnd: Boolean(context.agentExecutionOptions),
        })
        if (background || result.movedToBackground) {
          return [
            `task_id: ${result.task.id}`,
            `status: ${result.movedToBackground ? MOVED_TO_BACKGROUND : 'started'}`,
            `command: ${trimmedCommand}`,
            `cwd: ${relativeCwd}`,
            '',
            result.movedToBackground ? getInterruptNote(context) : getBackgroundCommandNote(context),
          ].join('\n')
        }
        return result.formattedOutput
      }

      const result = requestedWorkdir ? await runShellInDirectory(trimmedCommand, resolvedCwd) : await runShell(trimmedCommand)
      return formatShellResult(result.exitCode ?? 0, result.stdout, result.stderr)
    },
    getPermissionRequest: ({ command, background, workdir, cwd }) => ({
      subject: `Execute shell command: ${command}`,
      metadata: { command, background: background ?? false, cwd: workdir ?? cwd ?? null },
    }),
  }

  // The preview captured at permission time, keyed by the validated input the
  // pipeline passes to both callbacks of one call. Executing it guarantees the
  // shell directives that run are exactly the ones the user approved, however
  // long approval took and whatever happened to the file meanwhile. Entries
  // disappear with the call, so a denied approval can never be reused.
  const approvedPreviews = new WeakMap<object, SlashCommandPreview>()

  const slashCommandTool: ToolDefinition<typeof slashCommandSchema, SlashCommandExecution> = {
    id: 'slashCommand',
    displayName: 'Slash Command',
    description: buildSlashCommandToolDescription(commands),
    inputSchema: slashCommandSchema,
    execute: async (input, context) => {
      const approved = approvedPreviews.get(input)
      // Without a captured preview (no permission engine in this context) the
      // command is resolved from disk.
      const execution = await (approved
        ? executeSlashCommandFromPreview(approved)
        : executeSlashCommand(input.name, input.arguments))
      context.toolRestriction?.activate(execution.command, execution.allowedTools)
      return execution
    },
    summarize: (result, context) =>
      summarizeBuiltInToolCompletion('slashCommand', context.input, result, context.artifactPath),
    getPermissionRequest: async (input) => {
      const { name, arguments: args } = input
      // Resolve the command body and enumerate its embedded `!` shell
      // directives with the model-supplied arguments already substituted, so
      // the user approves the exact commands that would run. Directive-free
      // (pure prompt) commands need no permission gate.
      let preview: SlashCommandPreview | null
      try {
        preview = await previewSlashCommand(name, args)
      } catch {
        // Fail closed: if the command cannot be previewed we cannot rule out
        // embedded shell directives, so require approval (plan mode denies,
        // normal mode asks) instead of silently skipping the gate.
        const displayName = name.replace(/^\//, '').trim() || name
        return {
          subject: `Run slash command /${displayName} (could not preview embedded shell commands)`,
          metadata: {
            commandName: `/${displayName}`,
            arguments: args?.trim() ?? '',
            hasShellDirectives: true,
            previewFailed: true,
          },
        }
      }
      if (!preview) {
        // Unknown command: execute() throws without running anything.
        return null
      }

      // Capture the resolved preview (even when directive-free) so execute
      // runs what was inspected here rather than re-reading the file — a file
      // that gains directives after approval cannot run them unapproved.
      approvedPreviews.set(input, preview)

      if (preview.shellDirectives.length === 0) {
        return null
      }

      const directiveList = preview.shellDirectives.map((directive) => `  - ${directive}`).join('\n')
      return {
        subject: `Run slash command /${preview.command.id} with embedded shell commands:\n${directiveList}`,
        metadata: {
          commandName: `/${preview.command.id}`,
          arguments: args?.trim() ?? '',
          shellDirectives: preview.shellDirectives,
          hasShellDirectives: true,
        },
      }
    },
  }

  return [...withLegacyAliases(bashTool, { executeShell: 'Execute Shell' }), slashCommandTool]
}
