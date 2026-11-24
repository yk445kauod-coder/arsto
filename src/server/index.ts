import type { IncomingMessage, Server, ServerResponse } from "node:http"
import { Agent } from "../agent.js"
import type { Workflow } from "../workflow/workflow.js"
import type { Memory, Message, Provider } from "../types.js"
import { inMemory } from "../memory/stores.js"
import { storeMemory } from "../memory/storeMemory.js"
import { openaiCompatible } from "../providers/openaiCompatible.js"
import { calculator } from "../tools/calculator.js"
import { datetime } from "../tools/datetime.js"
import { httpFetch } from "../tools/httpFetch.js"
import { renderUi } from "../ui/index.js"
import { composio, composioTools } from "../composio.js"
import { BUILTIN_CONNECTORS, MCP_SERVERS, cachedMcpRegistry, fallbackCatalog, mapComposioToolkit } from "../catalog.js"
import {
  MemoryCredentials,
  connectedAppsTool,
  connectorTools,
  githubConnector,
  httpConnector,
  slackConnector,
  webhookConnector,
} from "../integrations.js"

export interface ServerOptions {
  agents?: Record<string, Agent>
  workflows?: Record<string, Workflow>
  hostname?: string
  port?: number
  authToken?: string
  cors?: string
  maxBodyBytes?: number
  /** Default provider for agents created through the GUI/API. */
  provider?: Provider
  allowDynamicAgents?: boolean
  composioApiKey?: string
  credentials?: MemoryCredentials
  fetch?: typeof fetch
}

export interface RunningServer {
  server: Server
  url: string
  close(): Promise<void>
}

/**
 * Self-hosted HTTP runtime. No framework, no hosted service, no vendor account.
 * `arsto serve ./agents.js` calls this.
 */
export async function createServer(options: ServerOptions = {}): Promise<RunningServer> {
  const http = await import("node:http")
  const agents: Record<string, Agent> = { ...(options.agents ?? {}) }
  const credentials = options.credentials ?? new MemoryCredentials()
  let composioApiKey = options.composioApiKey ?? process.env.COMPOSIO_API_KEY
  const workflows = options.workflows ?? {}
  const sessions = new Map<string, Memory>()
  const cors = options.cors ?? "*"
  const maxBody = options.maxBodyBytes ?? 2_000_000

  const session = (id: string) => {
    const existing = sessions.get(id)
    if (existing) return existing
    const created = storeMemory(inMemory(), id, { maxMessages: 500 })
    sessions.set(id, created)
    return created
  }

  const server = http.createServer(async (request, response) => {
    try {
      if (request.method === "OPTIONS") return send(response, 204, undefined, cors)
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`)
      if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/ui")) {
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
        response.end(renderUi())
        return
      }
      if (request.method === "GET" && url.pathname === "/favicon.svg") {
        response.writeHead(200, { "content-type": "image/svg+xml" })
        response.end(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0b0e0d"/><text x="32" y="43" text-anchor="middle" font-size="34" fill="#c8f464">✦</text></svg>',
        )
        return
      }
      if (options.authToken && request.headers.authorization !== `Bearer ${options.authToken}`)
        return send(response, 401, { error: "unauthorized" }, cors)

      if (request.method === "GET" && url.pathname === "/health")
        return send(
          response,
          200,
          { ok: true, runtime: "arsto-self-hosted", agents: Object.keys(agents), workflows: Object.keys(workflows) },
          cors,
        )

      if (request.method === "GET" && url.pathname === "/v1/config")
        return send(
          response,
          200,
          { runtime: "arsto-self-hosted", agents: Object.keys(agents), workflows: Object.keys(workflows) },
          cors,
        )
      if (request.method === "GET" && url.pathname === "/v1/integrations")
        return send(
          response,
          200,
          {
            environment: process.env.ARSTO_ENV ?? "local",
            connectors: ["composio", "http", "slack", "github", "webhook"],
            composio: { configured: Boolean(composioApiKey) },
          },
          cors,
        )
      if (request.method === "GET" && url.pathname === "/v1/connectors") {
        const base = fallbackCatalog()
        let registryError: string | undefined
        const registry = await cachedMcpRegistry({ max: 2200 }).catch((error) => {
          registryError = error instanceof Error ? error.message : String(error)
          return undefined
        })
        let apps = base.apps
        let source: string = registry ? "mcp-registry" : "curated"
        let warning: string | undefined
        if (composioApiKey) {
          try {
            const toolkits = await composio({ apiKey: composioApiKey, userId: "catalog" }).toolkits()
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
        return send(
          response,
          200,
          {
            apps,
            mcp,
            source,
            total: apps.length + mcp.length,
            ...(warning ? { warning } : {}),
            ...(registryError ? { registryError } : {}),
          },
          cors,
        )
      }
      if (
        request.method === "POST" &&
        url.pathname.startsWith("/v1/connectors/") &&
        url.pathname.endsWith("/connect")
      ) {
        const id = decodeURIComponent(url.pathname.split("/")[3] ?? "")
        const body = await readJson(request, maxBody)
        const token = String(body.apiKey ?? body.token ?? "")
        if (id === "composio") {
          if (!token) return send(response, 400, { error: "Composio requires an API key" }, cors)
          composioApiKey = token
          return send(response, 200, { connected: true, provider: "composio" }, cors)
        }
        if (token) credentials.set(`${id}_token`, token)
        if (body.baseURL ?? body.url) credentials.set(`${id}_base_url`, String(body.baseURL ?? body.url))
        if (id.startsWith("mcp:")) {
          if (!body.url) return send(response, 400, { error: "MCP requires a URL" }, cors)
          credentials.set("mcp_url", String(body.url))
          if (token) credentials.set("mcp_token", token)
          return send(response, 200, { connected: true, provider: "mcp" }, cors)
        }
        if (id === "github" || id === "slack") {
          if (!token) return send(response, 400, { error: `${id} requires a token` }, cors)
          return send(response, 200, { connected: true, provider: id }, cors)
        }
        return send(
          response,
          200,
          { connected: true, provider: id, note: "Stored in this runtime's credential store." },
          cors,
        )
      }
      if (request.method === "GET" && url.pathname === "/v1/agents")
        return send(response, 200, { agents: Object.keys(agents) }, cors)
      if (request.method === "GET" && url.pathname === "/v1/workflows")
        return send(response, 200, { workflows: Object.keys(workflows) }, cors)

      if (request.method === "POST" && url.pathname === "/v1/agents") {
        if (options.allowDynamicAgents === false)
          return send(response, 403, { error: "dynamic agents are disabled" }, cors)
        const body = await readJson(request, maxBody)
        const name = await createAgent(body)
        return send(response, 201, { name }, cors)
      }

      const agentInfo = /^\/v1\/agents\/([^/]+)$/.exec(url.pathname)
      if (agentInfo && request.method === "GET") {
        const name = decodeURIComponent(agentInfo[1]!)
        const agent = agents[name]
        if (!agent) return send(response, 404, { error: "agent not found" }, cors)
        return send(
          response,
          200,
          { name: agent.name, instructions: agent.instructions, tools: agent.tools.map((tool) => tool.name) },
          cors,
        )
      }

      const agentMatch = /^\/v1\/agents\/([^/]+)\/(run|stream)$/.exec(url.pathname)
      if (agentMatch && request.method === "POST") {
        const agent = agents[decodeURIComponent(agentMatch[1]!)]
        if (!agent) return send(response, 404, { error: "agent not found" }, cors)
        const body = await readJson(request, maxBody)
        const input = String(body.input ?? "")
        if (!input) return send(response, 400, { error: "missing input" }, cors)
        const memory = body.sessionId ? session(String(body.sessionId)) : undefined
        if (agentMatch[2] === "stream") {
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
            connection: "keep-alive",
            ...corsHeaders(cors),
          })
          for await (const event of agent.stream(input, { ...(memory ? { memory } : {}) })) {
            response.write(`data: ${JSON.stringify(event)}\n\n`)
          }
          response.end()
          return
        }
        const result = await agent.run(input, { ...(memory ? { memory } : {}) })
        return send(response, 200, result, cors)
      }

      const workflowMatch = /^\/v1\/workflows\/([^/]+)\/run$/.exec(url.pathname)
      if (workflowMatch && request.method === "POST") {
        const workflow = workflows[decodeURIComponent(workflowMatch[1]!)]
        if (!workflow) return send(response, 404, { error: "workflow not found" }, cors)
        const body = await readJson(request, maxBody)
        const result = await workflow.run(String(body.input ?? ""), {
          ...(body.context && typeof body.context === "object"
            ? { context: body.context as Record<string, unknown> }
            : {}),
        })
        return send(response, 200, result, cors)
      }

      const historyMatch = /^\/v1\/sessions\/([^/]+)\/history$/.exec(url.pathname)
      if (historyMatch && request.method === "GET") {
        const memory = sessions.get(decodeURIComponent(historyMatch[1]!))
        return send(response, 200, { messages: memory ? await memory.get() : [] }, cors)
      }

      return send(response, 404, { error: "not found" }, cors)
    } catch (error) {
      return send(response, 500, { error: error instanceof Error ? error.message : String(error) }, cors)
    }
  })

  const port = options.port ?? 8787
  const hostname = options.hostname ?? "127.0.0.1"
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, hostname, () => resolve())
  })
  const address = server.address()
  const actualPort = typeof address === "object" && address ? address.port : port
  return {
    server,
    url: `http://${hostname}:${actualPort}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  }

  async function createAgent(body: Record<string, any>): Promise<string> {
    const base =
      String(body.name ?? "agent")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-|-$/g, "") || "agent"
    let name = base
    for (let index = 2; agents[name]; index++) name = `${base}-${index}`
    const tools = []
    const requested = Array.isArray(body.tools) ? body.tools.map(String) : ["calculator", "datetime"]
    for (const toolName of requested) {
      if (toolName === "calculator") tools.push(calculator())
      else if (toolName === "datetime") tools.push(datetime())
      else if (toolName === "http_fetch")
        tools.push(httpFetch({ allowlist: Array.isArray(body.allowlist) ? body.allowlist.map(String) : undefined }))
      else if (toolName === "composio") {
        if (!composioApiKey) throw new Error("Composio requires COMPOSIO_API_KEY")
        tools.push(
          ...(await composioTools({
            apiKey: composioApiKey,
            userId: String(body.userId ?? "local"),
            toolkits: body.toolkits,
          })),
        )
      } else if (toolName === "github")
        tools.push(...connectorTools(githubConnector(), { credentials, fetch: options.fetch }))
      else if (toolName === "slack")
        tools.push(...connectorTools(slackConnector(), { credentials, fetch: options.fetch }))
      else if (toolName === "webhook")
        tools.push(...connectorTools(webhookConnector(), { credentials, fetch: options.fetch }))
      else if (toolName === "http")
        tools.push(
          ...connectorTools(httpConnector({ baseURL: String(body.baseURL ?? "") }), {
            credentials,
            fetch: options.fetch,
          }),
        )
      else if (toolName === "apps") tools.push(connectedAppsTool(credentials))
      else if (toolName.startsWith("mcp:") && body.mcpURL) {
        const { mcpTools } = await import("../mcp.js")
        const headers = body.mcpToken ? { authorization: `Bearer ${String(body.mcpToken)}` } : undefined
        tools.push(...(await mcpTools({ url: String(body.mcpURL), ...(headers ? { headers } : {}) })))
      }
    }
    const model =
      options.provider ??
      openaiCompatible({
        baseURL: body.baseURL ?? process.env.ARSTO_BASE_URL ?? "http://localhost:11434/v1",
        apiKey: body.apiKey ?? process.env.ARSTO_API_KEY ?? "local",
        model: body.model ?? process.env.ARSTO_MODEL ?? "llama3.1",
      })
    agents[name] = new Agent({
      name,
      instructions: String(body.instructions ?? "You are a concise, useful assistant."),
      model,
      tools,
      maxSteps: Math.min(100, Math.max(1, Number(body.maxSteps ?? 8))),
      timeoutMs: 120_000,
    })
    return name
  }
}

async function readJson(request: IncomingMessage, maxBytes: number): Promise<Record<string, unknown>> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.length
    if (size > maxBytes) throw new Error("request body too large")
    chunks.push(buffer)
  }
  if (!chunks.length) return {}
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"))
  return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {}
}

function send(response: ServerResponse, status: number, value: unknown, cors: string) {
  if (value === undefined) {
    response.writeHead(status, corsHeaders(cors))
    response.end()
    return
  }
  const body = JSON.stringify(value)
  response.writeHead(status, { "content-type": "application/json", ...corsHeaders(cors) })
  response.end(body)
}

function corsHeaders(cors: string): Record<string, string> {
  return {
    "access-control-allow-origin": cors,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,authorization",
  }
}

export type { Agent, Workflow, Memory, Message }
