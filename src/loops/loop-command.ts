import type { AppRuntime } from '../app/bootstrap'
import type { PreparedTurnInput } from '../app/turn-input'
import { loadSlashCommands, previewSlashCommand } from '../lib/slashCommands'
import { expandFileMentions } from '../repl/file-mentions'
import { formatUnknownSlashCommandMessage } from '../repl/help'
import { routeInput } from '../repl/input-router'
import { builtInSlashCommands } from '../repl/slash-completions'
import { MAX_LOOP_AGE_MS, type LoopRunner } from './loop-runner'
import { formatInterval, MIN_INTERVAL_MS, splitInterval } from './loop-schedule'

const DEFAULT_COMMAND_INTERVAL_MS = 10 * 60_000
const DEFAULT_CHECK_PROMPT = 'Say what changed.'

const USAGE = [
  'Usage: /loop <interval> <prompt>, for example "/loop 10m look at the build and fix what broke". The prompt can be a command such as /review.',
  'With a command in backquotes before the prompt, only the command runs each time. The model starts when its output has changed, so waiting costs nothing.',
  '/loop <prompt> leaves the timing to the model.',
  '/loop stop [number|all] ends loops. They run while Gambit is open, and for 7 days at most.',
].join('\n')

/** These change the conversation or Gambit itself, or need someone at the screen. */
const UNFIT_COMMANDS = new Set([
  'clear', 'reset', 'loop', 'model', 'connect', 'resume', 'themes', 'mcp', 'sidebar', 'diff', 'help', 'fork', 'tree', 'redo', 'permissions',
])
/** Built-in commands that only start work. A model must not reach the others this way, such as /permissions. */
const WORK_COMMANDS = new Set(['goal', 'swarm', 'team', 'workflow', 'review', 'compact'])

/** Why the user's prompt cannot be repeated. Null when it can. */
export function explainUnfitPrompt(prompt: string): string | null {
  const routed = routeInput(prompt)
  if (routed.kind === 'prompt') return routed.value ? null : 'There is nothing to repeat.'
  if (routed.channel === 'shell') return 'A loop repeats prompts. To act on the output of a command, put the command in backquotes before the prompt.'
  if (routed.channel === 'memory') return 'Saving a memory cannot be repeated.'
  if (routed.channel === 'slash' && UNFIT_COMMANDS.has(routed.name)) return `/${routed.name} cannot be repeated.`
  return null
}

/** Whether a prompt the model wrote may run as a command. Null when it may. */
export async function explainForbiddenCommand(prompt: string): Promise<string | null> {
  const routed = routeInput(prompt)
  if (routed.kind === 'prompt') return null
  if (routed.channel !== 'slash') return 'Write the prompt as plain text; it cannot start with "!", "#" or "@".'
  // The user's own mention of a file counts as permission to read it, the model's does not.
  if (routed.argument.includes('@')) return 'Name files without "@" in a scheduled command.'
  const refusal = `Only the user can repeat /${routed.name}, with /loop.`
  const commands = await loadSlashCommands({ fresh: true })
  const custom = commands.find(({ id }) => id === routed.name)
  // A custom command does not replace a built-in one of the same name, except /review.
  const isBuiltIn = builtInSlashCommands.some(({ name }) => name === routed.name) && !(custom && routed.name === 'review')
  if (isBuiltIn) return WORK_COMMANDS.has(routed.name) ? null : refusal
  if (!commands.some(({ id, name }) => id === routed.name || name === routed.name)) return formatUnknownSlashCommandMessage(routed.name, commands)
  if (!custom || custom.disableModelInvocation) return refusal
  // Shell commands inside it would run without the permission that the model needs for them.
  const preview = await previewSlashCommand(routed.name, routed.argument).catch(() => null)
  return preview?.shellDirectives.length === 0 ? null : refusal
}

function describeLoops(runner: LoopRunner): string {
  const loops = runner.list()
  if (loops.length === 0) return 'No loops.'
  return loops.map(({ title, state }, index) => `${index + 1}. ${title}\n   ${runner.describe(state)}${state.check ? `\n   Only when this prints something new: ${state.check}` : ''}`).join('\n')
}

async function stopLoops(runner: LoopRunner, which: string): Promise<PreparedTurnInput> {
  const loops = runner.list()
  if (loops.length === 0) return { kind: 'local', output: 'No loops to stop.' }
  const chosen = which === 'all' || (!which && loops.length === 1) ? loops : [loops[Number(which) - 1]].filter((loop) => loop !== undefined)
  if (chosen.length === 0) return { kind: 'local', output: `Which one? /loop stop <number>, or /loop stop all.\n\n${describeLoops(runner)}`, isError: true, delivery: 'transcript' }
  for (const { id } of chosen) await runner.stop(id)
  return { kind: 'local', output: chosen.map(({ title }) => `Stopped: ${title}`).join('\n') }
}

export async function prepareLoopInput(
  runtime: Pick<AppRuntime, 'loopRunner'>,
  argument: string,
  raw: string,
): Promise<PreparedTurnInput> {
  const { loopRunner } = runtime
  const text = argument.trim()
  if (!loopRunner.isAvailable) {
    return { kind: 'local', output: 'Loops need an interactive Gambit that stays open. For a script, let cron or the Windows Task Scheduler call gambit -p "<prompt>".', isError: true }
  }
  if (!text || /^(?:list|help|\?)$/i.test(text)) return { kind: 'local', output: `${describeLoops(loopRunner)}\n\n${USAGE}` }
  const stop = text.match(/^(?:stop|cancel)(?:\s+(all|\d+))?$/i)
  if (stop) return stopLoops(loopRunner, (stop[1] ?? '').toLowerCase())

  const { everyMs, rest } = splitInterval(text)
  const [, check, afterCheck = rest] = rest.match(/^`([^`]+)`\s*([\s\S]*)$/) ?? []
  const prompt = afterCheck || (check ? DEFAULT_CHECK_PROMPT : '')
  const unfit = explainUnfitPrompt(prompt)
  if (unfit) return { kind: 'local', output: `${unfit}\n\n${USAGE}`, isError: true, delivery: 'transcript' }

  if (everyMs === undefined && !check && !prompt.startsWith('/')) {
    const { content, files } = await expandFileMentions(prompt)
    return {
      kind: 'run',
      prompt: raw,
      hiddenContext: [
        '[Gambit note about the user message that follows, not written by the user]',
        'The user wants this done now and then again, and leaves the timing to you. Do it now. Then decide how it goes on, using the tool "schedule":',
        '- "every" for something regular; add "check" whenever a cheap command can tell whether there is anything to do, because then waiting costs nothing;',
        '- "in" when the best time for the next look depends on what you found; the run then schedules the one after it;',
        '- a background command when you only wait for one thing that ends by itself, such as a build: you are told when it does;',
        '- nothing when it is already done.',
        'Close by saying in one line when it goes on and when it ends.',
        ...(files.length > 0 ? ['', `What the user wants, with the files they mentioned:\n\n${content}`] : []),
      ].join('\n'),
    }
  }

  const interval = everyMs ?? DEFAULT_COMMAND_INTERVAL_MS
  if (interval < MIN_INTERVAL_MS || interval > MAX_LOOP_AGE_MS) {
    return { kind: 'local', output: 'The interval has to be between 1 minute and 7 days.', isError: true, delivery: 'transcript' }
  }
  await loopRunner.create({ prompt, author: 'user', everyMs: interval, firstRunAt: new Date(), check })
  return {
    kind: 'local',
    output: `Every ${formatInterval(interval)}, starting now: ${prompt}${check ? `\nAfter that only when this prints something new: ${check}` : ''}\n/loop lists loops, /loop stop ends this one.`,
  }
}
