import { tool, type ToolDefinition } from "../tool.js"

export interface HttpFetchOptions {
  allowlist?: readonly string[]
  timeoutMs?: number
  maxBytes?: number
  fetch?: typeof fetch
  /** Block localhost and private network hosts unless the allowlist names them. Default: true. */
  blockPrivate?: boolean
}

export interface HttpFetchInput {
  url: string
  method?: string
  headers?: Record<string, string>
  body?: unknown
}

export interface HttpFetchOutput {
  status: number
  ok: boolean
  url: string
  contentType?: string
  body: string
}

export function httpFetch(options: HttpFetchOptions = {}): ToolDefinition<HttpFetchInput, HttpFetchOutput> {
  return tool({
    name: "http_fetch",
    description:
      "Fetch an HTTP(S) URL. Optional allowlist and private-network protection are enforced. Returns status, content type and text body.",
    input: { url: "string", method: "any", headers: "any", body: "any" },
    async run(input, context) {
      const url = new URL(input.url)
      if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("only http and https URLs are allowed")
      const allowed = matchesAllowlist(url.hostname, options.allowlist)
      if (options.allowlist?.length && !allowed) throw new Error(`host is not on the allowlist: ${url.hostname}`)
      if ((options.blockPrivate ?? true) && isPrivateHost(url.hostname) && !allowed)
        throw new Error(`private network host is blocked: ${url.hostname}`)

      const fetchImpl = options.fetch ?? globalThis.fetch
      if (typeof fetchImpl !== "function") throw new Error("fetch is not available in this environment")
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(new Error("request timed out")), options.timeoutMs ?? 30_000)
      const onAbort = () => controller.abort(context.signal?.reason)
      context.signal?.addEventListener("abort", onAbort, { once: true })

      try {
        const method = (input.method ?? "GET").toUpperCase()
        const headers = normalizeHeaders(input.headers)
        const body =
          input.body === undefined || method === "GET" || method === "HEAD"
            ? undefined
            : typeof input.body === "string"
              ? input.body
              : JSON.stringify(input.body)
        if (body !== undefined && !headers["content-type"] && !headers["Content-Type"])
          headers["content-type"] = "application/json"

        const response = await fetchImpl(url, { method, headers, body, signal: controller.signal, redirect: "follow" })
        const text = await response.text()
        const max = options.maxBytes ?? 200_000
        return {
          status: response.status,
          ok: response.ok,
          url: response.url || url.toString(),
          contentType: response.headers.get("content-type") ?? undefined,
          body: text.length > max ? `${text.slice(0, max)}\n...[truncated]` : text,
        }
      } finally {
        clearTimeout(timeout)
        context.signal?.removeEventListener("abort", onAbort)
      }
    },
  })
}

function normalizeHeaders(value: unknown): Record<string, string> {
  if (value === undefined || value === null) return {}
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("headers must be an object")
  const headers: Record<string, string> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) headers[key] = String(item)
  return headers
}

function matchesAllowlist(hostname: string, allowlist: readonly string[] | undefined) {
  if (!allowlist?.length) return false
  const host = hostname.toLowerCase()
  return allowlist.some((rule) => {
    const normalized = rule.toLowerCase().trim()
    if (normalized === "*") return true
    if (normalized.startsWith("*.")) return host.endsWith(normalized.slice(1))
    return host === normalized || host.endsWith(`.${normalized}`)
  })
}

function isPrivateHost(hostname: string) {
  const host = hostname.toLowerCase()
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true
  if (host === "::1" || host === "0.0.0.0") return true
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return true
  const match = /^172\.(\d+)\./.exec(host)
  return match ? Number(match[1]) >= 16 && Number(match[1]) <= 31 : false
}
