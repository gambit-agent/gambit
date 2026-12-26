import { refererHeader, titleHeader } from '../config'
import { describeError } from './diagnostics'

const TIMEOUT_MS = 45_000
/** Characters of each result, which are what the search is mostly about: enough to judge a page by. */
const MAX_RESULT_CHARS = 2_000

/**
 * OpenRouter searches on behalf of a model. The search is made here in a
 * request of its own, by a cheap model that only passes the query on. That way
 * it works whichever model the conversation uses, one call is one search, and
 * the results are Gambit's to check, show and save.
 */
const SEARCH_MODELS = ['deepseek/deepseek-v4.1-flash-1214', 'openai/gpt-6-luna', 'mistralai/mistral-5-flash']

export interface WebSearchQuery {
  query: string
  count: number
  /** Only these sites. */
  sites?: readonly string[]
}

export interface WebSearchResults {
  results: Array<{ url: string; title: string; excerpt: string }>
  /** What OpenRouter charged, in US dollars. */
  costUsd: number | null
}

interface SearchResponse {
  choices?: Array<{ message?: { annotations?: Array<{ type?: string; url_citation?: { url?: string; title?: string; content?: string } }> } }>
  usage?: { cost?: number; server_tool_use_details?: { web_search_requests?: number } }
  error?: { message?: string }
}

export async function searchWeb({ query, count, sites }: WebSearchQuery, apiKey: string): Promise<WebSearchResults> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': refererHeader,
        'X-Title': titleHeader,
      },
      body: JSON.stringify({
        models: SEARCH_MODELS,
        messages: [{ role: 'user', content: `Search the web for exactly this query, then reply only with "done": ${query}` }],
        reasoning: { effort: 'none' },
        max_tokens: 500,
        tools: [{
          type: 'openrouter:web_search',
          parameters: {
            // Other engines cost up to ten times as much.
            engine: 'exa',
            max_results: count,
            max_uses: 1,
            max_characters: MAX_RESULT_CHARS,
            ...(sites?.length ? { allowed_domains: sites } : {}),
          },
        }],
      }),
    })
    const body = await response.json().catch(() => ({})) as SearchResponse
    if (!response.ok || body.error) throw new Error(explainFailure(response.status, body.error?.message))
    const results = new Map<string, WebSearchResults['results'][number]>()
    for (const { url_citation: found } of body.choices?.[0]?.message?.annotations ?? []) {
      if (found?.url && !results.has(found.url)) {
        results.set(found.url, { url: found.url, title: found.title?.trim() || found.url, excerpt: found.content?.trim() ?? '' })
      }
    }
    if (results.size === 0 && !body.usage?.server_tool_use_details?.web_search_requests) {
      throw new Error('OpenRouter did not run the search. Try again, or word the query differently.')
    }
    return { results: [...results.values()], costUsd: body.usage?.cost ?? null }
  } catch (error) {
    throw new Error(`The web search failed: ${signal.aborted ? `no answer within ${TIMEOUT_MS / 1000} seconds.` : describeError(error)}`)
  }
}

function explainFailure(status: number, message = `OpenRouter answered ${status}.`): string {
  if (status === 401) return 'OpenRouter does not accept the saved key. The user can replace it with /connect openrouter.'
  if (status === 402) return `the OpenRouter account or key has no credits left. (${message})`
  return message
}
