import { tool, type ToolDefinition } from "./tool.js"
import type { JSONSchema } from "./types.js"

export const COMPOSIO_BASE_URL = "https://backend.composio.dev/api/v3.1"

export interface ComposioOptions {
  apiKey?: string
  /** Your application's stable end-user id. */
  userId: string
  baseURL?: string
  /** Reuse an existing Composio session. */
  sessionId?: string
  /** Restrict the session to these toolkits (apps), or disable a few. */
  toolkits?: string[] | { enable?: string[]; disable?: string[] }
  fetch?: typeof fetch
}

export interface ComposioSession {
  session_id: string
  mcp?: { url?: string; headers?: Record<string, string> }
  [key: string]: unknown
}

export interface ComposioToolkit {
  slug: string
  name?: string
  description?: string
  logo?: string
  categories?: string[]
  authSchemes?: string[]
  [key: string]: unknown
}

export interface ComposioTool {
  slug: string
  name?: string
  description?: string
  toolkit?: string
  input_parameters?: JSONSchema
  inputParameters?: JSONSchema
  parameters?: JSONSchema
  [key: string]: unknown
}

export interface ComposioExecuteResult {
  ok: boolean
  data: unknown
  error: string | null
  logId: string
  resultType: string
  raw: unknown
}

export interface ComposioToolOptions extends ComposioOptions {
  tools?: string[]
  limit?: number
}

/** Thin, fetch-only client for Composio's current v3.1 session API. */
export class ComposioClient {
  private readonly apiKey: string
  private readonly baseURL: string
  private readonly fetchImpl: typeof fetch
  private currentSession?: string

  constructor(private readonly options: ComposioOptions) {
    const apiKey = options.apiKey ?? (typeof process !== "undefined" ? process.env.COMPOSIO_API_KEY : undefined)
    if (!apiKey) throw new Error("composio() requires apiKey or COMPOSIO_API_KEY")
    this.apiKey = apiKey
    this.baseURL = (options.baseURL ?? COMPOSIO_BASE_URL).replace(/\/+$/, "")
    this.fetchImpl = options.fetch ?? globalThis.fetch
    this.currentSession = options.sessionId
  }

  get sessionId(): string | undefined {
    return this.currentSession
  }

  /** Create a session, or reuse the configured one. */
  async session(): Promise<ComposioSession> {
    if (this.currentSession) {
      const existing = await this.request(`/tool_router/session/${this.currentSession}`, { method: "GET" }, false)
      return existing as ComposioSession
    }
    const body: Record<string, unknown> = { user_id: this.options.userId }
    if (this.options.toolkits) body.toolkits = this.options.toolkits
    const session = (await this.request("/tool_router/session", {
      method: "POST",
      body: JSON.stringify(body),
    })) as ComposioSession
    if (!session.session_id) throw new Error("Composio did not return a session_id")
    this.currentSession = session.session_id
    return session
  }

  /** List the toolkit (app) catalog, following pagination. */
  async toolkits(): Promise<ComposioToolkit[]> {
    const toolkits: ComposioToolkit[] = []
    let cursor = ""
    do {
      const query = new URLSearchParams({ limit: "500" })
      if (cursor) query.set("cursor", cursor)
      const page = (await this.request(`/toolkits?${query}`)) as {
        items?: Record<string, any>[]
        next_cursor?: string | null
      }
      for (const item of page.items ?? []) {
        const meta = (item.meta ?? {}) as Record<string, any>
        toolkits.push({
          slug: String(item.slug ?? item.name ?? "app"),
          name: String(item.name ?? meta.name ?? item.slug ?? "App"),
          description: String(meta.description ?? item.description ?? ""),
          logo: String(meta.logo ?? item.logo ?? meta.logo_url ?? ""),
          categories: Array.isArray(meta.categories)
            ? meta.categories.map((category: any) => String(category?.name ?? category))
            : [],
          authSchemes: Array.isArray(item.auth_schemes)
            ? item.auth_schemes.map((scheme: any) => String(scheme?.mode ?? scheme))
            : [],
          ...item,
        })
      }
      cursor = page.next_cursor ?? ""
    } while (cursor)
    return toolkits
  }

  /** List every tool available to the session, following pagination. */
  async tools(): Promise<ComposioTool[]> {
    const sessionId = await this.ensureSession()
    const tools: ComposioTool[] = []
    let cursor = ""
    do {
      const query = new URLSearchParams({ limit: "500" })
      if (cursor) query.set("cursor", cursor)
      const page = (await this.request(`/tool_router/session/${sessionId}/tools?${query}`)) as {
        items?: ComposioTool[]
        next_cursor?: string | null
      }
      tools.push(...(page.items ?? []))
      cursor = page.next_cursor ?? ""
    } while (cursor)
    return tools
  }

  /** Execute a Composio tool through the session (correct path for auth + meta tools). */
  async execute(slug: string, args: Record<string, unknown> = {}): Promise<ComposioExecuteResult> {
    const sessionId = await this.ensureSession()
    const raw = (await this.request(`/tool_router/session/${sessionId}/execute`, {
      method: "POST",
      body: JSON.stringify({ tool_slug: slug, arguments: args }),
    })) as Record<string, any>
    const resultType = String(raw.resultType ?? raw.result_type ?? "completed")
    return {
      ok: resultType !== "failed",
      data: raw.data ?? raw,
      error: raw.error ?? null,
      logId: String(raw.logId ?? raw.log_id ?? ""),
      resultType,
      raw,
    }
  }

  /** Search the toolkit catalog with Composio's meta tool. */
  async search(query: string) {
    const sessionId = await this.ensureSession()
    return this.request(`/tool_router/session/${sessionId}/execute_meta`, {
      method: "POST",
      body: JSON.stringify({ slug: "COMPOSIO_SEARCH_TOOLS", arguments: { queries: [{ use_case: query }] } }),
    })
  }

  /** Direct REST access for apps Composio has not wrapped yet. */
  async proxyExecute(input: {
    endpoint: string
    method?: string
    connectedAccountId?: string
    body?: unknown
    headers?: Record<string, string>
  }) {
    const sessionId = await this.ensureSession()
    return this.request(`/tool_router/session/${sessionId}/proxy_execute`, {
      method: "POST",
      body: JSON.stringify({
        endpoint: input.endpoint,
        method: input.method ?? "GET",
        connected_account_id: input.connectedAccountId,
        body: input.body,
        headers: input.headers,
      }),
    })
  }

  private async ensureSession(): Promise<string> {
    if (!this.currentSession) await this.session()
    if (!this.currentSession) throw new Error("Composio session was not created")
    return this.currentSession
  }

  private async request(path: string, init: RequestInit = {}, fail = true): Promise<unknown> {
    const response = await this.fetchImpl(`${this.baseURL}${path}`, {
      ...init,
      headers: { "x-api-key": this.apiKey, "content-type": "application/json", ...(init.headers ?? {}) },
    })
    const text = await response.text()
    let body: any = text
    try {
      body = text ? JSON.parse(text) : {}
    } catch {
      // Keep text.
    }
    if (!response.ok && fail)
      throw new Error(
        `Composio ${init.method ?? "GET"} ${path} failed: ${response.status} ${body?.error?.message ?? body?.message ?? text.slice(0, 300)}`,
      )
    return body
  }
}

export function composio(options: ComposioOptions): ComposioClient {
  return new ComposioClient(options)
}

/** Turn Composio session tools into normal Arsto tools. */
export async function composioTools(options: ComposioToolOptions): Promise<ToolDefinition[]> {
  const client = options instanceof ComposioClient ? options : new ComposioClient(options)
  const available = await client.tools()
  const wanted = options.tools ? new Set(options.tools) : undefined
  return available
    .filter((item) => !wanted || wanted.has(item.slug))
    .slice(0, options.limit ?? 200)
    .map((item) =>
      tool({
        name: item.slug,
        description: item.description ?? item.name ?? `Composio tool ${item.slug}`,
        inputJsonSchema: (item.input_parameters ??
          item.inputParameters ??
          item.parameters ?? { type: "object", properties: {} }) as JSONSchema,
        permissions: { action: "integration", resource: `composio.${item.slug}` },
        metadata: { connector: "composio", toolkit: item.toolkit, slug: item.slug },
        async run(input: Record<string, unknown>) {
          const result = await client.execute(item.slug, input ?? {})
          if (!result.ok) throw new Error(result.error ?? `Composio ${item.slug} failed`)
          return result.data
        },
      }),
    )
}
