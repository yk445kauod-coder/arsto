import { Agent } from "../agent.js"
import { gateway } from "../providers/gateway.js"
import { workersAI, type WorkersAIBinding } from "../providers/cloudflareAI.js"
import { custom } from "../providers/custom.js"
import { storeMemory } from "../memory/storeMemory.js"
import type { Store } from "../memory/types.js"
import type { Memory, Message } from "../types.js"
import { clean } from "../workspace/memory.js"
import type { Workspace, WorkspaceEntry, WorkspaceWriteResult } from "../workspace/types.js"
import { workspaceTools } from "../workspace/tools.js"
import type { Workflow } from "../workflow/workflow.js"
import { renderUi } from "../ui/index.js"
import { calculator } from "../tools/calculator.js"
import { datetime } from "../tools/datetime.js"
import { composio, composioTools } from "../composio.js"
import { BUILTIN_CONNECTORS, MCP_SERVERS, cachedMcpRegistry, fallbackCatalog, mapComposioToolkit } from "../catalog.js"
import { connectedAppsTool, connectorTools, githubConnector, slackConnector } from "../integrations.js"
import { mcpTools } from "../mcp.js"

export interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>
  put<T = unknown>(key: string, value: T): Promise<void>
  delete(key: string): Promise<boolean | void>
  list<T = unknown>(options?: { prefix?: string }): Promise<Map<string, T>>
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike
  id?: { toString(): string }
}

export interface DurableObjectStubLike {
  fetch(request: Request): Promise<Response>
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown
  get(id: unknown): DurableObjectStubLike
}

export interface WorkerEnv {
  AGENT_SESSIONS: DurableObjectNamespaceLike
  AGENT_NAME?: string
  AGENT_INSTRUCTIONS?: string
  GATEWAY_URL?: string
  AI?: WorkersAIBinding
  COMPOSIO_API_KEY?: string
  [key: string]: unknown
}

export interface CloudflareConfig {
  createAgent?: (env: WorkerEnv, sessionId: string, state: DurableObjectStateLike) => Agent
}

export interface WorkerOptions {
  workflows?: Record<string, Workflow>
  cors?: string
  createAgent?: CloudflareConfig["createAgent"]
  composioApiKey?: string
}

let configuredFactory: CloudflareConfig["createAgent"] | undefined

export function configureCloudflare(config: CloudflareConfig): void {
  configuredFactory = config.createAgent
}

/** Durable Object storage exposed as a `Store`. */
export class DurableStore implements Store {
  constructor(private readonly storage: DurableObjectStorageLike) {}

  async load(key: string): Promise<Message[]> {
    return (await this.storage.get<Message[]>(`store:${key}`)) ?? []
  }

  async save(key: string, messages: readonly Message[]): Promise<void> {
    await this.storage.put(`store:${key}`, [...messages])
  }

  async delete(key: string): Promise<void> {
    await this.storage.delete(`store:${key}`)
  }
}

/** Durable Object storage exposed as a sandboxed workspace. */
export class DurableWorkspace implements Workspace {
  constructor(private readonly storage: DurableObjectStorageLike) {}

  async read(path: string): Promise<string> {
    const value = await this.storage.get<string>(`file:${clean(path)}`)
    if (value === undefined) throw new Error(`file not found: ${path}`)
    return value
  }

  async write(path: string, content: string): Promise<WorkspaceWriteResult> {
    const key = clean(path)
    await this.storage.put(`file:${key}`, content)
    return { path: key, bytes: new TextEncoder().encode(content).length }
  }

  async edit(path: string, oldText: string, newText: string, replaceAll = false): Promise<WorkspaceWriteResult> {
    if (!oldText) throw new Error("oldText must not be empty")
    const current = await this.read(path)
    if (!current.includes(oldText)) throw new Error(`oldText was not found in ${path}`)
    return this.write(path, replaceAll ? current.split(oldText).join(newText) : current.replace(oldText, newText))
  }

  async list(path = ""): Promise<WorkspaceEntry[]> {
    const prefix = clean(path)
    const entries: WorkspaceEntry[] = []
    for (const [key, value] of await this.storage.list<string>({ prefix: "file:" })) {
      const file = key.slice("file:".length)
      if (prefix && file !== prefix && !file.startsWith(`${prefix}/`)) continue
      entries.push({
        path: file,
        size: typeof value === "string" ? new TextEncoder().encode(value).length : 0,
        directory: false,
      })
    }
    return entries.sort((a, b) => a.path.localeCompare(b.path))
  }

  async remove(path: string): Promise<void> {
    await this.storage.delete(`file:${clean(path)}`)
  }

  async exists(path: string): Promise<boolean> {
    return (await this.storage.get(`file:${clean(path)}`)) !== undefined
  }
}

export function defaultCloudflareAgent(env: WorkerEnv, storage: DurableObjectStorageLike): Agent {
  return new Agent({
    name: env.AGENT_NAME ?? "arsto",
    instructions:
      env.AGENT_INSTRUCTIONS ??
      "You are an Arsto agent running on Cloudflare Workers. Use the workspace tools to inspect and edit files. Be concise and verify your work.",
    model: env.AI
      ? workersAI({ binding: env.AI })
      : env.GATEWAY_URL
        ? gateway({ endpoint: env.GATEWAY_URL })
        : custom(() => {
            throw new Error("Configure the Cloudflare AI binding (`AI`) or set GATEWAY_URL.")
          }),
    tools: workspaceTools(new DurableWorkspace(storage)),
  })
}

/** One Durable Object per conversation. Holds messages and files durably. */
export class AgentSession {
  private readonly memory: Memory
  private readonly agent: Agent

  constructor(
    private readonly state: DurableObjectStateLike,
    private readonly env: WorkerEnv,
  ) {
    this.memory = storeMemory(new DurableStore(state.storage), "messages", { maxMessages: 200 })
    const sessionId = state.id?.toString() ?? "session"
    this.agent = configuredFactory?.(env, sessionId, state) ?? defaultCloudflareAgent(env, state.storage)
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/info"))
      return json({ ok: true, agent: this.agent.name, session: this.state.id?.toString() ?? "session" })
    if (request.method === "GET" && url.pathname === "/history") return json({ messages: await this.memory.get() })
    if (
      (request.method === "POST" || request.method === "DELETE") &&
      (url.pathname === "/reset" || url.pathname === "/history")
    ) {
      await this.memory.clear?.()
      return json({ ok: true })
    }
    if (request.method === "POST" && url.pathname === "/run") {
      const body = (await request.json().catch(() => ({}))) as { input?: string; inputMessages?: Message[] }
      const input = body.input ?? body.inputMessages
      if (!input) return json({ error: "missing input" }, 400)
      const result = await this.agent.run(input, { memory: this.memory })
      return json(result)
    }
    if (request.method === "POST" && url.pathname === "/stream") {
      const body = (await request.json().catch(() => ({}))) as { input?: string }
      if (!body.input) return json({ error: "missing input" }, 400)
      return streamEvents(this.agent, body.input, this.memory)
    }
    return json({ error: "not found" }, 404)
  }
}

export function createWorker(options: WorkerOptions = {}): {
  fetch(request: Request, env: WorkerEnv, ctx?: { waitUntil(promise: Promise<unknown>): void }): Promise<Response>
} {
  if (options.createAgent) configureCloudflare({ createAgent: options.createAgent })
  const cors = options.cors ?? "*"
  const dynamic = new Map<string, Agent>()
  const credentials = new Map<string, string>()
  let composioApiKey = options.composioApiKey ?? undefined

  return {
    async fetch(request, env) {
      const url = new URL(request.url)
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(cors) })
      if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/ui")) {
        const page = renderUi()
        return new Response(page, { headers: { "content-type": "text/html; charset=utf-8" } })
      }
      if (request.method === "GET" && url.pathname === "/favicon.svg")
        return new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0b0e0d"/><text x="32" y="43" text-anchor="middle" font-size="34" fill="#c8f464">✦</text></svg>',
          { headers: { "content-type": "image/svg+xml" } },
        )
      if (url.pathname === "/health")
        return json(
          { ok: true, runtime: "cloudflare-workers", workflows: Object.keys(options.workflows ?? {}) },
          200,
          cors,
        )

      const workflowMatch = /^\/v1\/workflows\/([^/]+)$/.exec(url.pathname)
      if (workflowMatch) {
        if (request.method === "GET") return json({ workflows: Object.keys(options.workflows ?? {}) }, 200, cors)
        if (request.method !== "POST") return json({ error: "method not allowed" }, 405, cors)
        const name = decodeURIComponent(workflowMatch[1]!)
        const workflow = options.workflows?.[name]
        if (!workflow) return json({ error: `unknown workflow: ${name}` }, 404, cors)
        const body = (await request.json().catch(() => ({}))) as { input?: string; context?: Record<string, unknown> }
        const result = await workflow.run(body.input ?? "", { context: body.context })
        return json(result, 200, cors)
      }

      if (url.pathname === "/v1/workflows" && request.method === "GET")
        return json({ workflows: Object.keys(options.workflows ?? {}) }, 200, cors)

      if (url.pathname === "/v1/config" && request.method === "GET")
        return json(
          {
            runtime: "cloudflare-workers",
            agents: agentNames(env, dynamic),
            workflows: Object.keys(options.workflows ?? {}),
          },
          200,
          cors,
        )

      if (url.pathname === "/v1/integrations" && request.method === "GET")
        return json(
          {
            environment: "cloudflare-workers",
            connectors: ["composio", "http", "slack", "github", "webhook"],
            composio: { configured: Boolean(composioApiKey ?? env.COMPOSIO_API_KEY) },
          },
          200,
          cors,
        )
      if (url.pathname === "/v1/connectors" && request.method === "GET") {
        const base = fallbackCatalog()
        const key = composioApiKey ?? env.COMPOSIO_API_KEY
        // Workers cap subrequests; fetch a slice here and let the browser load the rest.
        const registry = await cachedMcpRegistry({ max: 400 }).catch(() => undefined)
        let apps = base.apps
        let source: string = registry ? "mcp-registry" : "curated"
        let warning: string | undefined
        if (key) {
          try {
            const toolkits = await composio({ apiKey: key, userId: "catalog" }).toolkits()
            apps = [...BUILTIN_CONNECTORS, ...toolkits.map((item) => mapComposioToolkit(item))]
            source = registry ? "composio+mcp" : "composio"
          } catch (error) {
            warning = error instanceof Error ? error.message : String(error)
          }
        }
        const seen = new Set<string>()
        const mcp = [...MCP_SERVERS, ...(registry?.apps ?? [])].filter((server) => {
          if (seen.has(server.id)) return false
          seen.add(server.id)
          return true
        })
        return json({ apps, mcp, source, total: apps.length + mcp.length, ...(warning ? { warning } : {}) }, 200, cors)
      }
      if (
        request.method === "POST" &&
        url.pathname.startsWith("/v1/connectors/") &&
        url.pathname.endsWith("/connect")
      ) {
        const id = decodeURIComponent(url.pathname.split("/")[3] ?? "")
        const body = (await request.json().catch(() => ({}))) as Record<string, any>
        const value = String(body.apiKey ?? body.token ?? "")
        if (id === "composio") {
          if (!value) return json({ error: "Composio requires an API key" }, 400, cors)
          composioApiKey = value
          return json({ connected: true, provider: "composio" }, 200, cors)
        }
        if (value) credentials.set(`${id}_token`, value)
        if (body.baseURL ?? body.url) credentials.set(`${id}_base_url`, String(body.baseURL ?? body.url))
        if (id === "github" || id === "slack") {
          if (!value) return json({ error: `${id} requires a token` }, 400, cors)
          return json({ connected: true, provider: id }, 200, cors)
        }
        if (id === "mcp" || id.startsWith("mcp:")) {
          if (!body.url) return json({ error: "MCP requires a URL" }, 400, cors)
          credentials.set("mcp_url", String(body.url))
          if (body.token) credentials.set("mcp_token", String(body.token))
          return json({ connected: true, provider: "mcp" }, 200, cors)
        }
        return json({ connected: true, provider: id, note: "Stored in this runtime's credential store." }, 200, cors)
      }
      if (url.pathname === "/v1/agents" && request.method === "GET")
        return json({ agents: agentNames(env, dynamic) }, 200, cors)

      if (url.pathname === "/v1/agents" && request.method === "POST") {
        if (!env.AI) return json({ error: "the AI binding is required for dynamic agents" }, 500, cors)
        const body = (await request.json().catch(() => ({}))) as Record<string, any>
        const base =
          String(body.name ?? "agent")
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, "-")
            .replace(/^-|-$/g, "") || "agent"
        let name = base
        for (let index = 2; dynamic.has(name); index++) name = `${base}-${index}`
        const requested = Array.isArray(body.tools) ? body.tools.map(String) : ["calculator", "datetime"]
        const tools = requested
          .map((tool: string) => (tool === "calculator" ? calculator() : tool === "datetime" ? datetime() : undefined))
          .filter((tool): tool is NonNullable<typeof tool> => Boolean(tool))
        if (requested.includes("composio")) {
          const key = composioApiKey ?? env.COMPOSIO_API_KEY
          if (!key) return json({ error: "Composio requires the COMPOSIO_API_KEY secret" }, 500, cors)
          tools.push(
            ...(await composioTools({ apiKey: key, userId: String(body.userId ?? "worker"), toolkits: body.toolkits })),
          )
        }
        const creds = {
          async get(name: string) {
            return credentials.get(name)
          },
        }
        if (requested.includes("github")) tools.push(...connectorTools(githubConnector(), { credentials: creds }))
        if (requested.includes("slack")) tools.push(...connectorTools(slackConnector(), { credentials: creds }))
        if (requested.includes("apps")) tools.push(connectedAppsTool(creds as any))
        if (requested.includes("mcp") && body.mcpURL) {
          const headers = body.mcpToken ? { authorization: `Bearer ${String(body.mcpToken)}` } : undefined
          tools.push(...(await mcpTools({ url: String(body.mcpURL), ...(headers ? { headers } : {}) })))
        }
        dynamic.set(
          name,
          new Agent({
            name,
            instructions: String(body.instructions ?? "You are a concise, useful assistant."),
            model: workersAI({ binding: env.AI }),
            tools,
            maxSteps: Math.min(100, Math.max(1, Number(body.maxSteps ?? 8))),
          }),
        )
        return json({ name }, 201, cors)
      }

      const agentMatch = /^\/v1\/agents\/([^/]+)(\/run|\/stream)?$/.exec(url.pathname)
      if (agentMatch && request.method === "GET" && !agentMatch[2]) {
        const name = decodeURIComponent(agentMatch[1]!)
        const dynamicAgent = dynamic.get(name)
        if (dynamicAgent)
          return json(
            { name, instructions: dynamicAgent.instructions, tools: dynamicAgent.tools.map((tool) => tool.name) },
            200,
            cors,
          )
        if (name === (env.AGENT_NAME ?? "arsto"))
          return json(
            { name, tools: ["read_file", "write_file", "edit_file", "list_files", "delete_file", "search_files"] },
            200,
            cors,
          )
        return json({ error: "agent not found" }, 404, cors)
      }
      if (agentMatch && request.method === "POST") {
        const name = decodeURIComponent(agentMatch[1]!)
        const dynamicAgent = dynamic.get(name)
        const body = (await request.json().catch(() => ({}))) as { input?: string }
        if (!body.input) return json({ error: "missing input" }, 400, cors)
        if (dynamicAgent) {
          if (agentMatch[2] === "/stream") return streamEvents(dynamicAgent, body.input)
          return json(await dynamicAgent.run(body.input), 200, cors)
        }
        const sessionId = `agent:${name}`
        return sessionResponse(
          env,
          sessionId,
          agentMatch[2] === "/stream" ? "/stream" : "/run",
          "POST",
          { input: body.input },
          cors,
        )
      }

      if (url.pathname === "/v1/run" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { input?: string; sessionId?: string }
        if (!body.input) return json({ error: "missing input" }, 400, cors)
        const sessionId = body.sessionId ?? randomId()
        return sessionResponse(env, sessionId, "/run", "POST", { input: body.input }, cors)
      }

      const sessionMatch = /^\/v1\/sessions\/([^/]+)(\/history)?$/.exec(url.pathname)
      if (sessionMatch) {
        const sessionId = decodeURIComponent(sessionMatch[1]!)
        if (url.pathname.endsWith("/history")) {
          if (request.method === "GET") return sessionResponse(env, sessionId, "/history", "GET", undefined, cors)
          if (request.method === "DELETE") return sessionResponse(env, sessionId, "/history", "DELETE", undefined, cors)
          return json({ error: "method not allowed" }, 405, cors)
        }
        if (request.method === "POST") {
          const body = (await request.json().catch(() => ({}))) as { input?: string }
          if (!body.input) return json({ error: "missing input" }, 400, cors)
          return sessionResponse(env, sessionId, "/run", "POST", { input: body.input }, cors)
        }
      }

      return json({ error: "not found" }, 404, cors)
    },
  }
}

async function sessionResponse(
  env: WorkerEnv,
  sessionId: string,
  path: string,
  method: string,
  body: unknown,
  cors: string,
): Promise<Response> {
  if (!env.AGENT_SESSIONS) return json({ error: "AGENT_SESSIONS binding is missing" }, 500, cors)
  const id = env.AGENT_SESSIONS.idFromName(sessionId)
  const stub = env.AGENT_SESSIONS.get(id)
  const response = await stub.fetch(
    new Request(`https://session${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  )
  if (response.headers.get("content-type")?.includes("text/event-stream"))
    return new Response(response.body, {
      status: response.status,
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache", ...corsHeaders(cors) },
    })
  const text = await response.text()
  return new Response(text, {
    status: response.status,
    headers: { "content-type": "application/json", ...corsHeaders(cors) },
  })
}

function agentNames(env: WorkerEnv, dynamic: Map<string, Agent>): string[] {
  return [...new Set([env.AGENT_NAME ?? "arsto", ...dynamic.keys()])]
}

function streamEvents(agent: Agent, input: string, memory?: Memory): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of agent.stream(input, memory ? { memory } : {}))
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
      } catch (error) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ type: "error", message: error instanceof Error ? error.message : String(error), fatal: true, agent: agent.name })}\n\n`,
          ),
        )
      } finally {
        controller.close()
      }
    },
  })
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } })
}

function corsHeaders(cors: string): Record<string, string> {
  return {
    "access-control-allow-origin": cors,
    "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
  }
}

function json(value: unknown, status = 200, cors?: string): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", ...(cors ? corsHeaders(cors) : {}) },
  })
}

function randomId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `session_${Math.random().toString(36).slice(2)}`
}
export { wranglerConfig, wranglerToml } from "./wrangler.js"
export type { WranglerOptions } from "./wrangler.js"
