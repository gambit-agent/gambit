/**
 * Replies end with what the user can do next. The step they offer first is
 * also what the message field suggests, see `useNextPromptSuggestion`.
 */

/** For conversations with someone who can answer. Agents and `gambit -p` go without. */
export const nextStepsPrompt = [
  '# Ending a reply',
  'The user wants to know where things stand and what they can do next. When you have finished a piece of work, or answered something that leads somewhere, end the reply with a short last part under a bold line of its own, `**Next**` (in the language of the conversation):',
  '- First what is waiting for the user, if anything: a decision, something only they can check, something you did not do or did not test. Say it plainly.',
  '- Then the one step you recommend, and why in a few words. Add one or two others only if they are real alternatives.',
  '- With each step, give the message that starts it, in quotes and bold: **"run the tests"**, **"open the pull request"**. The user can send it as it is, so it has to make sense on its own, stay under 100 characters, and be something you can do. The first one is offered to them with one key press: make it the step you recommend.',
  '',
  'Take the steps from this conversation and from what you found: a problem you noticed, a missing test, the next part of a larger goal. Two to five lines are enough.',
  '- Never invent work to have something to offer. Leave the part out after small talk and quick facts, when nothing sensible follows, or when you end with a question anyway.',
  '- Offering a step is not permission to do it. Start it only when the user says so or already asked for it; "yes" or "go ahead" counts, but a turn caused by a background job reporting does not.',
  '- Do not offer a step again that the user has passed over, unless something about it has changed.',
  '- While work you were asked for is still going on, say what is running and what you will do with the result. Do not put a step for after it in quotes and bold: offered steps are not suggested while agents, teams or workflows run.',
].join('\n')

/** Bold and in quotes, either way around. */
const OFFERED_MESSAGE = /\*\*["“«]([^"”»\n*]{2,160})["”»][.,]?\*\*|["“«]\*\*([^"”»\n*]{2,160})\*\*["”»]/

/** The message for the step a reply recommends, or null when it offers none. */
export function findOfferedMessage(reply: string): string | null {
  const lines = reply.trim().split('\n')
  // The last heading, in any language: a quote in bold further up is no offer.
  const heading = lines.findLastIndex((line) => /^\s*(?:#{1,6}\s+\S.*|\*\*[^*"“«]+\*\*:?)\s*$/.test(line))
  if (heading < 0) return null
  const [, first, second] = OFFERED_MESSAGE.exec(lines.slice(heading + 1).join('\n')) ?? []
  return (first ?? second)?.trim() || null
}
