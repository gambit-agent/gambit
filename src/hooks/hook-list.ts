import { HOOK_EVENTS } from './hook-config'
import type { HookManager } from './plugin-hooks'

/** What `/hooks` prints. */
export function formatHookList(manager: HookManager): string {
  const hooks = manager.commands.list()
  const plugins = manager.list()
  const events = HOOK_EVENTS.filter((event) => hooks.some((hook) => hook.event === event))
  return [
    ...events.flatMap((event) => [
      `${event}:`,
      ...hooks.filter((hook) => hook.event === event).map(({ matcher, condition, command, args = [], isAsync, source }) => {
        const limits = [matcher && matcher !== '*' && `for ${matcher}`, condition && `if ${condition}`, isAsync && 'in the background'].filter(Boolean)
        return `- ${[command, ...args].join(' ')}${limits.length > 0 ? ` (${limits.join(', ')})` : ''} | ${source}`
      }),
      '',
    ]),
    ...(plugins.length > 0 ? ['Plugins:', ...plugins.map(({ filePath }) => `- ${filePath}`), ''] : []),
    ...(manager.listFailures().map(({ filePath, error }) => `Not active, ${filePath}: ${error}`)),
    ...(events.length === 0 && plugins.length === 0 ? ['No hooks are set up.'] : []),
    'Add commands in ~/.gambit/hooks.json, or in .gambit/hooks.json for a project. Changes apply after a restart.',
  ].join('\n')
}
