import { expandFileMentions } from '../repl/file-mentions'

/** `/team`: asks for a team where the model might have chosen something cheaper. */
export async function prepareTeamInput(argument: string, raw = `/team ${argument.trim()}`) {
  const goal = argument.trim()
  if (!goal || /^(help|\?)$/i.test(goal)) {
    return {
      kind: 'local' as const,
      output: 'Usage: /team <goal>\nSeveral agents work on the goal at the same time, share a list of tasks and write to each other. Say who should be in it if you like: "/team add billing: one for the API, one for the UI, one for tests". Ctrl+B shows them, and you can write to each one there. A team costs as much as its members together.',
    }
  }
  const { content } = await expandFileMentions(goal)
  return {
    kind: 'run' as const,
    // The user sees what they typed; the model gets the instruction as hidden context.
    prompt: raw.trim() || `/team ${goal}`,
    hiddenContext: [
      'Do this with a team of agents, using startTeam. Look around first as far as you need to split the work well: who is in the team, who owns which files, which tasks there are and what they depend on.',
      `The goal:\n\n${content}`,
    ].join('\n\n'),
  }
}
