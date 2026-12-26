import type { AppRuntime } from './bootstrap'
import { formatUsd, parseAmount } from '../lib/usage-types'
import type { LimitAnswer, LimitReached } from '../session/usage-tracker'

const NO_LIMIT = 'No limit here'
const STOP = 'Stop'

/** Let the user decide when a conversation reaches its spending limit. */
export function askAtSpendingLimit({ questionEngine }: Pick<AppRuntime, 'questionEngine'>) {
  return async ({ spent, limit }: LimitReached, signal: AbortSignal): Promise<LimitAnswer> => {
    // Doubling it can still be too little after an expensive request.
    const next = Math.max(limit * 2, Math.ceil(spent * 1.5 * 100) / 100)
    const raise = `Raise to ${formatUsd(next)}`
    const question = `This conversation has cost ${formatUsd(spent)}, and its limit is ${formatUsd(limit)}. Go on?`
    const { answers } = await questionEngine.ask([{
      header: 'Spending',
      question,
      multiSelect: false,
      options: [
        { label: raise, description: 'Continue, and ask again at the new limit.' },
        { label: NO_LIMIT, description: 'Continue without a limit in this conversation.' },
        { label: STOP, description: 'Stop the current work, background agents included. Nothing done so far is lost.' },
      ],
    }], { signal, source: 'spending-limit' })
    const answer = answers[question] ?? STOP
    if (answer === raise) return { limit: next }
    if (answer === NO_LIMIT) return { limit: null }
    // Typed as another answer.
    const amount = parseAmount(answer)
    return amount !== null && amount > spent ? { limit: amount } : 'stop'
  }
}
