import { tool, type ToolDefinition } from "../tool.js"

export interface WebSearchResult {
  title?: string
  url: string
  snippet?: string
}

export interface WebSearchOptions {
  search: (
    query: string,
    options: { limit: number; signal?: AbortSignal },
  ) => Promise<WebSearchResult[]> | WebSearchResult[]
  name?: string
  description?: string
}

/** Bring-your-own search backend. Arsto never calls a search vendor for you. */
export function webSearch(
  options: WebSearchOptions,
): ToolDefinition<{ query: string; limit?: number }, WebSearchResult[]> {
  return tool({
    name: options.name ?? "web_search",
    description: options.description ?? "Search the web and return titles, URLs and snippets.",
    input: { query: "string", limit: "any" },
    async run(input, context) {
      const limit = Math.max(1, Math.min(10, input.limit ?? 5))
      const results = await options.search(input.query, { limit, signal: context.signal })
      if (!Array.isArray(results)) throw new Error("search implementation must return an array")
      return results.slice(0, limit).map((result) => ({
        title: result.title,
        url: String(result.url),
        snippet: result.snippet,
      }))
    },
  })
}
